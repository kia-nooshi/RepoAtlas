export interface FileNode {
  id: string;
  path: string;
}

export interface DependencyEdge {
  sourceId: string;
  targetId: string;
}

export interface DependencyGraph {
  files: readonly FileNode[];
  edges: readonly DependencyEdge[];
}

export * from './analysis.ts';
export {DependencyQueries} from './queries.ts';
export {serializeGraph} from './serialize.ts';
