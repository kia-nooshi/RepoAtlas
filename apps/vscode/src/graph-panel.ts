import {randomBytes} from 'node:crypto';

import * as vscode from 'vscode';

import {parseGraphRequest} from './protocol.ts';
import type {GraphRequest, GraphViewState} from './protocol.ts';
import type {WorkspaceAnalysis, Workspaces} from './workspaces.ts';

const viewType = 'repoatlas.architecture';

export class GraphPanels {
  private readonly panels = new Map<
    string,
    {
      panel: vscode.WebviewPanel;
      ready: boolean;
      sentRevision: number | undefined;
    }
  >();
  private readonly updates: vscode.Disposable;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly workspaces: Workspaces,
    private readonly log: vscode.LogOutputChannel,
    private readonly handle: (
      key: string,
      request: GraphRequest,
    ) => Promise<void>,
  ) {
    this.updates = workspaces.onDidChange((key) => this.update(key));
  }

  isReady(folder: vscode.Uri) {
    return this.panels.get(folder.toString())?.ready ?? false;
  }

  open(analysis: WorkspaceAnalysis) {
    const key = analysis.folder.uri.toString();
    const existing = this.panels.get(key);
    if (existing) {
      existing.panel.reveal();
      return;
    }

    const assets = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const panel = vscode.window.createWebviewPanel(
      viewType,
      'RepoAtlas: ' + analysis.name,
      vscode.ViewColumn.Beside,
      {enableScripts: true, localResourceRoots: [assets]},
    );
    const entry = {
      panel,
      ready: false,
      sentRevision: undefined as number | undefined,
    };
    this.panels.set(key, entry);
    const messages = panel.webview.onDidReceiveMessage((value: unknown) => {
      const request = parseGraphRequest(value);
      if (!request) {
        this.log.warn('Ignored an invalid architecture webview message.');
        return;
      }
      if (request.type === 'ready') {
        entry.ready = true;
        entry.sentRevision = undefined;
        this.update(key);
        return;
      }
      if (entry.ready)
        void this.handle(key, request).catch((error: unknown) =>
          this.log.error('Architecture webview request failed.', error),
        );
    });
    const visibility = panel.onDidChangeViewState(() => this.update(key));
    panel.onDidDispose(() => {
      messages.dispose();
      visibility.dispose();
      this.panels.delete(key);
    });
    panel.webview.html = content(panel.webview, assets);
  }

  private update(key: string) {
    const entry = this.panels.get(key);
    if (!entry) return;
    const analysis = this.workspaces.get(key);
    if (!analysis) {
      entry.panel.dispose();
      return;
    }
    if (!entry.ready || !entry.panel.visible) return;

    const {name, status, revision, graph, selected, stale, error} = analysis;
    const state: GraphViewState = {
      name,
      status,
      revision,
      graph: entry.sentRevision !== revision ? graph : undefined,
      selected,
      stale,
      error,
    };
    entry.sentRevision = revision;
    void entry.panel.webview
      .postMessage({type: 'state', state})
      .then(undefined, (error: unknown) =>
        this.log.error('Could not send architecture graph state.', error),
      );
  }

  dispose() {
    this.updates.dispose();
    for (const {panel} of this.panels.values()) panel.dispose();
  }
}

function content(webview: vscode.Webview, assets: vscode.Uri) {
  const nonce = randomBytes(18).toString('base64');
  const source = webview.cspSource;
  const script = webview
    .asWebviewUri(vscode.Uri.joinPath(assets, 'graph.js'))
    .toString();
  const stylesheet = webview
    .asWebviewUri(vscode.Uri.joinPath(assets, 'graph.css'))
    .toString();
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${source}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${stylesheet}">
  <title>RepoAtlas Architecture</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" defer src="${script}"></script>
</body>
</html>`;
}
