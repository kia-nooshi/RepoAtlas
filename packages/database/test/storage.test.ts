import type {AnalysisSnapshot, RepositoryRecord} from '@repoatlas/core';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import {openSqliteStorage} from '../src/index.ts';

describe('SQLite analysis store', () => {
  const repository: RepositoryRecord = {
    id: 'repo-1',
    name: 'example',
    sourceKind: 'local',
    sourceLocation: '/fixtures/example',
    createdAt: '2026-01-01T00:00:00Z',
  };
  const snapshot: AnalysisSnapshot = {
    id: 'snapshot-1',
    repositoryId: repository.id,
    revision: null,
    createdAt: '2026-01-01T00:01:00Z',
  };

  let storage: ReturnType<typeof openSqliteStorage>;

  beforeEach(() => {
    storage = openSqliteStorage(':memory:');
  });

  afterEach(() => {
    storage.close();
  });

  it('persists repository records and lists their snapshots in descending time order', async () => {
    const {store} = storage;
    const newest = {
      ...snapshot,
      id: 'snapshot-2',
      revision: '2eab6c9',
      createdAt: '2026-01-02T00:00:00Z',
    };

    await store.createRepository(repository);
    await store.createSnapshot(snapshot);
    await store.createSnapshot(newest);

    await expect(store.findRepository(repository.id)).resolves.toEqual(
      repository,
    );
    await expect(store.findRepository('missing')).resolves.toBeUndefined();
    await expect(store.listSnapshots(repository.id)).resolves.toEqual([
      newest,
      snapshot,
    ]);
    await expect(store.listSnapshots('missing')).resolves.toEqual([]);
  });

  it('enforces the repository foreign key', async () => {
    await expect(storage.store.createSnapshot(snapshot)).rejects.toThrow(
      /foreign key/i,
    );
    await expect(storage.store.listSnapshots(repository.id)).resolves.toEqual(
      [],
    );
  });
});
