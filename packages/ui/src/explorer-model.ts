import {DependencyQueries} from '@repoatlas/graph';
import type {
  AnalysisEdge,
  AnalysisFileNode,
  AnalysisGraph,
  GraphEntity,
} from '@repoatlas/graph';

import {languages} from './languages.ts';

export type EdgeFilter = {
  status: 'all' | 'resolved' | 'inferred';
  kind: string;
};
export const localDependencies: EdgeFilter = {status: 'all', kind: ''};
const maxCanvasEdges = 420;

function directory(path: string) {
  return path.split('/').slice(0, -1).slice(0, 2).join('/') || '/';
}

function append<T>(map: Map<string, T[]>, key: string, value: T) {
  const items = map.get(key);
  if (items) items.push(value);
  else map.set(key, [value]);
}

export function createExplorerModel(graph: AnalysisGraph) {
  const files = new Map(graph.files.map((file) => [file.id, file]));
  const outgoing = new Map<string, AnalysisEdge[]>();
  const incoming = new Map<string, AnalysisEdge[]>();
  const modules = new Map<string, string[]>();
  const declarations = new Map<string, GraphEntity[]>();
  const ownership = graph.edges.filter((edge) => edge.category === 'ownership');
  const entities = new Map(graph.entities.map((entity) => [entity.id, entity]));
  const directories = new Map<string, AnalysisFileNode[]>();
  const kinds = new Set<string>();
  const dependencyEdges: AnalysisEdge[] = [];
  const unresolved: AnalysisEdge[] = [];

  for (const edge of graph.edges) {
    if (edge.category !== 'dependency' || !files.has(edge.sourceId)) continue;
    append(outgoing, edge.sourceId, edge);
    if (edge.status === 'unresolved') unresolved.push(edge);
    if (
      (edge.status === 'resolved' || edge.status === 'inferred') &&
      files.has(edge.targetId)
    ) {
      append(incoming, edge.targetId, edge);
      dependencyEdges.push(edge);
      kinds.add(edge.kind);
    }
  }

  for (const entry of graph.entities) {
    if (!entry.fileId) continue;
    if (entry.kind === 'module') append(modules, entry.fileId, entry.name);
    else append(declarations, entry.fileId, entry);
  }
  for (const file of graph.files)
    append(directories, directory(file.path), file);
  const groups = [...directories.entries()]
    .map(([name, members]) => ({name, members}))
    .sort(
      (a, b) =>
        b.members.length - a.members.length || a.name.localeCompare(b.name),
    );
  const searchKeys = graph.files.map((file) => ({
    file,
    text: [file.path, ...(modules.get(file.id) ?? [])].join('\n').toLowerCase(),
  }));

  return {
    files,
    outgoing,
    incoming,
    groups,
    dependencyEdges,
    unresolved,
    declarations,
    ownership,
    entities,
    queries: new DependencyQueries(graph),
    kinds: [...kinds].sort(),
    search(query: string) {
      const key = query.trim().toLowerCase();
      return key
        ? searchKeys
            .filter(({text}) => text.includes(key))
            .map(({file}) => file)
        : graph.files;
    },
  };
}

export type ExplorerModel = ReturnType<typeof createExplorerModel>;

export interface SceneNode {
  id: string;
  label: string;
  color: string;
  fileId?: string;
  folder?: string;
  parent?: string;
  marker?: 'source' | 'direct' | 'transitive';
  position: {x: number; y: number};
}
interface SceneEdge {
  id: string;
  source: string;
  target: string;
  count: number;
  inferred: boolean;
}

export interface GraphScene {
  nodes: SceneNode[];
  edges: SceneEdge[];
  hiddenFiles: number;
  omittedEdges: number;
  canLoadMore: boolean;
}

export interface SceneOptions {
  selected?: string;
  cycle?: readonly string[];
  impact?: boolean;
  depth: number;
  grouping: boolean;
  expanded: ReadonlySet<string>;
  limit: number;
  filter: EdgeFilter;
}

export function matchesEdge(edge: AnalysisEdge, {status, kind}: EdgeFilter) {
  return (
    (status === 'all' || edge.status === status) &&
    (!kind || edge.kind === kind)
  );
}

function bfs(
  model: ExplorerModel,
  root: string,
  depth: number,
  filter: EdgeFilter,
  impact: boolean,
) {
  const layers = new Map([[root, 0]]);
  const frontier = [root];
  for (let index = 0; index < frontier.length; index++) {
    const id = frontier[index]!;
    const level = layers.get(id)!;
    if (level >= depth) continue;
    const dependencies = !impact ? (model.outgoing.get(id) ?? []) : [];
    const dependents = model.incoming.get(id) ?? [];
    for (const edge of [...dependencies, ...dependents]) {
      const adjacent = edge.sourceId === id ? edge.targetId : edge.sourceId;
      if (
        (edge.status === 'resolved' || edge.status === 'inferred') &&
        matchesEdge(edge, filter) &&
        model.files.has(adjacent) &&
        !layers.has(adjacent)
      ) {
        layers.set(adjacent, level + 1);
        frontier.push(adjacent);
      }
    }
  }
  return layers;
}

export function buildScene(
  model: ExplorerModel,
  {
    selected,
    cycle,
    impact = false,
    grouping,
    expanded,
    limit,
    depth,
    filter,
  }: SceneOptions,
): GraphScene {
  const nodes: SceneNode[] = [];
  const endpoints = new Map<string, string>();
  let hiddenFiles: number;
  let canLoadMore: boolean;
  const focused = Boolean(
    (selected && model.files.has(selected)) || cycle?.length,
  );
  const folderId = (folder: string) => 'dir:' + folder;

  function addFile(
    file: AnalysisFileNode,
    position: SceneNode['position'],
    extras?: Pick<SceneNode, 'marker' | 'parent'>,
  ) {
    const id = 'file:' + file.id;
    nodes.push({
      id,
      label: file.path.split('/').at(-1) ?? file.path,
      color: languages[file.language].color,
      fileId: file.id,
      position,
      ...extras,
    });
    endpoints.set(file.id, id);
  }

  if (focused) {
    const layers = cycle?.length
      ? new Map(cycle.filter((id) => model.files.has(id)).map((id) => [id, 0]))
      : bfs(model, selected!, depth, filter, impact);
    const columns = new Map<number, number>();
    const shown = [...layers.entries()].slice(0, limit);
    hiddenFiles = layers.size - shown.length;
    canLoadMore = hiddenFiles > 0;
    for (const [index, [id, level]] of shown.entries()) {
      const file = model.files.get(id)!;
      const row = columns.get(level) ?? 0;
      columns.set(level, row + 1);
      const position = impact
        ? {x: level * 228, y: row * 67}
        : {x: (index % 5) * 178, y: Math.floor(index / 5) * 88};
      addFile(
        file,
        position,
        impact
          ? {
              marker:
                level === 0 ? 'source' : level === 1 ? 'direct' : 'transitive',
            }
          : undefined,
      );
    }
  } else if (grouping) {
    const ordered = [
      ...model.groups.filter(({name}) => expanded.has(name)),
      ...model.groups.filter(({name}) => !expanded.has(name)),
    ];
    const visible = ordered.slice(
      0,
      Math.min(40, Math.max(1, Math.floor(limit / 3))),
    );
    let remaining = limit - visible.length;
    hiddenFiles = model.files.size;
    canLoadMore = visible.length < ordered.length;
    const expandedCount = visible.filter(({name}) => expanded.has(name)).length;
    const fileShare = Math.min(
      12 + Math.max(0, Math.floor((limit - 72) / 3)),
      Math.floor(remaining / Math.max(1, expandedCount)),
    );
    let rowTop = 0;
    let rowHeight = 108;
    for (const [index, {name, members}] of visible.entries()) {
      if (index > 0 && index % 4 === 0) {
        rowTop += rowHeight;
        rowHeight = 108;
      }
      const id = folderId(name);
      const position = {x: (index % 4) * 300, y: rowTop};
      const shown = expanded.has(name)
        ? members.slice(0, Math.min(fileShare, remaining))
        : [];
      rowHeight = Math.max(rowHeight, Math.ceil(shown.length / 2) * 42 + 86);
      const hidden = members.length - shown.length;
      if (expanded.has(name) && hidden > 0) canLoadMore = true;
      nodes.push({
        id,
        folder: name,
        color: '#9d93ed',
        position,
        label:
          name +
          (shown.length
            ? hidden > 0
              ? ' · +' + hidden
              : ''
            : ' · ' + members.length),
      });
      for (const file of members) endpoints.set(file.id, id);
      for (const [child, file] of shown.entries()) {
        addFile(
          file,
          {
            x: position.x + (child % 2) * 132,
            y: position.y + Math.floor(child / 2) * 42,
          },
          {parent: id},
        );
      }
      remaining -= shown.length;
      hiddenFiles -= shown.length;
    }
  } else {
    const files = [...model.files.values()].slice(0, limit);
    hiddenFiles = model.files.size - files.length;
    canLoadMore = hiddenFiles > 0;
    for (const [index, file] of files.entries())
      addFile(file, {x: (index % 5) * 178, y: Math.floor(index / 5) * 67});
  }

  const edgeMap = new Map<string, SceneEdge>();
  let omittedEdges = 0;
  for (const edge of model.dependencyEdges) {
    if (!matchesEdge(edge, filter)) continue;
    const source = endpoints.get(impact ? edge.targetId : edge.sourceId);
    const target = endpoints.get(impact ? edge.sourceId : edge.targetId);
    if (!source || !target || (source === target && source.startsWith('dir:')))
      continue;
    const key = JSON.stringify([source, target]);
    const existing = edgeMap.get(key);
    if (existing) {
      existing.count++;
      existing.inferred &&= edge.status === 'inferred';
    } else if (edgeMap.size < maxCanvasEdges) {
      edgeMap.set(key, {
        id: 'edge:' + key,
        source,
        target,
        count: 1,
        inferred: edge.status === 'inferred',
      });
    } else {
      omittedEdges++;
    }
  }
  return {
    nodes,
    edges: [...edgeMap.values()],
    hiddenFiles,
    omittedEdges,
    canLoadMore,
  };
}
