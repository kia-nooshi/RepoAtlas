import {lstat, realpath} from 'node:fs/promises';
import {join} from 'node:path';

import {
  discoverRepository,
  discoverRepositoryWithReader,
  RepositoryReadError,
} from '@repoatlas/core/discovery';
import type {RepositoryReader} from '@repoatlas/core/discovery';
import * as vscode from 'vscode';

import {isRepositoryPath} from './protocol.ts';

export function relativeWorkspacePath(root: vscode.Uri, uri: vscode.Uri) {
  if (uri.scheme !== root.scheme || uri.authority !== root.authority) return;
  const prefix = root.path.endsWith('/') ? root.path : root.path + '/';
  if (uri.path.startsWith(prefix)) {
    const path = uri.path.slice(prefix.length);
    if (isRepositoryPath(path)) return path;
  }
}

async function checkedPath(
  root: vscode.Uri,
  path: string,
  type: vscode.FileType,
) {
  if (path && !isRepositoryPath(path)) {
    throw new RepositoryReadError('unsafe-path', 'Invalid repository path.');
  }
  let uri = root;
  const parts = path ? path.split('/') : [];
  let stat: vscode.FileStat | undefined;
  for (const [index, part] of parts.entries()) {
    uri = vscode.Uri.joinPath(uri, part);
    stat = await statWorkspacePath(uri);
    const expected =
      index === parts.length - 1 ? type : vscode.FileType.Directory;
    if (stat.type !== expected) {
      throw new RepositoryReadError(
        'unsafe-path',
        'Skipped a link or unexpected file type.',
      );
    }
  }
  return {uri, stat: stat ?? (await statWorkspacePath(uri))};
}

async function statWorkspacePath(uri: vscode.Uri) {
  try {
    return await vscode.workspace.fs.stat(uri);
  } catch (error) {
    if (
      error instanceof vscode.FileSystemError &&
      error.code === 'FileNotFound'
    ) {
      throw new RepositoryReadError(
        'missing',
        'The workspace file no longer exists.',
      );
    }
    throw error;
  }
}

export async function sourceUri(root: vscode.Uri, path: string) {
  const {uri} = await checkedPath(root, path, vscode.FileType.File);
  if (root.scheme === 'file') {
    const absolute = join(await realpath(root.fsPath), path);
    const entry = await lstat(absolute);
    if (
      (await realpath(absolute)) !== absolute ||
      !entry.isFile() ||
      entry.nlink !== 1
    ) {
      throw new RepositoryReadError(
        'unsafe-path',
        'Skipped a redirected or hard-linked source file.',
      );
    }
  }
  return uri;
}

function workspaceReader(root: vscode.Uri): RepositoryReader {
  return {
    async *readDirectory(path) {
      const {uri, stat} = await checkedPath(
        root,
        path,
        vscode.FileType.Directory,
      );
      if (stat.type !== vscode.FileType.Directory) {
        throw new RepositoryReadError(
          'unsafe-path',
          'Could not open the workspace directory.',
        );
      }
      for (const [name, type] of await vscode.workspace.fs.readDirectory(uri)) {
        yield {
          name,
          directory: Boolean(type & vscode.FileType.Directory),
          symlink: Boolean(type & vscode.FileType.SymbolicLink),
        };
      }
    },
    async readFile(path, maxBytes) {
      const {uri, stat} = await checkedPath(root, path, vscode.FileType.File);
      if (stat.size > maxBytes) {
        throw new RepositoryReadError(
          'byte-limit',
          'Skipped a file above the byte limit.',
        );
      }
      const bytes = await vscode.workspace.fs.readFile(uri);
      const after = (await checkedPath(root, path, vscode.FileType.File)).stat;
      if (
        stat.mtime !== after.mtime ||
        stat.size !== after.size ||
        bytes.length !== after.size
      ) {
        throw new RepositoryReadError(
          'unsafe-path',
          'Skipped a file that changed while reading it.',
        );
      }
      return bytes;
    },
  };
}

export function discoverWorkspace(
  folder: vscode.WorkspaceFolder,
  signal: AbortSignal,
) {
  if (folder.uri.scheme === 'file') {
    return discoverRepository(folder.uri.fsPath, {}, signal);
  }
  return discoverRepositoryWithReader(workspaceReader(folder.uri), {}, signal);
}
