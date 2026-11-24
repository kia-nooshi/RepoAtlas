import {posix} from 'node:path';

import type {GraphEntity} from '@repoatlas/graph';
import type {Node} from 'web-tree-sitter';

import {declaration} from './contracts.ts';
import type {
  AnalyzerReference,
  ReferenceResolution,
  SourceFile,
} from './contracts.ts';
import {ancestors, directoryOf, safeReference} from './project-paths.ts';
import {syntaxLocation, treeSitterAnalyzer} from './tree-sitter.ts';

const standardModules = new Set([
  '__future__',
  'abc',
  'argparse',
  'asyncio',
  'base64',
  'bisect',
  'collections',
  'concurrent',
  'contextlib',
  'copy',
  'csv',
  'dataclasses',
  'datetime',
  'decimal',
  'enum',
  'functools',
  'glob',
  'hashlib',
  'heapq',
  'http',
  'importlib',
  'inspect',
  'io',
  'itertools',
  'json',
  'logging',
  'math',
  'operator',
  'os',
  'pathlib',
  'pickle',
  'queue',
  'random',
  're',
  'shutil',
  'signal',
  'socket',
  'sqlite3',
  'statistics',
  'string',
  'subprocess',
  'sys',
  'tempfile',
  'threading',
  'time',
  'tomllib',
  'traceback',
  'types',
  'typing',
  'unittest',
  'urllib',
  'uuid',
  'warnings',
  'xml',
]);

function importName(node: Node): string {
  return (
    (node.type === 'aliased_import'
      ? node.childForFieldName('name')
      : node
    )?.text.replace(/\s+/gu, '') ?? ''
  );
}

export const pythonAnalyzer = treeSitterAnalyzer(
  'python',
  (file, node, result) => {
    if (node.type === 'import_statement') {
      for (const target of node.childrenForFieldName('name')) {
        const name = importName(target);
        if (safeReference(name)) {
          result.references.push({
            domain: 'python',
            kind: 'import',
            name,
            location: syntaxLocation(target),
          });
        }
      }
    } else if (node.type === 'import_from_statement') {
      const module = node.childForFieldName('module_name');
      const name = module && importName(module);
      if (module && name && safeReference(name)) {
        const targets = node.childrenForFieldName('name');
        if (targets.length === 0) {
          result.references.push({
            domain: 'python',
            kind: 'import',
            name,
            location: syntaxLocation(module),
          });
        }
        for (const target of targets) {
          const member = importName(target);
          if (safeReference(member)) {
            result.references.push({
              domain: 'python',
              kind: 'import',
              name,
              member,
              location: syntaxLocation(target),
            });
          }
        }
      }
    } else if (
      node.type === 'function_definition' ||
      node.type === 'class_definition'
    ) {
      const parent =
        node.parent?.type === 'decorated_definition'
          ? node.parent.parent
          : node.parent;
      const identifier = node.childForFieldName('name');
      if (
        parent?.type === 'module' &&
        identifier &&
        safeReference(identifier.text)
      ) {
        result.entities.push(
          declaration(
            file,
            'symbol',
            node.type,
            identifier.text,
            syntaxLocation(identifier),
          ),
        );
      }
    } else if (
      node.type === 'assignment' &&
      node.parent?.parent?.type === 'module'
    ) {
      const name = node.childForFieldName('left');
      if (name?.type === 'identifier' && safeReference(name.text)) {
        result.entities.push(
          declaration(
            file,
            'symbol',
            'variable',
            name.text,
            syntaxLocation(name),
          ),
        );
      }
    }
  },
);

interface PythonModule {
  entity: GraphEntity;
  package: boolean;
}

export function createPythonResolver(
  modules: ReadonlyMap<string, GraphEntity>,
  entities: readonly GraphEntity[],
) {
  const directories = new Set<string>();
  const symbols = new Map<string, Set<string>>();
  for (const [path, module] of modules) {
    if (module.language === 'python') {
      for (const directory of ancestors(directoryOf(path)))
        directories.add(directory);
    }
  }
  for (const entity of entities) {
    if (
      entity.language === 'python' &&
      entity.kind === 'symbol' &&
      entity.fileId
    ) {
      const names = symbols.get(entity.fileId) ?? new Set();
      names.add(entity.name);
      symbols.set(entity.fileId, names);
    }
  }

  function pythonModule(path: string): PythonModule | undefined {
    if (!path) return undefined;
    for (const [filename, pkg] of [
      [`${path}/__init__.py`, true],
      [`${path}/__init__.pyi`, true],
      [`${path}.py`, false],
      [`${path}.pyi`, false],
    ] as const) {
      const entity = modules.get(filename);
      if (entity) return {entity, package: pkg};
    }
    if (directories.has(path)) {
      return {
        package: true,
        entity: {
          id: JSON.stringify(['python-namespace', path]),
          name: path.replaceAll('/', '.'),
          kind: 'module',
          type: 'namespace-package',
          language: 'python',
        },
      };
    }
    return undefined;
  }

  return function resolve(
    file: SourceFile,
    reference: AnalyzerReference,
  ): ReferenceResolution {
    const dots = /^\.+/.exec(reference.name)?.[0].length ?? 0;
    const modulePath = reference.name.slice(dots).replaceAll('.', '/');
    const directory = directoryOf(file.path);
    const relativeBase = directory && ancestors(directory)[dots - 1];
    const roots = dots ? (relativeBase ? [relativeBase] : []) : ['', 'src'];
    for (const root of roots) {
      const path = [root, modulePath].filter(Boolean).join('/');
      const base = pythonModule(path);
      if (!base) continue;

      const {member} = reference;
      if (
        member &&
        base.package &&
        !symbols.get(base.entity.fileId ?? '')?.has(member)
      ) {
        const child = pythonModule(
          posix.join(path, member.replaceAll('.', '/')),
        );
        if (child) return {status: 'inferred', entity: child.entity};
      }
      return {
        status:
          !base.entity.fileId || (!dots && root === 'src')
            ? 'inferred'
            : 'resolved',
        entity: base.entity,
      };
    }
    const standard =
      !dots && standardModules.has(reference.name.split('.')[0] ?? '');
    return {status: standard ? 'external' : 'unresolved'};
  };
}
