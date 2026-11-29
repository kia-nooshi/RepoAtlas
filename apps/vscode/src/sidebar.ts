import type {AnalysisLanguage} from '@repoatlas/graph';
import {languages} from '@repoatlas/ui';
import * as vscode from 'vscode';

import type {GraphRequest} from './protocol.ts';
import type {WorkspaceAnalysis, Workspaces} from './workspaces.ts';

const itemLimit = 100;
const coverage: Record<AnalysisLanguage, string> = {
  typescript: 'Dynamic import expressions can remain unresolved.',
  javascript: 'Dynamic import and require expressions can remain unresolved.',
  python:
    'Dynamic imports and installed environments are outside the resolver.',
  c: 'Macro includes and system header resolution are outside the resolver.',
  apex: 'Dynamic dispatch and SOQL relationships have limited coverage.',
  salesforce:
    'Relationships are limited to supported metadata types and declared references.',
};
type Navigation = Exclude<GraphRequest, {type: 'ready' | 'analyze'}>;

interface Row {
  item: vscode.TreeItem;
  children?: () => Row[];
}

function leaf(label: string, detail?: string, icon?: string): Row {
  const item = new vscode.TreeItem(label);
  if (detail) item.description = detail;
  if (icon) item.iconPath = new vscode.ThemeIcon(icon);
  return {item};
}

function branch(label: string, children: () => Row[], open = false): Row {
  return {
    item: new vscode.TreeItem(
      label,
      open
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed,
    ),
    children,
  };
}

function command(row: Row, id: string, args: unknown[]) {
  row.item.command = {
    command: id,
    title: row.item.label as string,
    arguments: args,
  };
  return row;
}

export class Sidebar
  implements vscode.TreeDataProvider<Row>, vscode.Disposable
{
  private readonly change = new vscode.EventEmitter<void>();
  private readonly changed: vscode.Disposable;
  readonly onDidChangeTreeData = this.change.event;

  constructor(private readonly workspaces: Workspaces) {
    this.changed = workspaces.onDidChange(() => this.change.fire());
  }

  getTreeItem(row: Row) {
    return row.item;
  }

  getChildren(row?: Row): Row[] {
    if (row) return row.children?.() ?? [];
    return this.workspaces.list().map((analysis) => {
      const root = branch(analysis.name, () => this.describe(analysis), true);
      root.item.id = analysis.folder.uri.toString();
      root.item.iconPath = vscode.ThemeIcon.Folder;
      root.item.tooltip =
        analysis.folder.uri.scheme === 'file'
          ? analysis.folder.uri.fsPath
          : analysis.folder.uri.toString();
      return root;
    });
  }

  private describe(analysis: WorkspaceAnalysis) {
    const {folder, model, graph, status, error, stale, selected, revision} =
      analysis;
    const key = folder.uri.toString();
    const statusMessage = {
      idle: 'Ready to analyze',
      scanning: stale ? 'Refreshing stale analysis…' : 'Analyzing workspace…',
      ready: 'Analysis up to date',
      stale: 'Analysis is stale',
      failed: stale
        ? 'Refresh failed · previous results are stale'
        : 'Analysis failed',
    }[status];
    const rows = [
      leaf(statusMessage, undefined, status === 'ready' ? 'check' : 'info'),
    ];
    if (error) rows.push(leaf(error, undefined, 'error'));
    rows.push(
      command(
        leaf('Analyze workspace', undefined, 'play'),
        'repoatlas.analyzeWorkspace',
        [key],
      ),
    );
    if (!graph || !model) return rows;

    const nav = (
      label: string,
      request: Navigation,
      detail?: string,
      icon?: string,
    ) =>
      command(leaf(label, detail, icon), 'repoatlas.navigate', [key, request]);
    const fileRow = (id: string) =>
      nav(
        model.files.get(id)?.path ?? id,
        {type: 'openFile', revision, id},
        undefined,
        'file-code',
      );
    rows.push(
      leaf(
        `${graph.files.length} files · ${graph.edges.filter((edge) => edge.category === 'dependency').length} dependency references`,
        analysis.duration === undefined ? undefined : `${analysis.duration} ms`,
      ),
    );
    rows.push(
      command(
        leaf('Open architecture graph', undefined, 'type-hierarchy'),
        'repoatlas.openGraph',
        [key],
      ),
    );

    rows.push(
      branch('Analysis coverage', () => {
        const counts = new Map<AnalysisLanguage, number>();
        for (const {language} of graph.files) {
          counts.set(language, (counts.get(language) ?? 0) + 1);
        }
        return [...counts].map(([language, count]) => {
          const row = leaf(languages[language].label, `${count} files`);
          row.item.tooltip = coverage[language];
          return row;
        });
      }),
    );
    const diagnostics = graph.diagnostics;
    rows.push(
      branch(`Diagnostics (${diagnostics.length})`, () => {
        const displayed = diagnostics.slice(0, itemLimit).map((diagnostic) => {
          const row = leaf(
            diagnostic.message,
            diagnostic.fileId,
            diagnostic.severity,
          );
          row.item.tooltip =
            diagnostic.code +
            (diagnostic.location ? ` · line ${diagnostic.location.line}` : '');
          const {fileId} = diagnostic;
          if (fileId && model.files.has(fileId)) {
            command(row, 'repoatlas.navigate', [
              key,
              {type: 'openFile', revision, id: fileId} satisfies Navigation,
            ]);
          }
          return row;
        });
        return withLimit(displayed, diagnostics.length);
      }),
    );

    const file = selected && model.files.get(selected);
    if (!file) {
      rows.push(
        command(
          leaf('Analyze the active file', undefined, 'file-code'),
          'repoatlas.analyzeFile',
          [],
        ),
      );
      return rows;
    }

    const outgoing = model.outgoing.get(file.id) ?? [];
    const incoming = model.incoming.get(file.id) ?? [];
    const dependencies = model.queries.directDependencies(file.id);
    const direct = new Set(model.queries.directDependents(file.id));
    const transitive = model.queries
      .transitiveDependents(file.id)
      .filter((id) => !direct.has(id));
    const edgeIndexes = new Map(
      graph.edges.map((edge, index) => [edge, index]),
    );
    rows.push(
      branch(
        file.path,
        () => [
          leaf(languages[file.language].label, file.metadataType),
          branch(`Direct dependencies (${dependencies.length})`, () =>
            withLimit(
              dependencies.slice(0, itemLimit).map(fileRow),
              dependencies.length,
            ),
          ),
          branch(`Dependency references (${outgoing.length})`, () =>
            withLimit(
              outgoing.slice(0, itemLimit).map((edge) => {
                const label =
                  model.files.get(edge.targetId)?.path ??
                  edge.reference ??
                  edge.kind;
                return edge.location
                  ? nav(
                      label,
                      {
                        type: 'revealEdge',
                        revision,
                        index: edgeIndexes.get(edge)!,
                      },
                      edge.status,
                      'arrow-right',
                    )
                  : leaf(label, edge.status, 'arrow-right');
              }),
              outgoing.length,
            ),
          ),
          branch(`Direct dependents (${direct.size})`, () =>
            withLimit(
              [...direct].slice(0, itemLimit).map(fileRow),
              direct.size,
            ),
          ),
          branch(`Dependent references (${incoming.length})`, () =>
            withLimit(
              incoming.slice(0, itemLimit).map((edge) =>
                nav(
                  edge.sourceId,
                  {
                    type: 'revealEdge',
                    revision,
                    index: edgeIndexes.get(edge)!,
                  },
                  edge.status,
                  'references',
                ),
              ),
              incoming.length,
            ),
          ),
          branch(`Additional potential dependents (${transitive.length})`, () =>
            withLimit(
              transitive.slice(0, itemLimit).map(fileRow),
              transitive.length,
            ),
          ),
        ],
        true,
      ),
    );
    return rows;
  }

  dispose() {
    this.changed.dispose();
    this.change.dispose();
  }
}

function withLimit(rows: Row[], total: number) {
  if (!total) return [leaf('None')];
  if (total > rows.length)
    rows.push(leaf(`${total - rows.length} more. Open the graph to explore.`));
  return rows;
}
