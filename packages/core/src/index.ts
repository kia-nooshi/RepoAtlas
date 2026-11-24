export type RepositorySourceKind = 'local' | 'github';

export interface RepositoryRecord {
  id: string;
  name: string;
  sourceKind: RepositorySourceKind;
  sourceLocation: string;
  createdAt: string;
}

export interface AnalysisSnapshot {
  id: string;
  repositoryId: string;
  revision: string | null;
  createdAt: string;
}

export interface AnalysisStore {
  createRepository(repository: RepositoryRecord): Promise<void>;
  findRepository(id: string): Promise<RepositoryRecord | undefined>;
  createSnapshot(snapshot: AnalysisSnapshot): Promise<void>;
  listSnapshots(repositoryId: string): Promise<AnalysisSnapshot[]>;
}

export {analyzeRepository} from './analysis.ts';
export type {AnalysisOptions} from './analysis.ts';
export {RepositoryAccessError} from './discovery.ts';
export type {DiscoveryLimits} from './discovery.ts';
export * from './jobs.ts';
