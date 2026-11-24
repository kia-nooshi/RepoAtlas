export interface GitHubRepositoryReference {
  owner: string;
  name: string;
  ref?: string;
}

export {
  GitHubClient,
  GitHubImportError,
  parseGitHubRepositoryUrl,
} from './client.ts';
export {ArchiveError, extractGitHubArchive} from './archive.ts';
export type {ArchiveLimits} from './archive.ts';
