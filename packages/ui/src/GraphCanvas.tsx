import cytoscape from 'cytoscape';
import type {Core, ElementDefinition, StylesheetStyle} from 'cytoscape';
import {Maximize, Minus, Plus} from 'lucide-react';
import {useEffect, useRef} from 'react';

import {Button} from './components.tsx';
import type {GraphScene} from './explorer-model.ts';

const styles: StylesheetStyle[] = [
  {
    selector: 'node',
    style: {
      shape: 'round-rectangle',
      width: 116,
      height: 30,
      'background-color': '#20232e',
      'border-color': 'data(color)',
      'border-width': 1,
      label: 'data(label)',
      color: '#e8e9f3',
      'font-size': 10,
      'font-family': 'monospace',
      'text-valign': 'center',
      'text-halign': 'center',
      'text-wrap': 'ellipsis',
      'text-max-width': '105px',
    },
  },
  {
    selector: 'node[folder]',
    style: {
      width: 142,
      height: 37,
      'background-color': '#242039',
      'border-color': '#615498',
      'text-max-width': '128px',
    },
  },
  {
    selector: ':parent',
    style: {
      'background-color': '#211e32',
      'background-opacity': 0.55,
      padding: '11px',
      'text-valign': 'top',
      'text-margin-y': -4,
    },
  },
  {
    selector: 'node[marker = "source"]',
    style: {
      'background-color': '#43367c',
      'border-color': '#ae9fff',
      'border-width': 2,
    },
  },
  {
    selector: 'node[marker = "direct"]',
    style: {'background-color': '#15352d', 'border-color': '#6dd9ae'},
  },
  {
    selector: 'node[marker = "transitive"]',
    style: {'background-color': '#142c40', 'border-color': '#80baf5'},
  },
  {
    selector: 'node:selected',
    style: {
      'border-width': 3,
      'border-color': '#bcb1ff',
      'background-color': '#3a305e',
    },
  },
  {
    selector: 'edge',
    style: {
      width: 1.3,
      'curve-style': 'bezier',
      'line-color': '#645e83',
      'target-arrow-color': '#8b82b2',
      'target-arrow-shape': 'triangle',
    },
  },
  {selector: 'edge[inferred = 1]', style: {'line-style': 'dashed'}},
  {
    selector: 'edge[count > 1]',
    style: {
      label: 'data(count)',
      'font-size': 8,
      color: '#c1b8e5',
      'text-background-color': '#151622',
      'text-background-opacity': 1,
    },
  },
];

export default function GraphCanvas({
  scene,
  selected,
  onFile,
  onFolder,
  onEdge,
  label,
}: {
  scene: GraphScene;
  selected: string | undefined;
  label: string;
  onFile(id: string): void;
  onFolder(folder: string): void;
  onEdge?(sourceId: string, targetId: string): void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const instance = useRef<Core | null>(null);
  const handlers = useRef({onFile, onFolder, onEdge});
  useEffect(() => {
    handlers.current = {onFile, onFolder, onEdge};
  }, [onFile, onFolder, onEdge]);

  useEffect(() => {
    if (!mount.current) return;
    const graph = cytoscape({
      container: mount.current,
      elements: [],
      style: styles,
      layout: {name: 'preset'},
      minZoom: 0.12,
      maxZoom: 2.5,
      boxSelectionEnabled: false,
      hideEdgesOnViewport: true,
    });
    instance.current = graph;
    graph.on('tap', 'node', (event) => {
      const file = event.target.data('fileId') as string | undefined;
      const folder = event.target.data('folder') as string | undefined;
      if (file !== undefined) handlers.current.onFile(file);
      else if (folder !== undefined) handlers.current.onFolder(folder);
    });
    graph.on('tap', 'edge', (event) => {
      const source = event.target.source().data('fileId') as string | undefined;
      const target = event.target.target().data('fileId') as string | undefined;
      if (source && target) handlers.current.onEdge?.(source, target);
    });
    const observer = new ResizeObserver(() => graph.resize());
    observer.observe(mount.current);
    return () => {
      observer.disconnect();
      graph.destroy();
      instance.current = null;
    };
  }, []);

  useEffect(() => {
    const graph = instance.current;
    if (!graph) return;
    const elements: ElementDefinition[] = [
      ...scene.nodes.map(({position, ...data}) => ({data, position})),
      ...scene.edges.map(({inferred, ...data}) => ({
        data: {...data, inferred: Number(inferred)},
      })),
    ];
    graph.batch(() => {
      graph.elements().remove();
      graph.add(elements);
    });
    if (elements.length) graph.fit(undefined, 36);
  }, [scene]);

  useEffect(() => {
    const graph = instance.current;
    graph?.nodes(':selected').unselect();
    if (selected) graph?.getElementById('file:' + selected).select();
  }, [selected, scene]);

  function zoom(factor: number) {
    const graph = instance.current;
    if (graph)
      graph.zoom({
        level: graph.zoom() * factor,
        renderedPosition: {x: graph.width() / 2, y: graph.height() / 2},
      });
  }

  function fit() {
    instance.current?.fit(undefined, 36);
  }

  return (
    <div className="graph-canvas relative min-w-0">
      <div
        className="graph-viewport"
        ref={mount}
        role="img"
        aria-label={label}
        tabIndex={0}
        onKeyDown={(event) => {
          const shift: Record<string, [number, number]> = {
            ArrowLeft: [38, 0],
            ArrowRight: [-38, 0],
            ArrowUp: [0, 38],
            ArrowDown: [0, -38],
          };
          const direction = shift[event.key];
          if (direction)
            instance.current?.panBy({x: direction[0], y: direction[1]});
          else if (event.key === '+' || event.key === '=') zoom(1.2);
          else if (event.key === '-') zoom(1 / 1.2);
          else if (event.key === '0') fit();
          else return;
          event.preventDefault();
        }}
      />
      <div className="graph-controls absolute right-3 bottom-3 flex items-center gap-1 rounded-lg border border-border bg-surface p-1 shadow-lg">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoom(1.2)}
        >
          <Plus />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoom(1 / 1.2)}
        >
          <Minus />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Fit graph"
          title="Fit graph"
          onClick={fit}
        >
          <Maximize />
        </Button>
      </div>
    </div>
  );
}
