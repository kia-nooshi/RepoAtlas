import type {DependencyEdge, DependencyGraph, FileNode} from './index.ts';

export type AnalysisLanguage =
  'typescript' | 'javascript' | 'python' | 'c' | 'apex' | 'salesforce';
export type ResolutionStatus =
  'resolved' | 'inferred' | 'external' | 'unresolved';

export interface SourceLocation {
  line: number;
  column: number;
}

export interface AnalysisFileNode extends FileNode {
  language: AnalysisLanguage;
  metadataType?: string;
  component?: string;
}

export interface GraphEntity {
  id: string;
  kind: 'module' | 'symbol' | 'metadata';
  name: string;
  fileId?: string;
  language?: AnalysisLanguage;
  type?: string;
  location?: SourceLocation;
  attributes?: Readonly<Record<string, string>>;
}

export interface AnalysisDiagnostic {
  code: string;
  message: string;
  severity: 'warning' | 'error';
  fileId?: string;
  location?: SourceLocation;
}

export interface AnalysisEdge extends DependencyEdge {
  category: 'dependency' | 'ownership';
  kind: string;
  status: ResolutionStatus;
  location?: SourceLocation;
  reference?: string;
  sourceEntityId?: string;
  targetEntityId?: string;
}

export interface AnalysisGraph extends DependencyGraph {
  schemaVersion: 1;
  files: readonly AnalysisFileNode[];
  entities: readonly GraphEntity[];
  edges: readonly AnalysisEdge[];
  diagnostics: readonly AnalysisDiagnostic[];
}

export function compareGraphKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function entityId(
  fileId: string,
  kind: GraphEntity['kind'],
  type: string,
  name: string,
): string {
  return JSON.stringify([fileId, kind, type, name]);
}
