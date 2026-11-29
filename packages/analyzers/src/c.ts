import {isAbsolute, relative, resolve, sep} from 'node:path';

import type {GraphEntity} from '@repoatlas/graph';
import type {Node} from 'web-tree-sitter';

import {declaration, diagnostic} from './contracts.ts';
import type {
  AnalyzerDiagnostic,
  AnalyzerReference,
  ReferenceResolution,
  SourceFile,
} from './contracts.ts';
import {directoryOf, projectPath, safeReference} from './project-paths.ts';
import {syntaxLocation, treeSitterAnalyzer} from './tree-sitter.ts';

function declaratorName(node: Node | null): Node | undefined {
  while (node) {
    if (
      ['identifier', 'type_identifier', 'field_identifier'].includes(node.type)
    )
      return node;
    node =
      node.childForFieldName('declarator') ??
      (node.type === 'parenthesized_declarator' ? node.firstNamedChild : null);
  }
  return undefined;
}

function conditionalInclude(node: Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (/^preproc_(?:if|elif|else)/.test(parent.type)) return true;
  }
  return false;
}

export const cAnalyzer = treeSitterAnalyzer('c', (file, node, result) => {
  if (node.type === 'preproc_include') {
    const target = node.childForFieldName('path');
    const location = syntaxLocation(target ?? node);
    if (
      target &&
      (target.type === 'string_literal' || target.type === 'system_lib_string')
    ) {
      const name = target.text.slice(1, -1);
      if (
        safeReference(name) &&
        projectPath(directoryOf(file.path), name) !== undefined
      ) {
        result.references.push({
          domain: 'c',
          kind: 'include',
          name,
          quoted: target.type === 'string_literal',
          location,
          ...(conditionalInclude(node) && {inferred: true}),
        });
      } else {
        result.diagnostics.push(
          diagnostic(
            file,
            'unsafe-reference',
            'Ignored an include with an unsafe or unsupported path.',
            location,
          ),
        );
      }
    } else {
      result.diagnostics.push(
        diagnostic(
          file,
          'unsupported-reference',
          'A macro-based include could not be analyzed statically.',
          location,
        ),
      );
    }
  } else if (
    node.type === 'function_definition' ||
    node.type === 'type_definition'
  ) {
    for (const declarator of node.childrenForFieldName('declarator')) {
      const name = declaratorName(declarator);
      if (name && safeReference(name.text)) {
        result.entities.push(
          declaration(
            file,
            'symbol',
            node.type,
            name.text,
            syntaxLocation(name),
          ),
        );
      }
    }
  } else if (
    ['struct_specifier', 'union_specifier', 'enum_specifier'].includes(
      node.type,
    ) &&
    node.childForFieldName('body')
  ) {
    const name = node.childForFieldName('name');
    if (name && safeReference(name.text)) {
      result.entities.push(
        declaration(file, 'symbol', node.type, name.text, syntaxLocation(name)),
      );
    }
  }
});

interface IncludeDirectories {
  quote: string[];
  include: string[];
  system: string[];
}

function tokenize(command: string): string[] | undefined {
  const tokens: string[] = [];
  let token = '';
  let quote = '';
  for (let index = 0; index < command.length; index++) {
    const ch = command[index]!;
    if (ch === '\\' && quote !== "'") {
      const next = command[++index];
      if (next === undefined) return undefined;
      token += next;
    } else if (quote) {
      if (quote === ch) quote = '';
      else token += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (token) tokens.push(token);
      token = '';
    } else if (/[|;&<>`]/.test(ch)) {
      return undefined;
    } else {
      token += ch;
    }
  }
  if (quote) return undefined;
  if (token) tokens.push(token);
  return tokens;
}

function relativeDirectory(
  root: string | undefined,
  base: string,
  path: string,
): string | undefined {
  if (!isAbsolute(path)) return projectPath(base, path);
  if (root === undefined) return undefined;
  const derived = relative(root, resolve(path)).split(sep).join('/');
  return projectPath('', derived || '.');
}

const includeFlags = [
  ['-iquote', 'quote'],
  ['-isystem', 'system'],
  ['-I', 'include'],
] as const;

function extractDirectories(
  root: string | undefined,
  directory: string,
  args: readonly string[],
): IncludeDirectories {
  const result: IncludeDirectories = {quote: [], include: [], system: []};
  for (let index = 1; index < args.length; index++) {
    const argument = args[index]!;
    if (argument === '--') break;
    for (const [flag, kind] of includeFlags) {
      if (argument.startsWith(flag)) {
        const value = argument.slice(flag.length) || args[++index];
        const path = value && relativeDirectory(root, directory, value);
        if (path !== undefined && value && !value.startsWith('-'))
          result[kind].push(path);
        break;
      }
    }
  }
  return result;
}

export function createCResolver(
  root: string | undefined,
  configs: ReadonlyMap<string, string>,
  modules: ReadonlyMap<string, GraphEntity>,
) {
  const diagnostics: AnalyzerDiagnostic[] = [];
  const settings = new Map<string, IncludeDirectories[]>();
  for (const [path, content] of configs) {
    if (
      path !== 'compile_commands.json' &&
      !path.endsWith('/compile_commands.json')
    )
      continue;

    function report(code: string, message: string) {
      if (
        !diagnostics.some((item) => item.code === code && item.fileId === path)
      ) {
        diagnostics.push({code, fileId: path, severity: 'warning', message});
      }
    }

    let entries: unknown;
    try {
      entries = JSON.parse(content);
    } catch {
      report(
        'invalid-compile-commands',
        'Could not parse compile_commands.json.',
      );
      continue;
    }
    if (!Array.isArray(entries)) {
      report(
        'invalid-compile-commands',
        'Compilation database must contain an array.',
      );
      continue;
    }

    for (const entry of entries as unknown[]) {
      if (
        typeof entry !== 'object' ||
        entry === null ||
        !('directory' in entry) ||
        !('file' in entry) ||
        typeof entry.directory !== 'string' ||
        typeof entry.file !== 'string'
      ) {
        report(
          'invalid-compile-commands',
          'Ignored an incomplete compilation database entry.',
        );
        continue;
      }
      const base = relativeDirectory(root, directoryOf(path), entry.directory);
      const file =
        base !== undefined
          ? relativeDirectory(root, base, entry.file)
          : undefined;
      if (base === undefined || file === undefined) {
        report(
          'unsafe-compile-command-path',
          'Ignored a compile command outside the repository.',
        );
        continue;
      }
      if (modules.get(file)?.language !== 'c') continue;

      const args =
        'arguments' in entry &&
        Array.isArray(entry.arguments) &&
        entry.arguments.every((value) => typeof value === 'string')
          ? (entry.arguments as string[])
          : 'command' in entry && typeof entry.command === 'string'
            ? tokenize(entry.command)
            : undefined;
      if (!args?.length) {
        report(
          'invalid-compile-commands',
          'Ignored a compile command that could not be read as arguments.',
        );
        continue;
      }
      const directories = extractDirectories(root, base, args);
      const alternatives = settings.get(file) ?? [];
      alternatives.push(directories);
      settings.set(file, alternatives);
    }
  }

  function resolveInclude(
    file: SourceFile,
    reference: AnalyzerReference,
  ): ReferenceResolution {
    const alternatives = settings.get(file.path) ?? [
      {quote: [], include: [], system: []},
    ];
    const targets = new Map<string, GraphEntity>();
    let missing = false;

    for (const directories of alternatives) {
      const candidates = [
        ...(reference.quoted
          ? [directoryOf(file.path), ...directories.quote]
          : []),
        ...directories.include,
        ...directories.system,
      ];
      const target = candidates
        .map((directory) => projectPath(directory, reference.name))
        .map((path) => (path ? modules.get(path) : undefined))
        .find((candidate) => candidate?.language === 'c');
      if (target) targets.set(target.id, target);
      else missing = true;
    }
    const target = targets.values().next().value;
    if (targets.size === 1 && target) {
      return {
        status: missing || reference.inferred ? 'inferred' : 'resolved',
        entity: target,
      };
    }
    return {
      status: targets.size > 1 || reference.quoted ? 'unresolved' : 'external',
    };
  }

  return {diagnostics, resolve: resolveInclude};
}
