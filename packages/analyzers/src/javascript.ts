import {posix} from 'node:path';

import type {GraphEntity, SourceLocation} from '@repoatlas/graph';
import ts from 'typescript';

import {declaration, diagnostic, emptyResult} from './contracts.ts';
import type {
  AnalyzerDiagnostic,
  AnalyzerReference,
  LanguageAnalyzer,
  ReferenceResolution,
  SourceFile,
} from './contracts.ts';
import {
  ancestors,
  directoryOf,
  projectPath,
  safeReference,
} from './project-paths.ts';

function locationOf(source: ts.SourceFile, position: number): SourceLocation {
  const {line, character} = source.getLineAndCharacterOfPosition(position);
  return {line: line + 1, column: character + 1};
}

function importReference(
  file: SourceFile,
  name: string,
  location: SourceLocation,
  kind: string,
): AnalyzerReference {
  if (file.salesforce?.type === 'lwc-bundle') {
    if (name.startsWith('c/')) {
      return {domain: 'lwc', kind: 'component-import', name, location};
    }
    if (name.startsWith('@salesforce/apex/')) {
      return {domain: 'apex-action', kind: 'apex-import', name, location};
    }
    if (name.startsWith('@salesforce/schema/')) {
      const schema = name.slice('@salesforce/schema/'.length);
      return {
        domain: schema.includes('.') ? 'field' : 'object',
        kind: 'schema-import',
        name,
        location,
      };
    }
    if (name.startsWith('@salesforce/label/')) {
      return {domain: 'label', kind: 'label-import', name, location};
    }
    if (
      name === 'lwc' ||
      name.startsWith('lightning/') ||
      name.startsWith('@salesforce/')
    ) {
      return {
        domain: 'salesforce-module',
        kind: 'platform-import',
        name,
        location,
      };
    }
  }
  return {
    domain: 'javascript',
    kind,
    name,
    location,
    ...(kind === 'require' && {inferred: true}),
  };
}

export function javascriptAnalyzer(
  language: 'typescript' | 'javascript',
): LanguageAnalyzer {
  return {
    language,
    supports: (file) => file.language === language,
    analyze(file) {
      const result = emptyResult();
      const source = ts.createSourceFile(
        file.path,
        file.content,
        ts.ScriptTarget.Latest,
        true,
      );

      // createSourceFile preserves the parser's diagnostics with offsets.
      const {parseDiagnostics} = source as ts.SourceFile & {
        parseDiagnostics?: readonly ts.Diagnostic[];
      };
      for (const {start} of parseDiagnostics?.slice(0, 20) ?? []) {
        result.diagnostics.push(
          diagnostic(
            file,
            'syntax-error',
            'Source contains invalid JavaScript or TypeScript syntax.',
            locationOf(source, start ?? 0),
            'error',
          ),
        );
      }

      function addImport(
        specifier: ts.Node | undefined,
        owner: ts.Node,
        kind: string,
      ) {
        const location = locationOf(
          source,
          (specifier ?? owner).getStart(source),
        );
        if (
          specifier &&
          (ts.isStringLiteral(specifier) ||
            ts.isNoSubstitutionTemplateLiteral(specifier))
        ) {
          const name = specifier.text;
          const safe =
            (safeReference(name) ||
              (name.startsWith('node:') && safeReference(name.slice(5)))) &&
            (!name.startsWith('.') ||
              projectPath(directoryOf(file.path), name) !== undefined);
          if (safe) {
            result.references.push(
              importReference(file, specifier.text, location, kind),
            );
          } else {
            result.diagnostics.push(
              diagnostic(
                file,
                'unsafe-reference',
                'Ignored an import with an unsupported or sensitive specifier.',
                location,
              ),
            );
          }
        } else {
          result.diagnostics.push(
            diagnostic(
              file,
              'unsupported-reference',
              'A computed import could not be analyzed statically.',
              location,
            ),
          );
        }
      }

      const pending: ts.Node[] = [source];
      while (pending.length) {
        const node = pending.pop()!;
        if (
          ts.isImportDeclaration(node) ||
          (ts.isExportDeclaration(node) && node.moduleSpecifier)
        ) {
          addImport(node.moduleSpecifier, node, 'import');
        } else if (ts.isExternalModuleReference(node)) {
          addImport(node.expression, node, 'import');
        } else if (
          ts.isImportTypeNode(node) &&
          ts.isLiteralTypeNode(node.argument)
        ) {
          addImport(node.argument.literal, node, 'type-import');
        } else if (ts.isCallExpression(node)) {
          const callee = node.expression;
          if (callee.kind === ts.SyntaxKind.ImportKeyword) {
            addImport(node.arguments[0], node, 'dynamic-import');
          } else if (ts.isIdentifier(callee) && callee.text === 'require') {
            addImport(node.arguments[0], node, 'require');
          }
        }

        if (node.parent === source) {
          if (
            ts.isClassDeclaration(node) ||
            ts.isFunctionDeclaration(node) ||
            ts.isInterfaceDeclaration(node) ||
            ts.isTypeAliasDeclaration(node) ||
            ts.isEnumDeclaration(node)
          ) {
            if (node.name && safeReference(node.name.text)) {
              result.entities.push(
                declaration(
                  file,
                  'symbol',
                  ts.SyntaxKind[node.kind],
                  node.name.text,
                  locationOf(source, node.name.getStart(source)),
                ),
              );
            }
          } else if (ts.isVariableStatement(node)) {
            for (const {name} of node.declarationList.declarations) {
              if (ts.isIdentifier(name) && safeReference(name.text)) {
                result.entities.push(
                  declaration(
                    file,
                    'symbol',
                    'variable',
                    name.text,
                    locationOf(source, name.getStart(source)),
                  ),
                );
              }
            }
          }
        }

        const children: ts.Node[] = [];
        ts.forEachChild(node, (child) => {
          children.push(child);
        });
        for (let index = children.length - 1; index >= 0; index--) {
          pending.push(children[index]!);
        }
      }
      return result;
    },
  };
}

const virtualRoot = '/repo/';
const entryNames = ['tsconfig.json', 'jsconfig.json'];
const defaultOptions: ts.CompilerOptions = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowJs: true,
};

function relativeVirtualPath(path: string): string | undefined {
  const normalized = posix.normalize(path);
  if (normalized === '/repo') return '';
  return normalized.startsWith(virtualRoot)
    ? normalized.slice(virtualRoot.length)
    : undefined;
}

interface JsResolutionContext {
  files: ReadonlyMap<string, SourceFile>;
  configs: ReadonlyMap<string, string>;
  modules: ReadonlyMap<string, GraphEntity>;
}

export function createJavascriptResolver({
  files,
  configs,
  modules,
}: JsResolutionContext) {
  const directories = new Set(['']);
  for (const path of [...files.keys(), ...configs.keys()]) {
    for (const directory of ancestors(directoryOf(path))) {
      directories.add(directory);
    }
  }

  const host: ts.ParseConfigFileHost & ts.ModuleResolutionHost = {
    useCaseSensitiveFileNames: true,
    getCurrentDirectory: () => virtualRoot,
    fileExists(path) {
      const relative = relativeVirtualPath(path);
      return (
        relative !== undefined &&
        (modules.has(relative) || configs.has(relative))
      );
    },
    readFile(path) {
      const relative = relativeVirtualPath(path);
      return relative === undefined ? undefined : configs.get(relative);
    },
    directoryExists(path) {
      const relative = relativeVirtualPath(path);
      return relative !== undefined && directories.has(relative);
    },
    readDirectory: () => [],
    onUnRecoverableConfigFileDiagnostic: () => {},
  };

  const diagnostics: AnalyzerDiagnostic[] = [];
  const configOptions = new Map<string, ts.CompilerOptions>();
  for (const path of configs.keys()) {
    if (!entryNames.includes(posix.basename(path))) continue;

    const parsed = ts.getParsedCommandLineOfConfigFile(
      virtualRoot + path,
      {},
      host,
    );
    if (
      !parsed ||
      parsed.errors.some(({code}) => code !== 18002 && code !== 18003)
    ) {
      diagnostics.push({
        fileId: path,
        code: 'invalid-typescript-config',
        severity: 'warning',
        message:
          'Some TypeScript or JavaScript project configuration could not be read.',
      });
    }
    if (parsed) {
      const options = parsed.options;
      configOptions.set(path, {
        ...defaultOptions,
        ...options,
        moduleResolution:
          options.moduleResolution ??
          (options.module === ts.ModuleKind.NodeNext
            ? ts.ModuleResolutionKind.NodeNext
            : options.module === ts.ModuleKind.Node16 ||
                options.module === ts.ModuleKind.Node18 ||
                options.module === ts.ModuleKind.Node20
              ? ts.ModuleResolutionKind.Node16
              : ts.ModuleResolutionKind.Bundler),
      });
    }
  }

  const optionsByDirectory = new Map<string, ts.CompilerOptions>();
  const caches = new Map<ts.CompilerOptions, ts.ModuleResolutionCache>();

  function optionsFor(path: string): ts.CompilerOptions {
    const directory = directoryOf(path);
    const cached = optionsByDirectory.get(directory);
    if (cached) return cached;

    const config = ancestors(directory)
      .flatMap((ancestor) =>
        entryNames.map((name) => posix.join(ancestor, name)),
      )
      .find((name) => configOptions.has(name));
    const options = (config && configOptions.get(config)) || defaultOptions;
    optionsByDirectory.set(directory, options);
    return options;
  }

  function resolve(
    file: SourceFile,
    reference: AnalyzerReference,
  ): ReferenceResolution {
    if (reference.name.startsWith('node:')) return {status: 'external'};

    const options = optionsFor(file.path);
    let cache = caches.get(options);
    if (!cache) {
      cache = ts.createModuleResolutionCache(
        virtualRoot,
        (name) => name,
        options,
      );
      caches.set(options, cache);
    }

    const commonJs =
      reference.kind === 'require' || /\.c[jt]s$/.test(file.path);
    const module = ts.resolveModuleName(
      reference.name,
      virtualRoot + file.path,
      options,
      host,
      cache,
      undefined,
      commonJs ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
    ).resolvedModule;

    const relative = module && relativeVirtualPath(module.resolvedFileName);
    const entity = relative ? modules.get(relative) : undefined;
    if (entity) {
      return {status: reference.inferred ? 'inferred' : 'resolved', entity};
    }

    const alias = Object.keys(options.paths ?? {}).some((key) => {
      const wildcard = key.indexOf('*');
      return wildcard < 0
        ? key === reference.name
        : reference.name.startsWith(key.slice(0, wildcard)) &&
            reference.name.endsWith(key.slice(wildcard + 1));
    });
    const local =
      reference.name.startsWith('.') || reference.name.startsWith('#') || alias;
    return {status: local ? 'unresolved' : 'external'};
  }

  return {diagnostics, resolve};
}
