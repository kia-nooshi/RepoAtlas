import type {AnalysisSnapshot, RepositoryRecord} from '@repoatlas/core';

export interface AnalysisJob {
  repository: RepositoryRecord;
  revision: string | null;
}

export interface AnalysisJobHandler {
  run(job: AnalysisJob): Promise<AnalysisSnapshot>;
}

export {createAnalysisWorker} from './processor.ts';
export type {AnalysisWorker, WorkerOptions} from './processor.ts';
export type {RunAnalysis} from './thread.ts';
