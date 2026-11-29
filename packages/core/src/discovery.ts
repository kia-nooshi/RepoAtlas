import {constants} from 'node:fs';
import {lstat, open, opendir, realpath, stat} from 'node:fs/promises';
import {join, posix, resolve} from 'node:path';
import {TextDecoder} from 'node:util';

import {
  classifySalesforce,
  discoverSalesforceProjects,
  programmingLanguage,
} from '@repoatlas/analyzers/salesforce-discovery';
import {sensitivePath} from '@repoatlas/analyzers/project-paths';
import type {SourceFile} from '@repoatlas/analyzers';
import {compareGraphKeys} from '@repoatlas/graph';
import type {AnalysisDiagnostic} from '@repoatlas/graph';

export interface DiscoveryLimits {
  entries: number;
  files: number;
  fileBytes: number;
  totalBytes: number;
  depth: number;
}

const defaults: DiscoveryLimits = {
  entries: 50_000,
  files: 5_000,
  fileBytes: 512 * 1024,
  totalBytes: 48 * 1024 * 1024,
  depth: 64,
};

const ignoredDirectories = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  '.pnpm-store',
  '.tooling',
  '.playwright-browsers',
  'coverage',
  'dist',
  'build',
  '__pycache__',
  '.venv',
  'venv',
  '.tox',
]);

const metadataExtensions =
  /\.(?:cls|trigger|page|component|html|css|svg|cmp|app|evt|intf|xml|object|flow|permissionset|profile|layout|flexipage|labels|resource|report|dashboard)$/i;
const configNames =
  /^(?:sfdx-project\.json|compile_commands\.json|package\.(?:json|xml)|[jt]sconfig(?:[.-][\w.-]+)?\.json)$/;

export class RepositoryAccessError extends Error {
  readonly code = 'repository-access';
}

export interface RepositoryReader {
  /** Host filesystem root, when absolute build paths can be mapped safely. */
  root?: string;
  readDirectory(path: string): AsyncIterable<RepositoryEntry>;
  readFile(path: string, maxBytes: number): Promise<Uint8Array>;
}

export interface RepositoryEntry {
  name: string;
  directory: boolean;
  symlink: boolean;
}

export class RepositoryReadError extends Error {
  readonly code: 'unsafe-path' | 'byte-limit' | 'missing';

  constructor(code: 'unsafe-path' | 'byte-limit' | 'missing', message: string) {
    super(message);
    this.code = code;
  }
}

export interface DiscoveredRepository {
  root?: string;
  files: Map<string, SourceFile>;
  configs: Map<string, string>;
  diagnostics: AnalysisDiagnostic[];
}

export async function discoverRepository(
  selectedRoot: string,
  overrides: Partial<DiscoveryLimits> = {},
  signal?: AbortSignal,
): Promise<DiscoveredRepository> {
  let root: string;
  try {
    root = await realpath(resolve(selectedRoot));
    if (!(await stat(root)).isDirectory())
      throw new Error('The selected path is not a directory.');
  } catch (cause) {
    throw new RepositoryAccessError(
      'Could not open the selected repository directory.',
      {cause},
    );
  }

  return discoverRepositoryWithReader(localReader(root), overrides, signal);
}

function localReader(root: string): RepositoryReader {
  return {
    root,
    async *readDirectory(path) {
      const absolute = join(root, path);
      if ((await realpath(absolute)) !== absolute) {
        throw new RepositoryReadError(
          'unsafe-path',
          'Skipped a redirected directory.',
        );
      }
      for await (const entry of await opendir(absolute)) {
        yield {
          name: entry.name,
          directory: entry.isDirectory(),
          symlink: entry.isSymbolicLink(),
        };
      }
    },
    async readFile(path, maxBytes) {
      const absolute = join(root, path);
      if ((await realpath(absolute)) !== absolute) {
        throw new RepositoryReadError(
          'unsafe-path',
          'Skipped a redirected file.',
        );
      }
      const before = await lstat(absolute);
      if (!before.isFile() || before.nlink !== 1) {
        throw new RepositoryReadError(
          'unsafe-path',
          'Skipped a non-regular or hard-linked file.',
        );
      }
      const {size} = before;
      if (size > maxBytes) {
        throw new RepositoryReadError(
          'byte-limit',
          'Skipped a file above the byte limit.',
        );
      }
      const handle = await open(
        absolute,
        constants.O_RDONLY |
          (constants.O_NOFOLLOW ?? 0) |
          (constants.O_NONBLOCK ?? 0),
      );
      try {
        const opened = await handle.stat();
        if (
          !opened.isFile() ||
          opened.nlink !== 1 ||
          opened.dev !== before.dev ||
          opened.ino !== before.ino ||
          opened.size !== size ||
          (await realpath(absolute)) !== absolute
        ) {
          throw new RepositoryReadError(
            'unsafe-path',
            'Skipped a file that changed during discovery.',
          );
        }
        const bytes = Buffer.alloc(size + 1);
        let offset = 0;
        while (offset < bytes.length) {
          const {bytesRead} = await handle.read(
            bytes,
            offset,
            bytes.length - offset,
            offset,
          );
          if (!bytesRead) break;
          offset += bytesRead;
        }
        const after = await handle.stat();
        if (
          offset !== size ||
          after.mtimeMs !== opened.mtimeMs ||
          after.ctimeMs !== opened.ctimeMs ||
          (await realpath(absolute)) !== absolute
        ) {
          throw new RepositoryReadError(
            'unsafe-path',
            'Skipped a file that changed while reading it.',
          );
        }
        return bytes.subarray(0, offset);
      } finally {
        await handle.close();
      }
    },
  };
}

export function mayAffectAnalysis(path: string): boolean {
  if (path === 'build/compile_commands.json') return true;
  return (
    !sensitivePath(path) &&
    !path.split('/').some((segment) => ignoredDirectories.has(segment))
  );
}

export async function discoverRepositoryWithReader(
  reader: RepositoryReader,
  overrides: Partial<DiscoveryLimits> = {},
  signal?: AbortSignal,
): Promise<DiscoveredRepository> {
  const limits = {...defaults, ...overrides};
  for (const value of Object.values(limits)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RepositoryAccessError(
        'Analysis limits must be positive integers.',
      );
    }
  }

  const diagnostics: AnalysisDiagnostic[] = [];
  const files = new Map<string, SourceFile>();
  const configs = new Map<string, string>();
  const directories = new Set(['']);
  const paths = new Set<string>();
  const toVisit = [{path: '', depth: 0}];
  let entriesSeen = 0;

  function report(
    code: string,
    message: string,
    fileId?: string,
    severity: AnalysisDiagnostic['severity'] = 'warning',
  ) {
    diagnostics.push({code, message, severity, ...(fileId && {fileId})});
  }

  while (toVisit.length) {
    const {path, depth} = toVisit.pop()!;
    signal?.throwIfAborted();
    const children: Array<{
      path: string;
      directory: boolean;
      symlink: boolean;
    }> = [];
    try {
      for await (const entry of reader.readDirectory(path)) {
        signal?.throwIfAborted();
        if (++entriesSeen > limits.entries) break;
        const {name} = entry;
        if (
          !name ||
          name === '.' ||
          name === '..' ||
          /[/\\\p{Cc}]/u.test(name)
        ) {
          report('unsafe-path', 'Skipped an entry with an invalid path.', path);
          continue;
        }
        const child = posix.join(path, name);
        if (!sensitivePath(child)) {
          children.push({
            path: child,
            directory: entry.directory,
            symlink: entry.symlink,
          });
        }
      }
    } catch (cause) {
      signal?.throwIfAborted();
      if (
        cause instanceof RepositoryReadError &&
        cause.code === 'unsafe-path' &&
        path
      ) {
        report(cause.code, cause.message, path);
        continue;
      }
      if (!path)
        throw new RepositoryAccessError(
          'Could not list the selected repository directory.',
          {cause},
        );
      report(
        'unreadable-directory',
        'Could not list a repository directory.',
        path,
      );
      continue;
    }
    if (entriesSeen > limits.entries) {
      report(
        'entry-limit',
        'Stopped discovery at the directory entry limit.',
        path,
      );
      break;
    }

    children.sort((a, b) => compareGraphKeys(b.path, a.path));
    for (const child of children) {
      const name = posix.basename(child.path);
      if (child.symlink) {
        report('symlink-skipped', 'Skipped a symbolic link.', child.path);
      } else if (child.directory) {
        if (ignoredDirectories.has(name)) continue;
        if (depth >= limits.depth) {
          report(
            'depth-limit',
            'Skipped a directory beyond the nesting limit.',
            child.path,
          );
        } else {
          directories.add(child.path);
          toVisit.push({path: child.path, depth: depth + 1});
        }
      } else if (
        programmingLanguage(child.path) ||
        metadataExtensions.test(name) ||
        configNames.test(name)
      ) {
        paths.add(child.path);
      }
    }
  }

  let totalBytes = 0;
  let totalReported = false;
  const decoder = new TextDecoder('utf-8', {fatal: true});

  async function read(
    path: string,
    optional = false,
  ): Promise<string | undefined> {
    signal?.throwIfAborted();
    const remaining = limits.totalBytes - totalBytes;
    const maxBytes = Math.min(limits.fileBytes, remaining);
    try {
      const bytes = await reader.readFile(path, maxBytes);
      signal?.throwIfAborted();
      if (bytes.byteLength > maxBytes) {
        throw new RepositoryReadError(
          'byte-limit',
          'Skipped a file above the byte limit.',
        );
      }
      totalBytes += bytes.byteLength;
      try {
        return decoder.decode(bytes);
      } catch {
        report(
          'unsupported-encoding',
          'Skipped a file that is not valid UTF-8.',
          path,
        );
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof RepositoryReadError) {
        if (error.code === 'unsafe-path') {
          report(error.code, error.message, path);
          return undefined;
        }
        if (error.code === 'byte-limit' && remaining < limits.fileBytes) {
          totalReported = true;
          report(
            'total-byte-limit',
            'Stopped reading files at the repository byte limit.',
            path,
          );
          return undefined;
        }
        if (error.code === 'byte-limit') {
          report(
            'file-size-limit',
            'Skipped a file above the per-file byte limit.',
            path,
          );
          return undefined;
        }
        if (optional && error.code === 'missing') return undefined;
      }
      if (
        optional &&
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return undefined;
      }
      report(
        'unreadable-file',
        'Could not safely read a repository file.',
        path,
      );
    }
    return undefined;
  }

  const ordered = [...paths].sort(compareGraphKeys);
  for (const path of ordered) {
    if (totalReported) break;
    if (configNames.test(posix.basename(path))) {
      const content = await read(path);
      if (content !== undefined) configs.set(path, content);
    }
  }
  if (!totalReported && !configs.has('build/compile_commands.json')) {
    const compileCommands = await read('build/compile_commands.json', true);
    if (compileCommands !== undefined)
      configs.set('build/compile_commands.json', compileCommands);
  }

  const salesforce = discoverSalesforceProjects(directories, configs);
  diagnostics.push(...salesforce.diagnostics);
  for (const path of ordered) {
    if (totalReported) break;
    const classification = classifySalesforce(path, salesforce, paths);
    const language =
      programmingLanguage(path) ??
      (classification?.type === 'apex-class' ||
      classification?.type === 'apex-trigger'
        ? 'apex'
        : classification
          ? 'salesforce'
          : undefined);
    if (!language || configNames.test(posix.basename(path))) continue;
    if (files.size >= limits.files) {
      report(
        'file-count-limit',
        'Stopped analysis at the supported file count limit.',
        path,
      );
      break;
    }

    const content = await read(path);
    if (content !== undefined) {
      files.set(path, {
        id: path,
        path,
        language,
        content,
        ...(classification && {
          salesforce: classification,
          metadataType: classification.type,
          component: classification.name,
        }),
      });
    }
  }
  return {
    ...(reader.root !== undefined && {root: reader.root}),
    files,
    configs,
    diagnostics,
  };
}
