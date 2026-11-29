import type {PublicRepositoryRevision} from '@repoatlas/core';

export type {
  AnalysisFindings,
  AnalysisOverview,
  AnalysisJobRecord,
  ImportedRepository,
  LibraryRepository,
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
