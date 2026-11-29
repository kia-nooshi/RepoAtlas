import {
  isGitHubRef,
  isGitHubRevision,
  validGitHubRepository,
} from '@repoatlas/github/client';
import type {GitHubRef} from '@repoatlas/github/client';

const github = 'https://github.com';
const reserved = new Set([
  'about',
  'account',
  'apps',
  'collections',
  'copilot',
  'dashboard',
  'events',
  'explore',
  'features',
  'issues',
  'login',
  'marketplace',
  'new',
  'notifications',
  'orgs',
  'pricing',
  'pulls',
  'search',
  'settings',
  'site',
  'sponsors',
  'topics',
  'trending',
  'users',
]);
export interface GitHubPage {
  owner: string;
  name: string;
  url: string;
  kind: 'repository' | 'tree' | 'blob' | 'commit' | 'commits' | 'branches';
  tail: string[];
}

export function parseGitHubPage(
  input: string | undefined,
): GitHubPage | undefined {
  if (!input || input.length > 4096) return;
  try {
    const parsed = new URL(input);
    if (parsed.origin !== github || parsed.username || parsed.password) return;
    const [owner, name, route, ...tail] = parsed.pathname
      .replace(/\/$/, '')
      .slice(1)
      .split('/')
      .map((part) => decodeURIComponent(part));
    if (
      !owner ||
      !name ||
      reserved.has(owner.toLowerCase()) ||
      !validGitHubRepository(owner, name) ||
      tail.some(
        (part) =>
          !part || part === '.' || part === '..' || /[\\\p{Cc}]/u.test(part),
      )
    )
      return;

    const context = {owner, name, url: github + '/' + owner + '/' + name, tail};
    if (route === undefined) return {...context, kind: 'repository'};
    if (route === 'branches' && !tail.length) return {...context, kind: route};
    if (
      (route === 'tree' || route === 'commits') &&
      (route === 'commits' || tail.length > 0)
    ) {
      return {...context, kind: route};
    }
    if (route === 'blob' && tail.length > 1) return {...context, kind: route};
    if (
      route === 'commit' &&
      tail.length === 1 &&
      isGitHubRef({kind: 'commit', value: tail[0]})
    ) {
      return {...context, kind: route};
    }
  } catch {
    return undefined;
  }
}

export function pageRevision(
  page: GitHubPage,
  defaultBranch: string,
  branches: readonly string[] = [],
) {
  const {kind, tail} = page;
  const first = tail[0];
  if (!first)
    return {ref: {kind: 'branch', value: defaultBranch} satisfies GitHubRef};

  let ref: GitHubRef;
  let consumed = 1;
  if (kind === 'commit' || isGitHubRevision(first)) {
    ref = {kind: 'commit', value: first};
  } else {
    const best = [defaultBranch, ...branches]
      .filter(
        (name) =>
          tail.join('/') === name || tail.join('/').startsWith(name + '/'),
      )
      .filter((name) => kind !== 'blob' || name !== tail.join('/'))
      .sort((a, b) => b.length - a.length)[0];
    if (best) {
      consumed = first === best ? 1 : best.split('/').length;
    }
    ref = {kind: 'branch', value: best ?? first};
  }
  const candidatePath =
    (kind === 'blob' || kind === 'tree') && tail.slice(consumed).join('/');
  return {
    ref: isGitHubRef(ref)
      ? ref
      : ({kind: 'branch', value: defaultBranch} satisfies GitHubRef),
    ...(candidatePath && {path: candidatePath}),
  };
}
