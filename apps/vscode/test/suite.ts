import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

import * as vscode from 'vscode';

import type {activate} from '../src/extension.ts';
import {discoverWorkspace} from '../src/workspace-reader.ts';

export async function run() {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert(folder);
  const key = folder.uri.toString();
  const extension = vscode.extensions.getExtension<ReturnType<typeof activate>>(
    'repoatlas.repoatlas-vscode',
  );
  assert(extension);
  const api = await extension.activate();

  const commands = await vscode.commands.getCommands(true);
  for (const command of [
    'showStatus',
    'analyzeWorkspace',
    'analyzeFile',
    'openGraph',
  ]) {
    assert(commands.includes('repoatlas.' + command), command);
  }
  await vscode.commands.executeCommand('repoatlas.showStatus');
  console.log('PASS command registration and sidebar');

  await vscode.commands.executeCommand('repoatlas.analyzeWorkspace', key);
  const initial = api.getAnalysis(folder.uri);
  assert.equal(initial?.status, 'ready', JSON.stringify(initial?.error));
  assert(initial.graph);
  assert.deepEqual(
    new Set(initial.graph.files.map(({language}) => language)),
    new Set(['typescript', 'javascript', 'python', 'c']),
  );
  for (const [source, target, status] of [
    ['src/main.ts', 'src/lib/value.ts', 'resolved'],
    ['src/sample_pkg/service.py', 'src/sample_pkg/helper.py', 'inferred'],
    ['c/main.c', 'c/local.h', 'resolved'],
  ]) {
    assert(
      initial.graph.edges.some(
        (edge) =>
          edge.sourceId === source &&
          edge.targetId === target &&
          edge.status === status,
      ),
      source + ' → ' + target,
    );
  }
  assert(
    initial.graph.diagnostics.some(
      (diagnostic) => diagnostic.code === 'unresolved-reference',
    ),
  );
  console.log(
    'PASS workspace analysis, parser assets, aliases, dependencies and diagnostics',
  );

  const source = vscode.Uri.joinPath(folder.uri, 'src/main.ts');
  const target = vscode.Uri.joinPath(folder.uri, 'src/lib/value.ts');
  await vscode.commands.executeCommand('repoatlas.analyzeFile', source);
  assert.equal(api.getAnalysis(folder.uri)?.selected, 'src/main.ts');
  await vscode.commands.executeCommand('repoatlas.openGraph', key);
  await eventually(
    () => api.isGraphReady(folder.uri),
    'The graph webview did not load and connect.',
  );
  assert(
    vscode.window.tabGroups.all.some((group) =>
      group.tabs.some(
        (tab) =>
          tab.input instanceof vscode.TabInputWebview &&
          tab.input.viewType.includes('repoatlas.architecture'),
      ),
    ),
  );
  console.log('PASS selected-file command and live webview handshake');

  await vscode.commands.executeCommand('repoatlas.navigate', key, {
    type: 'openFile',
    id: 'src/lib/value.ts',
    revision: initial.revision,
  });
  await eventually(
    () => activeUri() === target.toString(),
    'Graph node navigation did not open source.',
  );
  const index = initial.graph.edges.findIndex(
    (edge) =>
      edge.sourceId === 'src/main.ts' &&
      edge.targetId === 'src/lib/value.ts' &&
      edge.location,
  );
  const location = initial.graph.edges[index]?.location;
  assert(location);
  await vscode.commands.executeCommand('repoatlas.navigate', key, {
    type: 'revealEdge',
    index,
    revision: initial.revision,
  });
  assert.equal(activeUri(), source.toString());
  assert.equal(
    vscode.window.activeTextEditor?.selection.active.line,
    location.line - 1,
  );
  assert.equal(
    vscode.window.activeTextEditor?.selection.active.character,
    location.column - 1,
  );
  console.log('PASS source and edge evidence navigation');

  await vscode.commands.executeCommand('repoatlas.navigate', key, {
    type: 'openFile',
    id: '../outside.ts',
    revision: initial.revision,
  });
  await vscode.commands.executeCommand('repoatlas.navigate', key, {
    type: 'openFile',
    id: 'src/lib/value.ts',
    revision: initial.revision + 1,
  });
  assert.equal(activeUri(), source.toString());
  await vscode.commands.executeCommand(
    'repoatlas.analyzeFile',
    vscode.Uri.joinPath(folder.uri, 'unsupported.txt'),
  );
  assert.equal(api.getAnalysis(folder.uri)?.selected, 'src/main.ts');
  console.log(
    'PASS unsupported file, unsafe path and outdated message handling',
  );

  const editor = vscode.window.activeTextEditor;
  assert(editor);
  assert(
    await editor.edit((edit) =>
      edit.insert(
        new vscode.Position(0, 0),
        "import './extension-test-missing.js';\n",
      ),
    ),
  );
  await eventually(
    () => api.getAnalysis(folder.uri)?.stale === true,
    'Unsaved changes did not mark results stale.',
  );
  assert.equal(api.getAnalysis(folder.uri)?.revision, initial.revision);
  assert(await editor.document.save());
  await eventually(() => {
    const state = api.getAnalysis(folder.uri);
    return (
      state?.status === 'ready' &&
      state.revision > initial.revision &&
      Boolean(
        state.graph?.edges.some(
          (edge) =>
            edge.reference === './extension-test-missing.js' &&
            edge.status === 'unresolved',
        ),
      )
    );
  }, 'The saved change was not reflected in the refreshed graph.');
  console.log('PASS stale indicator and automatic analysis after save');

  await testWorkspaceProvider();
  console.log('PASS virtual workspace provider and symbolic link exclusion');
}

function activeUri() {
  return vscode.window.activeTextEditor?.document.uri.toString();
}

async function eventually(check: () => boolean, message: string) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (check()) return;
    await delay(100);
  }
  assert.fail(message);
}

async function testWorkspaceProvider() {
  const events = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  const directory = vscode.FileType.Directory;
  const file = vscode.FileType.File;
  const source = Buffer.from("export const virtual = 'fixture';");
  const provider = vscode.workspace.registerFileSystemProvider(
    'repoatlas-fixture',
    {
      onDidChangeFile: events.event,
      watch: () => new vscode.Disposable(() => undefined),
      stat(uri) {
        if (uri.path === '/virtual')
          return {type: directory, ctime: 0, mtime: 0, size: 0};
        if (uri.path === '/virtual/index.ts')
          return {type: file, ctime: 0, mtime: 0, size: source.length};
        throw vscode.FileSystemError.FileNotFound(uri);
      },
      readDirectory: () => [
        ['index.ts', file],
        ['link.ts', file | vscode.FileType.SymbolicLink],
      ],
      readFile(uri) {
        assert.equal(uri.path, '/virtual/index.ts');
        return source;
      },
      createDirectory: () => {
        throw vscode.FileSystemError.NoPermissions();
      },
      writeFile: () => {
        throw vscode.FileSystemError.NoPermissions();
      },
      delete: () => {
        throw vscode.FileSystemError.NoPermissions();
      },
      rename: () => {
        throw vscode.FileSystemError.NoPermissions();
      },
    },
    {isCaseSensitive: true, isReadonly: true},
  );
  try {
    const uri = vscode.Uri.parse('repoatlas-fixture:/virtual');
    const result = await discoverWorkspace(
      {uri, name: 'Virtual', index: 0},
      new AbortController().signal,
    );
    assert.deepEqual([...result.files.keys()], ['index.ts']);
    assert(
      result.diagnostics.some(
        (diagnostic) => diagnostic.code === 'symlink-skipped',
      ),
    );
  } finally {
    provider.dispose();
    events.dispose();
  }
}
