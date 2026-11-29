import type {AnalysisDiagnostic, AnalysisGraph} from '@repoatlas/graph';

import type {AnalysisSnapshot, RepositoryRecord} from './index.ts';

export const ANALYZER_VERSION = '1';

export interface PublicRepositoryRevision {
  externalId: string;
  owner: string;
  name: string;
  url: string;
  defaultBranch: string;
  branch?: string;
  revision: string;
}

export interface ImportedRepository extends RepositoryRecord {
  defaultBranch: string | null;
}

export type AnalysisPhase = 'parsing' | 'resolving' | 'analyzing';
export type ActiveJobState = 'fetching' | AnalysisPhase;
export type JobState =
  'queued' | ActiveJobState | 'completed' | 'failed' | 'cancelled';

export const activeJobStates: readonly ActiveJobState[] = [
  'fetching',
  'parsing',
  'resolving',
  'analyzing',
];

export function isTerminalJobState(state: JobState): boolean {
  return state === 'completed' || state === 'failed' || state === 'cancelled';
}

export interface AnalysisJobError {
  code: string;
  message: string;
  retryAfterSeconds?: number;
  diagnostics?: readonly AnalysisDiagnostic[];
}

export interface AnalysisJobRecord {
  id: string;
  repositoryId: string;
  source: PublicRepositoryRevision;
  analyzerVersion: string;
  state: JobState;
  attempts: number;
  snapshotId: string | null;
  error: AnalysisJobError | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobClaim {
  job: AnalysisJobRecord;
  token: string;
}

export interface AnalysisJobEvent {
  sequence: number;
  job: AnalysisJobRecord;
}

export interface StartAnalysisResult {
  job: AnalysisJobRecord;
  reuse: 'none' | 'active' | 'snapshot';
}

export interface AnalysisMetrics {
  fileCount: number;
  entityCount: number;
  edgeCount: number;
  diagnosticCount: number;
  unresolvedCount: number;
  cycleCount: number;
}

export interface StoredAnalysis extends AnalysisSnapshot {
  revision: string;
  branch: string;
  analyzerVersion: string;
  metrics: AnalysisMetrics;
}

export interface AnalysisOverview extends StoredAnalysis {
  durationMs: number | null;
  dependencyCount: number;
  languages: {
    language: AnalysisGraph['files'][number]['language'];
    fileCount: number;
  }[];
  cyclePreview: string[][];
}

export interface LibraryRepository extends ImportedRepository {
  latestAnalysis: StoredAnalysis | null;
  latestJob: Pick<AnalysisJobRecord, 'id' | 'state' | 'updatedAt'> | null;
}

export interface AnalysisFindings {
  cycles: string[][];
  diagnostics: readonly AnalysisDiagnostic[];
  unresolvedCount: number;
}

export interface CompletedAnalysis {
  graph: AnalysisGraph;
  cycles: string[][];
}

export interface AnalysisJobQueue {
  enqueue(
    source: PublicRepositoryRevision,
    analyzerVersion: string,
    now: number,
  ): Promise<StartAnalysisResult>;
  claim(now: number, leaseMs: number): Promise<JobClaim | undefined>;
  advance(claim: JobClaim, state: AnalysisPhase, now: number): Promise<boolean>;
  renew(claim: JobClaim, now: number, leaseMs: number): Promise<boolean>;
  hasActiveClaim(id: string, token: string, now: number): Promise<boolean>;
  recoverExpired(now: number): Promise<number>;
  interrupt(claim: JobClaim, now: number): Promise<void>;
  cancel(id: string, now: number): Promise<AnalysisJobRecord | undefined>;
  fail(claim: JobClaim, error: AnalysisJobError, now: number): Promise<void>;
  complete(
    claim: JobClaim,
    result: CompletedAnalysis,
    now: number,
  ): Promise<void>;
  getJob(id: string): Promise<AnalysisJobRecord | undefined>;
  listJobs(): Promise<AnalysisJobRecord[]>;
  getEvents(id: string, after: number): Promise<AnalysisJobEvent[]>;
}

export interface PublicAnalysisStatus {
  analysis: StoredAnalysis | null;
  job: AnalysisJobRecord | null;
}

export interface AnalysisCatalog {
  getPublicAnalysis(
    url: string,
    version: string,
    revision?: string,
  ): Promise<PublicAnalysisStatus>;
  listRepositories(): Promise<LibraryRepository[]>;
  getRepository(id: string): Promise<ImportedRepository | undefined>;
  listAnalyses(repositoryId?: string): Promise<StoredAnalysis[]>;
  getAnalysis(id: string): Promise<AnalysisOverview | undefined>;
  getGraph(id: string): Promise<AnalysisGraph | undefined>;
  getFindings(id: string): Promise<AnalysisFindings | undefined>;
}
