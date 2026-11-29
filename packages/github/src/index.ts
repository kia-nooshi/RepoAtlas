export interface GitHubRepositoryReference {
  owner: string;
  name: string;
  ref?: string;
}

export {
  GitHubClient,
  GitHubImportError,
  parseGitHubRepositoryUrl,
  isGitHubRevision,
  isGitHubRef,
  validGitHubRepository,
} from './client.ts';
export {ArchiveError, extractGitHubArchive} from './archive.ts';
export type {ArchiveLimits} from './archive.ts';

export type {GitHubRef, GitHubMetadata, GitHubBranchPage} from './client.ts';
