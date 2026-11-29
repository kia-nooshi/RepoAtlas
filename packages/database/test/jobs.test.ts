import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';

import type {
  AnalysisJobQueue,
  JobClaim,
  PublicRepositoryRevision,
} from '@repoatlas/core';
import type {CompletedAnalysis} from '@repoatlas/core';
import {describe, expect, it} from 'vitest';

import {openSqliteStorage} from '../src/index.ts';

const source: PublicRepositoryRevision = {
  owner: 'fake',
  name: 'project',
  externalId: '91',
  defaultBranch: 'main',
  url: 'https://github.com/fake/project',
  revision: 'ab'.repeat(20),
};
const result: CompletedAnalysis = {
  graph: {
    schemaVersion: 1,
    files: [
      {
        id: 'index.ts',
        path: 'index.ts',
        language: 'typescript',
        metadataType: 'example',
      },
    ],
    entities: [
      {
        id: 'module:index',
        kind: 'module',
        fileId: 'index.ts',
        name: 'index.ts',
      },
    ],
    edges: [
      {
        sourceId: 'index.ts',
        targetId: 'index.ts',
        status: 'resolved',
        kind: 'import',
        category: 'dependency',
      },
    ],
    diagnostics: [
      {
        fileId: 'index.ts',
        severity: 'warning',
        code: 'EXAMPLE',
        message: 'Example diagnostic',
      },
    ],
  },
  cycles: [['index.ts']],
};

async function phases(queue: AnalysisJobQueue, claim: JobClaim, base: number) {
  for (const [index, phase] of [
    'parsing',
    'resolving',
    'analyzing',
  ].entries()) {
    expect(
      await queue.advance(
        claim,
        phase as 'parsing' | 'resolving' | 'analyzing',
        base + index,
      ),
    ).toBe(true);
  }
}

describe('SQLite analysis queue and catalog', () => {
  it('deduplicates pending and completed work and round-trips the normalized snapshot after reopen', async () => {
    await mkdir('.tooling', {recursive: true});
    const root = await mkdtemp('.tooling/database-job-');
    const filename = resolve(join(root, 'queue.sqlite'));
    let storage = openSqliteStorage(filename);
    try {
      const {jobs} = storage;
      const first = await jobs.enqueue(source, '1', 100);
      expect(first.reuse).toBe('none');
      expect(await jobs.enqueue(source, '1', 101)).toMatchObject({
        reuse: 'active',
        job: {id: first.job.id},
      });
      const claim = (await jobs.claim(102, 200))!;
      expect(claim.job).toMatchObject({
        id: first.job.id,
        attempts: 1,
        state: 'fetching',
      });
      expect(await jobs.advance(claim, 'analyzing', 103)).toBe(false);
      await phases(jobs, claim, 104);
      await jobs.complete(claim, result, 108);
      const completed = await jobs.getJob(first.job.id);
      expect(completed?.state).toBe('completed');
      expect(completed?.snapshotId).toEqual(expect.any(String));
      const id = completed!.snapshotId!;

      storage.close();
      storage = openSqliteStorage(filename);
      expect(await storage.jobs.enqueue(source, '1', 200)).toMatchObject({
        reuse: 'snapshot',
        job: {id: first.job.id, snapshotId: id},
      });
      expect(await storage.catalog.getGraph(id)).toEqual(result.graph);
      expect(await storage.catalog.getAnalysis(id)).toMatchObject({
        durationMs: 6,
        dependencyCount: 1,
        languages: [{language: 'typescript', fileCount: 1}],
        cyclePreview: result.cycles,
      });
      expect(await storage.catalog.listRepositories()).toMatchObject([
        {
          id: first.job.repositoryId,
          latestAnalysis: {id},
          latestJob: {id: first.job.id, state: 'completed'},
        },
      ]);
      expect(await storage.catalog.getFindings(id)).toEqual({
        cycles: result.cycles,
        diagnostics: result.graph.diagnostics,
        unresolvedCount: 0,
      });
      expect(await storage.catalog.listAnalyses()).toHaveLength(1);
      expect(
        await storage.catalog.getRepository(first.job.repositoryId),
      ).toMatchObject({name: 'fake/project', defaultBranch: 'main'});
      expect(await storage.jobs.enqueue(source, '2', 201)).toMatchObject({
        reuse: 'none',
        job: {analyzerVersion: '2'},
      });
      expect(
        await storage.jobs.enqueue(
          {...source, revision: 'cd'.repeat(20)},
          '1',
          202,
        ),
      ).toMatchObject({reuse: 'none'});
      expect(await storage.catalog.listRepositories()).toMatchObject([
        {latestAnalysis: {id}, latestJob: {state: 'queued'}},
      ]);
    } finally {
      storage.close();
      await rm(root, {recursive: true, force: true});
    }
  });

  it('fences interrupted attempts and retries only once after lease expiry', async () => {
    const storage = openSqliteStorage(':memory:');
    try {
      const {jobs} = storage;
      const {job} = await jobs.enqueue(source, '1', 1);
      const first = (await jobs.claim(2, 10))!;
      expect(await jobs.recoverExpired(11)).toBe(0);
      expect(await jobs.recoverExpired(12)).toBe(1);
      expect(await jobs.renew(first, 12, 10)).toBe(false);
      const second = (await jobs.claim(13, 10))!;
      expect(second.token).not.toBe(first.token);
      expect(await jobs.advance(first, 'parsing', 14)).toBe(false);
      await jobs.complete(first, result, 14);
      expect(await storage.catalog.listAnalyses()).toEqual([]);
      expect(await jobs.recoverExpired(23)).toBe(1);
      expect(await jobs.getJob(job.id)).toMatchObject({
        state: 'failed',
        error: {code: 'WORKER_INTERRUPTED'},
      });
      expect(
        (await jobs.getEvents(job.id, 0)).map(({job}) => job.state),
      ).toEqual(['queued', 'fetching', 'queued', 'fetching', 'failed']);
      expect(await jobs.enqueue(source, '1', 24)).toMatchObject({
        reuse: 'none',
        job: {state: 'queued'},
      });
    } finally {
      storage.close();
    }
  });

  it('records cancellation without allowing a late worker result to overwrite it', async () => {
    const storage = openSqliteStorage(':memory:');
    try {
      const {jobs} = storage;
      const {job} = await jobs.enqueue(source, '1', 10);
      const claim = (await jobs.claim(11, 100))!;
      await phases(jobs, claim, 12);
      expect(await jobs.cancel(job.id, 15)).toMatchObject({
        state: 'cancelled',
        snapshotId: null,
      });
      await jobs.complete(claim, result, 16);
      await jobs.fail(claim, {code: 'STALE', message: 'Stale failure'}, 17);
      expect(await jobs.getJob(job.id)).toMatchObject({
        state: 'cancelled',
        snapshotId: null,
        error: null,
      });
      expect(await storage.catalog.listAnalyses()).toEqual([]);
    } finally {
      storage.close();
    }
  });
});
