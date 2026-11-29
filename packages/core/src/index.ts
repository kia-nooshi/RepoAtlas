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

export {
  analyzeDiscoveredRepository,
  analyzeRepository,
  createAnalysisCache,
} from './analysis.ts';
export type {AnalysisOptions} from './analysis.ts';
export {
  discoverRepository,
  discoverRepositoryWithReader,
  mayAffectAnalysis,
  RepositoryAccessError,
  RepositoryReadError,
} from './discovery.ts';
export type {
  DiscoveredRepository,
  DiscoveryLimits,
  RepositoryReader,
} from './discovery.ts';
export * from './jobs.ts';
