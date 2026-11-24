import {mkdir, mkdtemp, readdir, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';

import {openSqliteStorage} from '@repoatlas/database';
import {GitHubClient} from '@repoatlas/github';
import type {
  AnalysisJobRecord,
  RepositorySelection,
  StartAnalysisResult,
} from '@repoatlas/shared';
import type {FastifyInstance} from 'fastify';
import {afterEach, describe, expect, it, vi} from 'vitest';

import {
  archiveResponse,
  fixtureGitHub,
  repositoryArchive,
  revision,
  source,
} from '../../../packages/github/test/fixture.ts';
import {createRuntime} from '../src/runtime.ts';

let app: FastifyInstance | undefined;
let root: string | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (root) await rm(root, {recursive: true, force: true});
  root = undefined;
});

async function prepareDirectory(): Promise<string> {
  await mkdir('.tooling', {recursive: true});
  root = await mkdtemp('.tooling/import-integration-');
  return resolve(join(root, 'repoatlas.sqlite'));
}

async function inspect(
  app: FastifyInstance,
  url = source.url,
): Promise<RepositorySelection> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/repositories/resolve',
    payload: {url},
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RepositorySelection>();
}

async function enqueue(app: FastifyInstance, selectionId: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/analyses',
    payload: {selectionId},
  });
  expect([200, 202], response.body).toContain(response.statusCode);
  return response.json<StartAnalysisResult>();
}

function events(response: string): AnalysisJobRecord[] {
  return [...response.matchAll(/^data: (.+)$/gm)].map(
    (match) => JSON.parse(match[1]!) as AnalysisJobRecord,
  );
}

describe('Public GitHub import API', () => {
  it('queues an exact commit, streams every persisted phase, and opens a stored analysis', async () => {
    const bytes = await repositoryArchive();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const {fetcher, archiveRequests} = fixtureGitHub(bytes, {
      async download(signal) {
        await Promise.race([
          wait,
          new Promise<never>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            });
          }),
        ]);
        return archiveResponse(bytes);
      },
    });
    const runtime = await createRuntime({
      env: {REPOATLAS_DATABASE_PATH: ':memory:'},
      github: new GitHubClient(fetcher),
    });
    app = runtime.app;

    const selection = await inspect(app);
    expect(selection.repository).toEqual(source);
    const started = await enqueue(app, selection.selectionId);
    expect(started).toMatchObject({
      reuse: 'none',
      job: {state: 'queued', snapshotId: null},
    });
    expect(await enqueue(app, selection.selectionId)).toMatchObject({
      reuse: 'active',
      job: {id: started.job.id},
    });
    const stream = app.inject('/api/jobs/' + started.job.id + '/events');
    release();
    const response = await stream;
    expect(response.headers['content-type']).toContain('text/event-stream');
    const history = events(response.body);
    expect(history.map(({state}) => state)).toEqual([
      'queued',
      'fetching',
      'parsing',
      'resolving',
      'analyzing',
      'completed',
    ]);
    const snapshotId = history.at(-1)?.snapshotId;
    expect(snapshotId).toBeTruthy();
    expect(archiveRequests).toEqual([
      `https://codeload.github.com/demo/repo/legacy.tar.gz/${revision}`,
    ]);

    const resumed = await app.inject({
      url: '/api/jobs/' + started.job.id + '/events',
      headers: {
        'last-event-id': [...response.body.matchAll(/^id: (\d+)$/gm)][3]![1]!,
      },
    });
    expect(events(resumed.body).map(({state}) => state)).toEqual([
      'analyzing',
      'completed',
    ]);

    const analysis = '/api/analyses/' + snapshotId;
    expect((await app.inject(analysis)).json()).toMatchObject({
      revision,
      metrics: {fileCount: 2, cycleCount: 1, unresolvedCount: 1},
    });
    expect((await app.inject(analysis + '/graph')).json()).toMatchObject({
      schemaVersion: 1,
      files: [{id: 'src/helper.ts'}, {id: 'src/index.ts'}],
    });
    expect((await app.inject(analysis + '/findings')).json()).toMatchObject({
      cycles: [['src/helper.ts', 'src/index.ts']],
      unresolvedCount: 1,
      diagnostics: [{code: 'unresolved-reference'}],
    });
    const repositories = await app.inject('/api/repositories');
    expect(repositories.json()).toEqual([
      expect.objectContaining({id: 'github:31415', defaultBranch: 'main'}),
    ]);
    expect(
      (await app.inject('/api/repositories/github%3A31415/analyses')).json(),
    ).toHaveLength(1);
    expect(await enqueue(app, selection.selectionId)).toMatchObject({
      reuse: 'snapshot',
      job: {snapshotId},
    });
    expect(archiveRequests).toHaveLength(1);
    expect((await app.inject('/api/analyses')).json()).toHaveLength(1);
  }, 15_000);

  it('returns structured validation, missing-repository, selection, rate-limit, and host errors', async () => {
    const fixture = fixtureGitHub(await repositoryArchive());
    const fetcher: typeof fetch = async (input, init) =>
      String(input).includes('/limited')
        ? new Response(null, {status: 429, headers: {'retry-after': '10'}})
        : fixture.fetcher(input, init);
    app = (
      await createRuntime({
        env: {REPOATLAS_DATABASE_PATH: ':memory:'},
        github: new GitHubClient(fetcher),
      })
    ).app;
    for (const [url, statusCode, code] of [
      ['https://example.com/demo/repo', 400, 'INVALID_GITHUB_URL'],
      ['https://github.com/demo/absent', 404, 'GITHUB_NOT_FOUND'],
      ['https://github.com/demo/limited', 429, 'GITHUB_RATE_LIMIT'],
    ] as const) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/repositories/resolve',
        payload: {url},
      });
      expect(response.statusCode).toBe(statusCode);
      expect(response.json()).toMatchObject({
        error: {code, requestId: expect.any(String)},
      });
      if (statusCode === 429)
        expect(response.headers['retry-after']).toBe('10');
    }
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/analyses',
      payload: {selectionId: '0'.repeat(36)},
    });
    expect(invalid.statusCode).toBe(409);
    expect(
      (await app.inject({url: '/api/jobs', headers: {host: 'rebound.test'}}))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/repositories/resolve',
          headers: {origin: 'https://other.test'},
          payload: {url: source.url},
        })
      ).statusCode,
    ).toBe(403);
  });

  it('reclaims a persisted interrupted job and removes old and current temporary checkouts', async () => {
    const database = await prepareDirectory();
    const storage = openSqliteStorage(database);
    const first = await storage.jobs.enqueue(source, '1', Date.now() - 20_000);
    const claim = (await storage.jobs.claim(Date.now() - 20_000, 100))!;
    storage.close();
    const provisioned = database + '.imports';
    await mkdir(join(provisioned, first.job.id + '.' + claim.token), {
      recursive: true,
    });
    const mock = fixtureGitHub(await repositoryArchive());
    app = (
      await createRuntime({
        env: {REPOATLAS_DATABASE_PATH: database},
        github: new GitHubClient(mock.fetcher),
      })
    ).app;

    const stream = await app.inject('/api/jobs/' + first.job.id + '/events');
    const timeline = events(stream.body);
    expect(timeline.map(({state}) => state)).toEqual([
      'queued',
      'fetching',
      'queued',
      'fetching',
      'parsing',
      'resolving',
      'analyzing',
      'completed',
    ]);
    expect(timeline.at(-1)?.attempts).toBe(2);
    expect(await readdir(provisioned)).toEqual([]);
    await app.close();
    app = undefined;
    const reopened = openSqliteStorage(database);
    try {
      expect(await reopened.catalog.listAnalyses()).toHaveLength(1);
    } finally {
      reopened.close();
    }
  }, 15_000);

  it('persists a failed parsing job and removes its temporary files', async () => {
    const database = await prepareDirectory();
    const mock = fixtureGitHub(await repositoryArchive());
    app = (
      await createRuntime({
        env: {REPOATLAS_DATABASE_PATH: database},
        github: new GitHubClient(mock.fetcher),
        async analyze(_directory, {onPhase}) {
          await onPhase('parsing');
          throw new Error(
            'Private parser internals should not reach the client',
          );
        },
      })
    ).app;
    const {job} = await enqueue(app, (await inspect(app)).selectionId);
    const stream = await app.inject('/api/jobs/' + job.id + '/events');
    expect(events(stream.body).map(({state}) => state)).toEqual([
      'queued',
      'fetching',
      'parsing',
      'failed',
    ]);
    expect(events(stream.body).at(-1)).toMatchObject({
      state: 'failed',
      error: {code: 'ANALYSIS_FAILED'},
      snapshotId: null,
    });
    expect(stream.body).not.toContain('Private parser internals');
    expect(await readdir(database + '.imports')).toEqual([]);
  });

  it('cancels an active download and bounds a stuck scan by its wall time', async () => {
    const database = await prepareDirectory();
    const mock = fixtureGitHub(await repositoryArchive(), {
      async download() {
        return new Response(
          new ReadableStream({
            start() {
              /* The fixture never completes. */
            },
          }),
        );
      },
    });
    app = (
      await createRuntime({
        env: {
          REPOATLAS_DATABASE_PATH: database,
          REPOATLAS_SCAN_TIMEOUT_MS: '1500',
          REPOATLAS_WORKER_CONCURRENCY: '1',
        },
        github: new GitHubClient(mock.fetcher),
      })
    ).app;
    const selection = await inspect(app);
    const first = await enqueue(app, selection.selectionId);
    await vi.waitFor(() => expect(mock.archiveRequests).toHaveLength(1));
    const cancel = await app.inject({
      method: 'POST',
      url: '/api/jobs/' + first.job.id + '/cancel',
      payload: {},
    });
    expect(cancel.json()).toMatchObject({state: 'cancelled'});
    await vi.waitFor(async () =>
      expect(await readdir(database + '.imports')).toEqual([]),
    );
    const second = await enqueue(app, selection.selectionId);
    const timedOut = await app.inject('/api/jobs/' + second.job.id + '/events');
    expect(events(timedOut.body).at(-1)).toMatchObject({
      state: 'failed',
      error: {code: 'SCAN_TIMEOUT'},
    });
    expect(await readdir(database + '.imports')).toEqual([]);
  }, 10_000);
});
