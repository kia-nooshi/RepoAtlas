import type {AnalysisEdge} from '@repoatlas/graph';
import {Badge, Button, languages} from '@repoatlas/ui';
import {
  buildScene,
  createExplorerModel,
  localDependencies,
} from '@repoatlas/ui/explorer-model';
import GraphCanvas from '@repoatlas/ui/graph-canvas';
import {useEffect, useMemo, useState} from 'react';
import {createRoot} from 'react-dom/client';

import type {GraphRequest, GraphViewState} from './protocol.ts';
import './graph.css';

declare function acquireVsCodeApi(): {
  postMessage(message: GraphRequest): void;
};

const vscode = acquireVsCodeApi();
const pageSize = 72;
const maxVisible = 360;

function App() {
  const [state, setState] = useState<GraphViewState>();
  const [focus, setFocus] = useState<string>();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [evidence, setEvidence] = useState<{source: string; target: string}>();

  useEffect(() => {
    function receive(
      event: MessageEvent<{type: 'state'; state: GraphViewState}>,
    ) {
      if (event.data?.type !== 'state') return;
      const next = event.data.state;
      setState((previous) =>
        previous?.revision === next.revision && !next.graph
          ? {...next, graph: previous.graph}
          : next,
      );
    }
    window.addEventListener('message', receive);
    vscode.postMessage({type: 'ready'});
    return () => window.removeEventListener('message', receive);
  }, []);

  const graph = state?.graph;
  const model = useMemo(() => graph && createExplorerModel(graph), [graph]);
  const edgeIndexes = useMemo(
    () => new Map(graph?.edges.map((edge, index) => [edge, index])),
    [graph],
  );
  const selected = focus && model?.files.has(focus) ? focus : undefined;
  const scene = useMemo(
    () =>
      model &&
      buildScene(model, {
        ...(selected && {selected}),
        limit,
        expanded,
        depth: 2,
        grouping: model.files.size > pageSize,
        filter: localDependencies,
      }),
    [model, selected, expanded, limit],
  );
  const search = query.trim() && model ? model.search(query) : [];
  const inspected = selected ?? state?.selected;
  const inspectedFile = inspected ? model?.files.get(inspected) : undefined;
  const edges =
    evidence && model
      ? (model.outgoing.get(evidence.source) ?? []).filter(
          (edge) => edge.targetId === evidence.target,
        )
      : [];
  const revision = state?.revision ?? 0;
  const open = (id: string) =>
    vscode.postMessage({type: 'openFile', id, revision});
  const outgoing =
    inspected && model ? (model.outgoing.get(inspected) ?? []) : [];
  const incoming =
    inspected && model ? (model.incoming.get(inspected) ?? []) : [];

  function edgeRow(edge: AnalysisEdge) {
    const index = edgeIndexes.get(edge)!;
    return (
      <li key={index}>
        <span>
          {edge.reference ?? edge.kind} <Badge>{edge.status}</Badge>
        </span>
        {edge.location && (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              vscode.postMessage({type: 'revealEdge', index, revision})
            }
          >
            {edge.sourceId}:{edge.location.line}
          </Button>
        )}
      </li>
    );
  }

  function focusOn(id: string | undefined) {
    setFocus(id);
    setEvidence(undefined);
  }

  return (
    <main>
      <header>
        <div>
          <h1>{state?.name ?? 'RepoAtlas'}</h1>
          <p>Architecture graph</p>
        </div>
        <Button
          type="button"
          disabled={!state || state.status === 'scanning'}
          onClick={() => vscode.postMessage({type: 'analyze'})}
        >
          Analyze workspace
        </Button>
      </header>
      {(!state || state.status === 'scanning') && (
        <p role="status">Analyzing workspace…</p>
      )}
      {state?.stale && (
        <p role="status" className="notice">
          Showing stale results. Save edits to refresh the analysis.
        </p>
      )}
      {state?.error && <p role="alert">{state.error}</p>}
      {graph && graph.files.length === 0 && (
        <p>No supported source files were found.</p>
      )}
      {scene && model && model.files.size > 0 && (
        <>
          <div className="graph-toolbar">
            <label>
              Find a file or module
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter by path or module"
              />
            </label>
            {selected && (
              <Button
                variant="outline"
                type="button"
                onClick={() => focusOn(undefined)}
              >
                Show workspace
              </Button>
            )}
            <span>{model.files.size} analyzed files</span>
          </div>
          {query.trim() && (
            <ul className="results" aria-label="Matching files">
              {search.length === 0 && <li>No matching files.</li>}
              {search.slice(0, 40).map((file) => (
                <li key={file.id}>
                  <button
                    type="button"
                    onClick={() => {
                      focusOn(file.id);
                      setQuery('');
                    }}
                  >
                    {file.path}
                  </button>
                </li>
              ))}
              {search.length > 40 && (
                <li>Refine the search to see more matches.</li>
              )}
            </ul>
          )}
          <GraphCanvas
            scene={scene}
            selected={inspected}
            label="Directed workspace dependency graph"
            onFile={(id) => {
              focusOn(id);
              open(id);
            }}
            onEdge={(source, target) => setEvidence({source, target})}
            onFolder={(folder) =>
              setExpanded((previous) => {
                const next = new Set(previous);
                if (!next.delete(folder)) next.add(folder);
                return next;
              })
            }
          />
          <div className="graph-toolbar">
            {scene.hiddenFiles > 0 && (
              <span>{scene.hiddenFiles} files hidden in this view</span>
            )}
            {scene.omittedEdges > 0 && (
              <span>{scene.omittedEdges} references omitted</span>
            )}
            {scene.canLoadMore && limit < maxVisible && (
              <Button
                variant="outline"
                type="button"
                onClick={() =>
                  setLimit((size) => Math.min(maxVisible, size + pageSize))
                }
              >
                Show more
              </Button>
            )}
          </div>
          {evidence && (
            <section aria-label="Dependency evidence">
              <h2>Dependency evidence</h2>
              <p>
                {evidence.source} → {evidence.target}
              </p>
              <ul>{edges.slice(0, 50).map(edgeRow)}</ul>
            </section>
          )}
          {inspectedFile && (
            <section aria-label="Selected file">
              <div className="graph-toolbar">
                <h2>{inspectedFile.path}</h2>
                <Badge>{languages[inspectedFile.language].label}</Badge>
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => open(inspectedFile.id)}
                >
                  Open source
                </Button>
                {!selected && (
                  <Button
                    variant="outline"
                    type="button"
                    onClick={() => focusOn(inspectedFile.id)}
                  >
                    Focus graph
                  </Button>
                )}
              </div>
              <details>
                <summary>Dependencies ({outgoing.length})</summary>
                <ul>{outgoing.slice(0, 50).map(edgeRow)}</ul>
              </details>
              <details>
                <summary>Dependent references ({incoming.length})</summary>
                <ul>{incoming.slice(0, 50).map(edgeRow)}</ul>
              </details>
            </section>
          )}
        </>
      )}
    </main>
  );
}

const mount = document.getElementById('root');
if (mount) createRoot(mount).render(<App />);
