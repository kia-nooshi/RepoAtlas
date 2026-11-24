import {mkdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import type {
  AnalysisCatalog,
  AnalysisJobQueue,
  AnalysisStore,
} from '@repoatlas/core';
import Database from 'better-sqlite3';
import {asc, desc, eq} from 'drizzle-orm';
import {drizzle} from 'drizzle-orm/better-sqlite3';
import {migrate} from 'drizzle-orm/better-sqlite3/migrator';

import {createCatalog} from './catalog.ts';
import {createJobQueue} from './jobs.ts';
import {analysisSnapshots, repositories} from './schema.ts';

const workspaceRoot = fileURLToPath(new URL('../../../', import.meta.url));
const migrationsFolder = fileURLToPath(new URL('../drizzle/', import.meta.url));

export interface SqliteStorage {
  store: AnalysisStore;
  jobs: AnalysisJobQueue;
  catalog: AnalysisCatalog;
  close(): void;
}

export function resolveDatabasePath(
  configuredPath: string | undefined,
): string {
  return configuredPath === ':memory:'
    ? configuredPath
    : resolve(workspaceRoot, configuredPath?.trim() || 'data/repoatlas.sqlite');
}

export function openSqliteStorage(filename: string): SqliteStorage {
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), {recursive: true});
  }

  const client = new Database(filename, {timeout: 5_000});

  try {
    client.pragma('foreign_keys = ON');
    if (filename !== ':memory:') {
      client.pragma('journal_mode = WAL');
    }

    const db = drizzle(client);
    migrate(db, {migrationsFolder});

    const store: AnalysisStore = {
      async createRepository(repository) {
        db.insert(repositories).values(repository).run();
      },
      async findRepository(id) {
        return db
          .select({
            id: repositories.id,
            name: repositories.name,
            sourceKind: repositories.sourceKind,
            sourceLocation: repositories.sourceLocation,
            createdAt: repositories.createdAt,
          })
          .from(repositories)
          .where(eq(repositories.id, id))
          .get();
      },
      async createSnapshot(snapshot) {
        db.insert(analysisSnapshots).values(snapshot).run();
      },
      async listSnapshots(repositoryId) {
        return db
          .select({
            id: analysisSnapshots.id,
            repositoryId: analysisSnapshots.repositoryId,
            revision: analysisSnapshots.revision,
            createdAt: analysisSnapshots.createdAt,
          })
          .from(analysisSnapshots)
          .where(eq(analysisSnapshots.repositoryId, repositoryId))
          .orderBy(desc(analysisSnapshots.createdAt), asc(analysisSnapshots.id))
          .all();
      },
    };

    const atomic = <T>(operation: () => T): T =>
      client.transaction(operation).immediate();
    return {
      store,
      jobs: createJobQueue(db, atomic),
      catalog: createCatalog(db),
      close: () => client.close(),
    };
  } catch (error) {
    client.close();
    throw error;
  }
}
