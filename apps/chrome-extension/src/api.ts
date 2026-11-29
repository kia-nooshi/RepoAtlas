import {GitHubClient, GitHubImportError} from '@repoatlas/github/client';
import type {GitHubMetadata} from '@repoatlas/github/client';
import {CHROME_PAIRING_HEADER} from '@repoatlas/shared';
import type {ApiErrorResponse} from '@repoatlas/shared';

import type {Settings} from './settings.ts';

export const github = new GitHubClient();
export const metadataKey = 'repoatlas-public-metadata';

export async function publicMetadata(
  url: string,
  signal: AbortSignal,
): Promise<GitHubMetadata> {
  const stored = await chrome.storage.session.get(metadataKey);
  const cached = stored[metadataKey] as
    {url: string; data: GitHubMetadata; expires: number} | undefined;
  signal.throwIfAborted();
  if (cached?.url === url && cached.expires > Date.now()) return cached.data;
  const data = await github.getMetadata(
    url,
    AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  );
  signal.throwIfAborted();
  await chrome.storage.session.set({
    [metadataKey]: {url, data, expires: Date.now() + 60_000},
  });
  return data;
}

export function describeError(error: unknown) {
  if (error instanceof GitHubImportError && error.retryAfterSeconds) {
    return error.message + ` Retry after ${error.retryAfterSeconds} seconds.`;
  }
  return error instanceof Error
    ? error.message
    : 'RepoAtlas could not complete the request.';
}

export async function apiRequest<T>(
  settings: Settings,
  path: string,
  signal?: AbortSignal,
  body?: object,
): Promise<T> {
  const url = new URL(path, settings.backend);
  if (
    !settings.key ||
    url.origin !== settings.backend ||
    !url.pathname.startsWith('/api/')
  ) {
    throw new Error('Connect the RepoAtlas local API in settings.');
  }
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(18_000);
    response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        [CHROME_PAIRING_HEADER]: settings.key,
        ...(body && {'content-type': 'application/json'}),
      },
      ...(body && {body: JSON.stringify(body)}),
    });
  } catch {
    signal?.throwIfAborted();
    throw new Error(
      'Could not connect to RepoAtlas. Check the local API address and Chrome loopback access.',
    );
  }
  if (!response.ok) {
    const result = (await response.json().catch(() => undefined)) as
      ApiErrorResponse | undefined;
    const retry = result?.error?.retryAfterSeconds;
    throw new Error(
      (result?.error?.message ??
        `RepoAtlas returned HTTP ${response.status}.`) +
        (retry ? ` Retry after ${retry} seconds.` : ''),
    );
  }
  return response.json() as Promise<T>;
}
