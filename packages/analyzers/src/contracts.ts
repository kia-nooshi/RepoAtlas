import {entityId} from '@repoatlas/graph';
import type {
  AnalysisDiagnostic,
  AnalysisFileNode,
  AnalysisLanguage,
  GraphEntity,
  ResolutionStatus,
  SourceLocation,
} from '@repoatlas/graph';

export type SourceLanguage = AnalysisLanguage;

export interface SalesforceFileInfo {
  type: string;
  name: string;
  projectRoot: string;
  packageRoot: string;
  namespace?: string;
  bundlePath?: string;
  objectName?: string;
  ownerPath?: string;
}

export interface SourceFile extends AnalysisFileNode {
  content: string;
  salesforce?: SalesforceFileInfo;
}

export interface AnalyzerDiagnostic extends AnalysisDiagnostic {
  fileId: string;
}

export type ReferenceDomain =
  | 'javascript'
  | 'python'
  | 'c'
  | 'apex-type'
  | 'apex-action'
  | 'object'
  | 'field'
  | 'flow'
  | 'label'
  | 'lwc'
  | 'salesforce-module';

export interface AnalyzerReference {
  domain: ReferenceDomain;
  kind: string;
  name: string;
  location: SourceLocation;
  sourceEntityId?: string;
  member?: string;
  inferred?: boolean;
  quoted?: boolean;
}

export interface AnalyzerResult {
  entities: GraphEntity[];
  references: AnalyzerReference[];
  diagnostics: AnalyzerDiagnostic[];
}

export interface LanguageAnalyzer {
  readonly language: SourceLanguage;
  supports(file: SourceFile): boolean;
  analyze(file: SourceFile): AnalyzerResult | Promise<AnalyzerResult>;
}

export interface ReferenceResolution {
  status: ResolutionStatus;
  entity?: GraphEntity;
}

export function emptyResult(): AnalyzerResult {
  return {entities: [], references: [], diagnostics: []};
}

export function declaration(
  file: SourceFile,
  kind: GraphEntity['kind'],
  type: string,
  name: string,
  location?: SourceLocation,
  attributes?: Readonly<Record<string, string>>,
): GraphEntity {
  return {
    id: entityId(file.id, kind, type, name),
    fileId: file.id,
    kind,
    name,
    type,
    language: file.language,
    ...(location && {location}),
    ...(attributes && {attributes}),
  };
}

export function diagnostic(
  file: SourceFile,
  code: string,
  message: string,
  location?: SourceLocation,
  severity: AnalyzerDiagnostic['severity'] = 'warning',
): AnalyzerDiagnostic {
  return {
    fileId: file.id,
    code,
    message,
    severity,
    ...(location && {location}),
  };
}
