import * as vscode from 'vscode';

import {GraphPanels} from './graph-panel.ts';
import {parseGraphRequest} from './protocol.ts';
import type {GraphRequest} from './protocol.ts';
import {Sidebar} from './sidebar.ts';
import {relativeWorkspacePath, sourceUri} from './workspace-reader.ts';
import {Workspaces} from './workspaces.ts';
import type {WorkspaceAnalysis} from './workspaces.ts';

export function activate(context: vscode.ExtensionContext) {
  const log = vscode.window.createOutputChannel('RepoAtlas', {log: true});
  const workspaces = new Workspaces(
    context.asAbsolutePath('dist/analyzer.mjs'),
    log,
  );
  const sidebar = new Sidebar(workspaces);
  const tree = vscode.window.createTreeView('repoatlas.repository', {
    treeDataProvider: sidebar,
  });
  const panels = new GraphPanels(
    context.extensionUri,
    workspaces,
    log,
    navigate,
  );

  async function chooseFolder(hint?: unknown) {
    if (typeof hint === 'string') return workspaces.get(hint);
    const active = vscode.window.activeTextEditor?.document.uri;
    const folder = active && vscode.workspace.getWorkspaceFolder(active);
    if (folder) return workspaces.get(folder.uri.toString());
    const choices = workspaces.list();
    if (choices.length === 1) return choices[0];
    if (choices.length > 1) {
      const choice = await vscode.window.showQuickPick(
        choices.map((analysis) => ({
          label: analysis.name,
          detail: analysis.folder.uri.path,
          analysis,
        })),
        {placeHolder: 'Select a workspace folder to analyze'},
      );
      return choice?.analysis;
    }
    void vscode.window.showWarningMessage(
      'Open a workspace folder to use RepoAtlas.',
    );
  }

  async function scan(analysis: WorkspaceAnalysis) {
    const result = await workspaces.scan(analysis);
    if (result.error) {
      void vscode.window.showErrorMessage(result.error);
    } else {
      const uri = vscode.window.activeTextEditor?.document.uri;
      const active = uri && relativeWorkspacePath(analysis.folder.uri, uri);
      if (active) workspaces.select(analysis, active);
    }
    return result;
  }

  async function navigate(key: string, request: GraphRequest) {
    const analysis = workspaces.get(key);
    if (!analysis) return;
    if (request.type === 'analyze') {
      await scan(analysis);
      return;
    }
    if (request.type === 'ready' || request.revision !== analysis.revision)
      return;

    const edge =
      request.type === 'revealEdge'
        ? analysis.graph?.edges[request.index]
        : undefined;
    if (request.type === 'revealEdge' && edge?.category !== 'dependency')
      return;
    const fileId = request.type === 'openFile' ? request.id : edge?.sourceId;
    const file = fileId && analysis.model?.files.get(fileId);
    if (!file) return;
    try {
      const uri = await sourceUri(analysis.folder.uri, file.path);
      const document = await vscode.workspace.openTextDocument(uri);
      const position =
        edge?.location &&
        document.validatePosition(
          new vscode.Position(edge.location.line - 1, edge.location.column - 1),
        );
      const selection = position && new vscode.Range(position, position);
      if (
        workspaces.get(key) !== analysis ||
        request.revision !== analysis.revision
      )
        return;
      await vscode.window.showTextDocument(document, {
        viewColumn: vscode.ViewColumn.One,
        preview: true,
        ...(selection && {selection}),
      });
      workspaces.select(analysis, file.id);
    } catch (error) {
      log.warn('Could not open workspace source.', error);
      void vscode.window.showWarningMessage(
        'Could not open the source file. Run workspace analysis again if the file moved.',
      );
    }
  }

  function register<T extends unknown[]>(
    name: string,
    run: (...args: T) => unknown,
  ) {
    context.subscriptions.push(
      vscode.commands.registerCommand(
        'repoatlas.' + name,
        async (...args: T) => {
          try {
            return await run(...args);
          } catch (error) {
            log.error('RepoAtlas command failed.', error);
            void vscode.window.showErrorMessage(
              'RepoAtlas could not complete the command. See the RepoAtlas output channel.',
            );
          }
        },
      ),
    );
  }

  register('showStatus', async () => {
    await vscode.commands.executeCommand('repoatlas.repository.focus');
  });
  register('analyzeWorkspace', async (hint?: unknown) => {
    const analysis = await chooseFolder(hint);
    if (analysis) await scan(analysis);
  });
  register('analyzeFile', async (resource?: unknown) => {
    const uri =
      resource instanceof vscode.Uri
        ? resource
        : vscode.window.activeTextEditor?.document.uri;
    const folder = uri && vscode.workspace.getWorkspaceFolder(uri);
    const analysis = folder && workspaces.get(folder.uri.toString());
    const id =
      uri && analysis && relativeWorkspacePath(analysis.folder.uri, uri);
    if (!analysis || !id) {
      void vscode.window.showWarningMessage(
        'Select a source file inside an open workspace folder.',
      );
      return;
    }
    if (!analysis.graph || analysis.status !== 'ready') await scan(analysis);
    if (!analysis.model?.files.has(id)) {
      void vscode.window.showWarningMessage(
        'The selected file is outside the supported analysis inventory. See the RepoAtlas sidebar for diagnostics.',
      );
      return;
    }
    workspaces.select(analysis, id);
    await vscode.commands.executeCommand('repoatlas.repository.focus');
  });
  register('openGraph', async (hint?: unknown) => {
    const analysis = await chooseFolder(hint);
    if (!analysis) return;
    panels.open(analysis);
    if (analysis.status === 'idle') await scan(analysis);
  });
  register('navigate', async (key: unknown, value: unknown) => {
    const request = parseGraphRequest(value);
    if (
      typeof key === 'string' &&
      (request?.type === 'openFile' || request?.type === 'revealEdge')
    ) {
      await navigate(key, request);
    }
  });

  context.subscriptions.push(
    log,
    workspaces,
    sidebar,
    tree,
    panels,
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor) return;
      const uri = editor.document.uri;
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      const analysis = folder && workspaces.get(folder.uri.toString());
      const id = analysis && relativeWorkspacePath(analysis.folder.uri, uri);
      if (analysis && id) workspaces.select(analysis, id);
    }),
  );

  return {
    isGraphReady: (folder: vscode.Uri) => panels.isReady(folder),
    getAnalysis(folder: vscode.Uri) {
      const analysis = workspaces.get(folder.toString());
      if (!analysis) return;
      const {name, status, revision, graph, selected, stale, error} = analysis;
      return {name, status, revision, graph, selected, stale, error};
    },
  };
}
