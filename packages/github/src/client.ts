import type {PublicRepositoryRevision} from '@repoatlas/core';

import type {GitHubRepositoryReference} from './index.ts';

const apiOrigin = 'https://api.github.com';
const archiveOrigin = 'https://codeload.github.com';
const version = '2026-03-10';
const ownerPattern = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const namePattern = /^[a-z0-9_.-]{1,100}$/i;
const shaPattern = /^[a-f0-9]{40}$/i;
const metadataLimit = 512 * 1024;

export interface GitHubRef {
  kind: 'branch' | 'commit';
  value: string;
}

export interface GitHubMetadata extends Omit<
  PublicRepositoryRevision,
  'revision' | 'branch'
> {
  description: string | null;
  language: string | null;
  archived: boolean;
  stars: number | null;
}

export interface GitHubBranchPage {
  branches: {name: string; revision: string}[];
  hasMore: boolean;
}

export function isGitHubRevision(value: unknown): value is string {
  return typeof value === 'string' && shaPattern.test(value);
}

function validBranch(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    !/[~^:?*[\\\s\p{Cc}]/u.test(value) &&
    !value.includes('..') &&
    !value.includes('@{') &&
    value !== '@' &&
    value
      .split('/')
      .every(
        (part) =>
          part &&
          !part.startsWith('.') &&
          !part.endsWith('.') &&
          !part.endsWith('.lock'),
      )
  );
}

export function isGitHubRef(value: unknown): value is GitHubRef {
  const ref = record(value);
  return Boolean(
    ref &&
    Object.keys(ref).length === 2 &&
    (ref.kind === 'branch'
      ? validBranch(ref.value)
      : ref.kind === 'commit' &&
        typeof ref.value === 'string' &&
        /^[a-f0-9]{7,40}$/i.test(ref.value)),
  );
}

export class GitHubImportError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: string,
    message: string,
    statusCode: number,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function validGitHubRepository(owner: string, name: string): boolean {
  return (
    ownerPattern.test(owner) &&
    namePattern.test(name) &&
    name !== '.' &&
    name !== '..'
  );
}

export function parseGitHubRepositoryUrl(
  input: string,
): GitHubRepositoryReference {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/?$/i.exec(
    input.trim(),
  );
  const owner = match?.[1] ?? '';
  const name = (match?.[2] ?? '').replace(/\.git$/i, '');
  if (!validGitHubRepository(owner, name)) {
    throw new GitHubImportError(
      'INVALID_GITHUB_URL',
      'Enter a repository URL like https://github.com/owner/repository.',
      400,
    );
  }
  return {owner, name};
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function metadataError(): GitHubImportError {
  return new GitHubImportError(
    'GITHUB_RESPONSE_INVALID',
    'GitHub returned invalid repository metadata.',
    502,
  );
}

function retryAfter(headers: Headers): number {
  const retry = headers.get('retry-after');
  const reset = headers.get('x-ratelimit-reset');
  const seconds =
    retry && /^\d{1,8}$/.test(retry)
      ? Number(retry)
      : reset && /^\d{1,12}$/.test(reset)
        ? Math.ceil(Number(reset) - Date.now() / 1_000)
        : 60;
  return Math.min(86_400, Math.max(1, seconds));
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {
    // The HTTP status still describes the failed response if the connection has already closed.
  });
}

async function readMetadata(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw metadataError();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let finished = false;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      bytes += value.length;
      if (bytes > metadataLimit) throw metadataError();
      chunks.push(value);
    }
    const data = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw metadataError();
  } finally {
    if (!finished) {
      await reader.cancel().catch(() => {
        // Preserve the structured metadata error when the response is already closed.
      });
    }
    reader.releaseLock();
  }
}

export class GitHubClient {
  private limitedUntil = 0;
  private readonly fetcher: typeof fetch;

  constructor(fetcher: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.fetcher = fetcher;
  }

  async getMetadata(
    input: string,
    signal = AbortSignal.timeout(15_000),
  ): Promise<GitHubMetadata> {
    const {owner, name} = parseGitHubRepositoryUrl(input);
    const response = await this.request(
      `${apiOrigin}/repos/${owner}/${name}`,
      signal,
      'repository',
    );
    const metadata = record(await readMetadata(response));
    const canonical =
      typeof metadata?.full_name === 'string'
        ? metadata.full_name.split('/')
        : [];
    const [canonicalOwner, canonicalName] = canonical;
    const id = metadata?.id;
    const defaultBranch = metadata?.default_branch;
    if (
      metadata?.private === true ||
      (metadata?.visibility && metadata.visibility !== 'public')
    ) {
      throw new GitHubImportError(
        'GITHUB_NOT_FOUND',
        'GitHub could not find a public repository at this URL.',
        404,
      );
    }
    if (
      metadata?.private !== false ||
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      canonical.length !== 2 ||
      !canonicalOwner ||
      !canonicalName ||
      !validGitHubRepository(canonicalOwner, canonicalName) ||
      !validBranch(defaultBranch)
    )
      throw metadataError();

    return {
      externalId: String(id),
      owner: canonicalOwner,
      name: canonicalName,
      url: `https://github.com/${canonicalOwner}/${canonicalName}`,
      defaultBranch,
      description:
        typeof metadata.description === 'string'
          ? metadata.description.slice(0, 512)
          : null,
      language:
        typeof metadata.language === 'string'
          ? metadata.language.slice(0, 64)
          : null,
      archived: metadata.archived === true,
      stars:
        typeof metadata.stargazers_count === 'number' &&
        Number.isSafeInteger(metadata.stargazers_count) &&
        metadata.stargazers_count >= 0
          ? metadata.stargazers_count
          : null,
    };
  }

  async listBranches(
    repository: GitHubMetadata,
    page = 1,
    signal = AbortSignal.timeout(15_000),
  ): Promise<GitHubBranchPage> {
    const {owner, name} = repository;
    if (
      !validGitHubRepository(owner, name) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100
    ) {
      throw new GitHubImportError(
        'INVALID_BRANCH_PAGE',
        'Invalid branch page.',
        400,
      );
    }
    const response = await this.request(
      `${apiOrigin}/repos/${owner}/${name}/branches?per_page=50&page=${page}`,
      signal,
      'repository',
    );
    const entries = await readMetadata(response);
    if (!Array.isArray(entries) || entries.length > 50) throw metadataError();
    return {
      branches: entries.map((value: unknown) => {
        const entry = record(value);
        const revision = record(entry?.commit)?.sha;
        if (!validBranch(entry?.name) || !isGitHubRevision(revision))
          throw metadataError();
        return {name: entry.name, revision: revision.toLowerCase()};
      }),
      hasMore: entries.length === 50 && page < 100,
    };
  }

  async resolve(
    input: string,
    signal = AbortSignal.timeout(15_000),
    ref?: GitHubRef,
  ): Promise<PublicRepositoryRevision> {
    if (ref !== undefined && !isGitHubRef(ref)) {
      throw new GitHubImportError(
        'INVALID_GITHUB_REF',
        'Enter a branch name or a commit SHA of 7 to 40 hexadecimal characters.',
        400,
      );
    }
    const {owner, name, externalId, url, defaultBranch} =
      await this.getMetadata(input, signal);
    const branch = ref?.kind === 'branch' ? ref.value : defaultBranch;
    const resource = ref?.kind === 'commit' ? 'commits' : 'branches';
    const response = await this.request(
      `${apiOrigin}/repos/${owner}/${name}/${resource}/${encodeURIComponent(ref?.value ?? branch)}`,
      signal,
      ref?.kind === 'commit' ? 'commit' : 'branch',
    );
    const metadata = record(await readMetadata(response));
    const revision =
      ref?.kind === 'commit' ? metadata?.sha : record(metadata?.commit)?.sha;
    if (
      !isGitHubRevision(revision) ||
      (ref?.kind === 'commit' &&
        !revision.toLowerCase().startsWith(ref.value.toLowerCase()))
    )
      throw metadataError();
    return {
      externalId,
      owner,
      name,
      url,
      defaultBranch,
      revision: revision.toLowerCase(),
      ...(ref?.kind === 'branch' && {branch}),
      ...(ref?.kind === 'commit' && {branch: 'Detached commit'}),
    };
  }

  async fetchArchive(
    source: PublicRepositoryRevision,
    signal: AbortSignal,
  ): Promise<Response> {
    const {owner, name, revision} = source;
    if (!validGitHubRepository(owner, name) || !shaPattern.test(revision))
      throw metadataError();

    const response = await this.request(
      `${apiOrigin}/repos/${owner}/${name}/tarball/${revision}`,
      signal,
      'archive',
      true,
    );
    if (response.status === 200) return response;

    const location = response.headers.get('location');
    await discard(response);
    let redirect: URL | undefined;
    try {
      redirect = location ? new URL(location) : undefined;
    } catch {
      throw new GitHubImportError(
        'GITHUB_ARCHIVE_REDIRECT',
        'GitHub returned an invalid source archive redirect.',
        502,
      );
    }
    const path = redirect?.pathname.toLowerCase();
    const root = `/${owner}/${name}/`.toLowerCase();
    if (
      !redirect ||
      redirect.origin !== archiveOrigin ||
      redirect.username ||
      redirect.password ||
      redirect.search ||
      redirect.hash ||
      (path !== `${root}legacy.tar.gz/${revision.toLowerCase()}` &&
        path !== `${root}tar.gz/${revision.toLowerCase()}`)
    )
      throw new GitHubImportError(
        'GITHUB_ARCHIVE_REDIRECT',
        'GitHub returned an unexpected source archive destination.',
        502,
      );

    return this.request(redirect.href, signal, 'archive');
  }

  private async request(
    url: string,
    signal: AbortSignal,
    kind: 'repository' | 'branch' | 'commit' | 'archive',
    allowArchiveRedirect = false,
  ): Promise<Response> {
    const seconds = Math.ceil((this.limitedUntil - Date.now()) / 1_000);
    if (seconds > 0) throw this.rateLimit(seconds);

    let response: Response;
    try {
      response = await this.fetcher(url, {
        signal,
        redirect: 'manual',
        credentials: 'omit',
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': version,
          'user-agent': 'RepoAtlas',
          ...(kind === 'archive' && {'accept-encoding': 'identity'}),
        },
      });
    } catch {
      signal.throwIfAborted();
      throw new GitHubImportError(
        'GITHUB_UNAVAILABLE',
        'Could not reach GitHub. Try again later.',
        502,
      );
    }
    if (
      response.status === 200 ||
      (allowArchiveRedirect && response.status === 302)
    )
      return response;

    const {headers, status} = response;
    let limited =
      status === 429 ||
      (status === 403 &&
        (headers.get('x-ratelimit-remaining') === '0' ||
          headers.has('retry-after')));
    if (status === 403 && !limited) {
      const metadata = await readMetadata(response).catch(() => undefined);
      const message = record(metadata)?.message;
      limited = typeof message === 'string' && /rate limit/i.test(message);
      signal.throwIfAborted();
    } else {
      await discard(response);
    }
    if (limited) {
      const delay = retryAfter(headers);
      this.limitedUntil = Date.now() + delay * 1_000;
      throw this.rateLimit(delay);
    }
    if (
      status === 404 ||
      status === 409 ||
      (kind === 'commit' && status === 422)
    ) {
      if (kind === 'repository')
        throw new GitHubImportError(
          'GITHUB_NOT_FOUND',
          'GitHub could not find a public repository at this URL.',
          404,
        );
      if (kind === 'commit')
        throw new GitHubImportError(
          'GITHUB_COMMIT_NOT_FOUND',
          'GitHub could not find this commit in the public repository.',
          404,
        );
      if (kind === 'branch')
        throw new GitHubImportError(
          'GITHUB_BRANCH_NOT_FOUND',
          'GitHub could not find a commit on the default branch.',
          404,
        );
      throw new GitHubImportError(
        'GITHUB_ARCHIVE_NOT_FOUND',
        'GitHub could not find an archive for the selected commit.',
        404,
      );
    }
    throw new GitHubImportError(
      'GITHUB_UNAVAILABLE',
      'GitHub could not serve the repository request. Try again later.',
      502,
    );
  }

  private rateLimit(seconds: number): GitHubImportError {
    return new GitHubImportError(
      'GITHUB_RATE_LIMIT',
      'GitHub has rate-limited public requests. Try again after the retry interval.',
      429,
      seconds,
    );
  }
}
