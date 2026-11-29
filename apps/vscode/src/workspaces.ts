import {mayAffectAnalysis} from '@repoatlas/core/discovery';
import type {AnalysisGraph} from '@repoatlas/graph';
import {createExplorerModel} from '@repoatlas/ui/explorer-model';
import type {ExplorerModel} from '@repoatlas/ui/explorer-model';
import * as vscode from 'vscode';

import {AnalysisWorker} from './analysis-worker.ts';
import type {GraphViewState} from './protocol.ts';
import {discoverWorkspace, relativeWorkspacePath} from './workspace-reader.ts';

const scanTimeoutMs = 90_000;
const refreshDelayMs = 500;

export interface WorkspaceAnalysis extends GraphViewState {
  folder: vscode.WorkspaceFolder;
  model: ExplorerModel | undefined;
  duration: number | undefined;
}

interface Session {
  analysis: WorkspaceAnalysis;
  watcher: vscode.Disposable;
  pending: Promise<WorkspaceAnalysis> | undefined;
  timer: NodeJS.Timeout | undefined;
  changes: number;
}

export class Workspaces {
  private readonly worker: AnalysisWorker;
  private readonly sessions = new Map<string, Session>();
  private readonly changes = new vscode.EventEmitter<string>();
  private readonly subscriptions: vscode.Disposable[];
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  readonly onDidChange = this.changes.event;

  constructor(
    workerPath: string,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.worker = new AnalysisWorker(workerPath, (error) =>
      this.log.error('Workspace analysis worker error.', error),
    );
    for (const folder of vscode.workspace.workspaceFolders ?? [])
      this.add(folder);
    this.subscriptions = [
      vscode.workspace.onDidChangeWorkspaceFolders(({added, removed}) => {
        for (const folder of removed) this.remove(folder);
        for (const folder of added) this.add(folder);
      }),
      vscode.workspace.onDidChangeTextDocument(({document, contentChanges}) => {
        if (contentChanges.length || document.isDirty)
          this.documentChanged(document);
      }),
      vscode.workspace.onDidCloseTextDocument((document) =>
        this.documentChanged(document),
      ),
      vscode.workspace.onDidSaveTextDocument((document) =>
        this.fileChanged(document.uri),
      ),
    ];
  }

  list() {
    return [...this.sessions.values()].map(({analysis}) => analysis);
  }

  get(key: string) {
    return this.sessions.get(key)?.analysis;
  }

  select(analysis: WorkspaceAnalysis, id: string) {
    if (!analysis.model?.files.has(id) || analysis.selected === id) return;
    analysis.selected = id;
    this.changes.fire(analysis.folder.uri.toString());
  }

  scan(analysis: WorkspaceAnalysis) {
    const key = analysis.folder.uri.toString();
    const session = this.sessions.get(key);
    if (!session) throw new Error('The workspace folder is no longer open.');
    if (session.pending) return session.pending;
    clearTimeout(session.timer);
    session.timer = undefined;
    analysis.status = 'scanning';
    analysis.error = undefined;
    const scan = this.queue.then(async () => {
      if (!this.disposed && this.sessions.get(key) === session) {
        await this.runScan(key, session);
      }
      return analysis;
    });
    session.pending = scan;
    this.queue = scan.catch((error: unknown) =>
      this.log.error('Workspace scan failed.', error),
    );
    this.changes.fire(key);
    return scan;
  }

  private async runScan(key: string, session: Session) {
    const {analysis} = session;
    const started = Date.now();
    const version = session.changes;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;

    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Workspace analysis exceeded the time limit.'));
        }, scanTimeoutMs);
      });
      const inventory = await Promise.race([
        discoverWorkspace(analysis.folder, controller.signal),
        timeout,
      ]);
      const graph: AnalysisGraph = await this.worker.analyze(
        key,
        inventory,
        controller.signal,
      );
      if (this.disposed || this.sessions.get(key) !== session) return;
      analysis.graph = graph;
      analysis.model = createExplorerModel(graph);
      analysis.revision++;
      analysis.duration = Date.now() - started;
      if (analysis.selected && !analysis.model.files.has(analysis.selected)) {
        analysis.selected = undefined;
      }
      analysis.stale =
        session.changes !== version || this.hasUnsavedFiles(analysis);
      analysis.status = analysis.stale ? 'stale' : 'ready';
      this.log.info(
        `Analyzed ${graph.files.length} files in ${analysis.duration} ms.`,
      );
    } catch (error) {
      if (this.disposed || this.sessions.get(key) !== session) return;
      analysis.status = 'failed';
      analysis.stale = Boolean(analysis.graph);
      this.log.error('Workspace analysis failed.', error);
      analysis.error =
        'Could not analyze the workspace. See the RepoAtlas output channel for details.';
    } finally {
      clearTimeout(timer);
      session.pending = undefined;
      if (!this.disposed && this.sessions.get(key) === session) {
        this.changes.fire(key);
        if (session.changes !== version) this.schedule(session);
      }
    }
  }

  private add(folder: vscode.WorkspaceFolder) {
    const key = folder.uri.toString();
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, '**/*'),
    );
    const subscriptions = [
      watcher.onDidChange((uri) => this.fileChanged(uri)),
      watcher.onDidCreate((uri) => this.fileChanged(uri)),
      watcher.onDidDelete((uri) => this.fileChanged(uri)),
      watcher,
    ];
    this.sessions.set(key, {
      analysis: {
        folder,
        name: folder.name,
        revision: 0,
        graph: undefined,
        model: undefined,
        duration: undefined,
        selected: undefined,
        error: undefined,
        stale: false,
        status: 'idle',
      },
      watcher: vscode.Disposable.from(...subscriptions),
      pending: undefined,
      timer: undefined,
      changes: 0,
    });
    this.changes.fire(key);
  }

  private remove(folder: vscode.WorkspaceFolder) {
    const key = folder.uri.toString();
    const session = this.sessions.get(key);
    if (!session) return;
    session.watcher.dispose();
    clearTimeout(session.timer);
    this.sessions.delete(key);
    this.changes.fire(key);
  }

  private affectedPath(analysis: WorkspaceAnalysis, uri: vscode.Uri) {
    const path = relativeWorkspacePath(analysis.folder.uri, uri);
    return path && mayAffectAnalysis(path);
  }

  private hasUnsavedFiles(analysis: WorkspaceAnalysis) {
    return vscode.workspace.textDocuments.some(
      (document) =>
        document.isDirty && this.affectedPath(analysis, document.uri),
    );
  }

  private documentChanged(document: vscode.TextDocument) {
    for (const [key, {analysis, pending, timer}] of this.sessions) {
      if (!analysis.graph || !this.affectedPath(analysis, document.uri))
        continue;
      if (this.hasUnsavedFiles(analysis)) {
        if (analysis.stale) continue;
        analysis.stale = true;
        if (analysis.status === 'ready') analysis.status = 'stale';
        this.changes.fire(key);
      } else if (analysis.status === 'stale' && !pending && !timer) {
        // Covers undoing or discarding in-editor changes.
        this.schedule(this.sessions.get(key)!);
      }
    }
  }

  private fileChanged(uri: vscode.Uri) {
    for (const [key, session] of this.sessions) {
      const {analysis, pending} = session;
      if (!this.affectedPath(analysis, uri) || (!analysis.graph && !pending))
        continue;
      session.changes++;
      analysis.stale = Boolean(analysis.graph);
      if (analysis.status === 'ready') analysis.status = 'stale';
      this.changes.fire(key);
      this.schedule(session);
    }
  }

  private schedule(session: Session) {
    if (session.pending) return;
    clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      session.timer = undefined;
      void this.scan(session.analysis).catch((error: unknown) =>
        this.log.error('Could not refresh workspace analysis.', error),
      );
    }, refreshDelayMs);
  }

  dispose() {
    this.disposed = true;
    for (const subscription of this.subscriptions) subscription.dispose();
    for (const {folder} of this.list()) this.remove(folder);
    this.worker.dispose();
    this.changes.dispose();
  }
}
