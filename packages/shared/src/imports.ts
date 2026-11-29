import type {JobState, PublicRepositoryRevision} from '@repoatlas/core';

export type {
  AnalysisFindings,
  AnalysisOverview,
  AnalysisJobRecord,
  ImportedRepository,
  LibraryRepository,
  PublicAnalysisStatus,
  JobState,
  StartAnalysisResult,
  StoredAnalysis,
} from '@repoatlas/core';

export interface RepositorySelection {
  selectionId: string;
  repository: PublicRepositoryRevision;
}

export const REPOSITORIES_PATH = '/api/repositories';
export const RESOLVE_REPOSITORY_PATH = '/api/repositories/resolve';
export const ANALYSES_PATH = '/api/analyses';
export const JOBS_PATH = '/api/jobs';

export function analysisPath(id: string): string {
  return ANALYSES_PATH + '/' + encodeURIComponent(id);
}

export function jobPath(id: string): string {
  return JOBS_PATH + '/' + encodeURIComponent(id);
}

export const PUBLIC_ANALYSIS_PATH = '/api/repositories/github-analysis';
export const CHROME_CONNECTION_PATH = '/api/chrome/connection';
export const CHROME_PAIRING_HEADER = 'x-repoatlas-pairing-key';

export function publicAnalysisPath(url: string, revision?: string) {
  return (
    PUBLIC_ANALYSIS_PATH +
    '?url=' +
    encodeURIComponent(url) +
    (revision ? '&revision=' + encodeURIComponent(revision) : '')
  );
}

export function terminal(state: JobState): boolean {
  return state === 'completed' || state === 'failed' || state === 'cancelled';
}
