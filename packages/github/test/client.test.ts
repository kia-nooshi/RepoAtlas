import {describe, expect, it, vi} from 'vitest';

import {GitHubClient, parseGitHubRepositoryUrl} from '../src/index.ts';
import {fixtureGitHub, revision, source} from './fixture.ts';

describe('Public GitHub client', () => {
  it('accepts repository URLs and canonicalizes a Git clone suffix', () => {
    expect(
      parseGitHubRepositoryUrl(' https://github.com/expressjs/express.git/ '),
    ).toEqual({owner: 'expressjs', name: 'express'});
  });

  it.each([
    'http://github.com/demo/repo',
    'https://github.com.evil.test/demo/repo',
    'https://github.com@evil.test/demo/repo',
    'https://evil.test@github.com/demo/repo',
    'https://github.com:443/demo/repo',
    'https://github.com/demo/repo/tree/main',
    'https://github.com/demo/repo?ref=main',
    'https://github.com/demo/repo#readme',
    'https://github.com/demo/../repo',
    'https://github.com/demo/%2e%2e',
    'https://github.com/demo/repo\\branch',
    'https://github.com/demo/.git',
  ])('rejects %s before fetching', async (url) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(new GitHubClient(fetcher).resolve(url)).rejects.toMatchObject({
      code: 'INVALID_GITHUB_URL',
      statusCode: 400,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('resolves a branch, pins the exact SHA, and sends no credentials', async () => {
    const mock = fixtureGitHub(new Uint8Array([1]));
    const fetcher = vi.fn(mock.fetcher);
    const github = new GitHubClient(fetcher);
    await expect(
      github.resolve('https://github.com/Demo/repo'),
    ).resolves.toEqual(source);
    const response = await github.fetchArchive(
      source,
      new AbortController().signal,
    );
    expect(response.status).toBe(200);
    expect(mock.archiveRequests).toEqual([
      `https://codeload.github.com/demo/repo/legacy.tar.gz/${revision}`,
    ]);
    for (const [, options] of fetcher.mock.calls) {
      expect(options?.redirect).toBe('manual');
      expect(new Headers(options?.headers).has('authorization')).toBe(false);
    }
  });

  it('distinguishes a missing repository from a rate limit and honors backoff', async () => {
    const notFound = new GitHubClient(
      async () => new Response(null, {status: 404}),
    );
    await expect(notFound.resolve(source.url)).rejects.toMatchObject({
      code: 'GITHUB_NOT_FOUND',
      statusCode: 404,
    });

    const limited = vi.fn(
      async () =>
        new Response(null, {
          status: 403,
          headers: {
            'x-ratelimit-remaining': '0',
            'retry-after': '90',
          },
        }),
    );
    const client = new GitHubClient(limited);
    await expect(client.resolve(source.url)).rejects.toMatchObject({
      code: 'GITHUB_RATE_LIMIT',
      statusCode: 429,
      retryAfterSeconds: 90,
    });
    await expect(client.resolve(source.url)).rejects.toMatchObject({
      code: 'GITHUB_RATE_LIMIT',
    });
    expect(limited).toHaveBeenCalledTimes(1);
  });

  it('rejects private metadata responses before querying branches', async () => {
    const fetcher = vi.fn(async () => Response.json({private: true}));
    await expect(
      new GitHubClient(fetcher).resolve(source.url),
    ).rejects.toMatchObject({code: 'GITHUB_NOT_FOUND'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('recognizes a secondary rate limit without a retry header', async () => {
    const github = new GitHubClient(async () =>
      Response.json(
        {message: 'You have exceeded a secondary rate limit.'},
        {status: 403},
      ),
    );
    await expect(github.resolve(source.url)).rejects.toMatchObject({
      code: 'GITHUB_RATE_LIMIT',
      retryAfterSeconds: 60,
    });
  });

  it.each([
    `https://example.test/demo/repo/legacy.tar.gz/${revision}`,
    'https://codeload.github.com/demo/repo/legacy.tar.gz/main',
    `https://codeload.github.com/demo/other/legacy.tar.gz/${revision}`,
    `https://codeload.github.com/demo/repo/legacy.tar.gz/${revision}?token=unsolicited`,
  ])('rejects an unexpected archive redirect %s', async (location) => {
    const fetcher = vi.fn(
      async () => new Response(null, {status: 302, headers: {location}}),
    );
    await expect(
      new GitHubClient(fetcher).fetchArchive(
        source,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({code: 'GITHUB_ARCHIVE_REDIRECT'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
