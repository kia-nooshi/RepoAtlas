import type {DependencyGraph} from '@repoatlas/graph';
import cytoscape from 'cytoscape';
import type {Core} from 'cytoscape';
import {useEffect, useRef} from 'react';

const example: DependencyGraph = {
  files: [
    {id: 'index', path: 'src/index.ts'},
    {id: 'router', path: 'src/router.ts'},
    {id: 'config', path: 'src/config.ts'},
    {id: 'store', path: 'src/store.ts'},
    {id: 'types', path: 'src/types.ts'},
  ],
  edges: [
    {sourceId: 'index', targetId: 'router'},
    {sourceId: 'index', targetId: 'config'},
    {sourceId: 'router', targetId: 'store'},
    {sourceId: 'router', targetId: 'types'},
    {sourceId: 'store', targetId: 'types'},
  ],
};

export default function GraphPreview({
  graph = example,
  title = 'Example dependency graph',
}: {
  graph?: DependencyGraph;
  title?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const graphView = useRef<Core | null>(null);

  useEffect(() => {
    if (!container.current) {
      return;
    }

    const view = cytoscape({
      container: container.current,
      elements: {
        nodes: graph.files.map(({id, path}) => ({data: {id, path}})),
        edges: graph.edges.map(({sourceId, targetId}) => ({
          data: {source: sourceId, target: targetId},
        })),
      },
      layout: {name: 'breadthfirst', directed: true, padding: 48},
      maxZoom: 1.2,
      minZoom: 0.18,
      style: [
        {
          selector: 'node',
          style: {
            shape: 'round-rectangle',
            width: 132,
            height: 38,
            'background-color': '#17322f',
            'border-color': '#47766d',
            'border-width': 1,
            color: '#e2f2ee',
            label: 'data(path)',
            'font-family': 'ui-monospace, monospace',
            'font-size': 12,
            'text-halign': 'center',
            'text-valign': 'center',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.5,
            'curve-style': 'bezier',
            'line-color': '#70978e',
            'target-arrow-color': '#70978e',
            'target-arrow-shape': 'triangle',
          },
        },
        {
          selector: 'node:selected',
          style: {'border-color': '#9de7d8', 'border-width': 2},
        },
      ],
    });

    graphView.current = view;
    return () => {
      graphView.current = null;
      view.destroy();
    };
  }, [graph]);

  const sample = graph === example;
  const fileLabel = graph.files.length === 1 ? 'file' : 'files';
  const edgeLabel = sample
    ? graph.edges.length === 1
      ? 'import'
      : 'imports'
    : graph.edges.length === 1
      ? 'dependency'
      : 'dependencies';
  const paths = new Map(graph.files.map(({id, path}) => [id, path]));

  return (
    <section className="graph-card" aria-labelledby="graph-title">
      <div className="graph-header">
        <div>
          <h2 id="graph-title">{title}</h2>
          <p>
            {sample
              ? 'Sample TypeScript imports'
              : 'Resolved and inferred file dependencies'}
          </p>
        </div>
        <button
          className="button"
          type="button"
          onClick={() => graphView.current?.fit(undefined, 48)}
        >
          Fit graph
        </button>
      </div>
      <div
        className="graph-viewport"
        ref={container}
        role="img"
        aria-label={`${sample ? 'Example graph' : 'Dependency graph'} with ${graph.files.length} ${fileLabel} and ${graph.edges.length} ${edgeLabel}`}
      />
      <details className="graph-footer">
        <summary>
          {graph.files.length} {fileLabel} · {graph.edges.length} {edgeLabel}
        </summary>
        <ul>
          {graph.edges.slice(0, 250).map(({sourceId, targetId}) => (
            <li key={`${sourceId}-${targetId}`}>
              <code>{paths.get(sourceId)}</code>{' '}
              {sample ? 'imports' : 'depends on'}{' '}
              <code>{paths.get(targetId)}</code>
            </li>
          ))}
        </ul>
        {graph.edges.length > 250 && (
          <p>Showing the first 250 dependencies in this list.</p>
        )}
      </details>
    </section>
  );
}
