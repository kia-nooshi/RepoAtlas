import {randomUUID} from 'node:crypto';

import type {
  AnalysisCatalog,
  AnalysisJobRecord,
  AnalysisMetrics,
  CompletedAnalysis,
  StoredAnalysis,
} from '@repoatlas/core';
import {and, asc, desc, eq, isNotNull} from 'drizzle-orm';
import type {BetterSQLite3Database} from 'drizzle-orm/better-sqlite3';

import {
  analysisDiagnostics,
  analysisEdges,
  analysisEntities,
  analysisFiles,
  analysisSnapshots,
  repositories,
} from './schema.ts';

const historyLimit = 100;
export type SqliteSession = BetterSQLite3Database;
export type Atomic = <T>(operation: () => T) => T;

function batches<T>(
  items: readonly T[],
  write: (part: readonly T[], offset: number) => void,
) {
  const batchSize = 200;
  for (let offset = 0; offset < items.length; offset += batchSize) {
    write(items.slice(offset, offset + batchSize), offset);
  }
}

export function findSnapshot(
  db: SqliteSession,
  repositoryId: string,
  revision: string,
  version: string,
) {
  return db
    .select()
    .from(analysisSnapshots)
    .where(
      and(
        eq(analysisSnapshots.repositoryId, repositoryId),
        eq(analysisSnapshots.revision, revision),
        eq(analysisSnapshots.analyzerVersion, version),
      ),
    )
    .get();
}

export function writeCompletedAnalysis(
  db: SqliteSession,
  job: AnalysisJobRecord,
  {graph, cycles}: CompletedAnalysis,
  createdAt: string,
): string {
  const existing = findSnapshot(
    db,
    job.repositoryId,
    job.source.revision,
    job.analyzerVersion,
  );
  if (existing) return existing.id;

  const id = randomUUID();
  const metrics: AnalysisMetrics = {
    fileCount: graph.files.length,
    entityCount: graph.entities.length,
    edgeCount: graph.edges.length,
    diagnosticCount: graph.diagnostics.length,
    unresolvedCount: graph.edges.filter(
      ({status, category}) =>
        status === 'unresolved' && category === 'dependency',
    ).length,
    cycleCount: cycles.length,
  };
  db.insert(analysisSnapshots)
    .values({
      id,
      repositoryId: job.repositoryId,
      revision: job.source.revision,
      branch: job.source.defaultBranch,
      analyzerVersion: job.analyzerVersion,
      metrics,
      cycles,
      createdAt,
    })
    .run();

  batches(graph.files, (part) => {
    db.insert(analysisFiles)
      .values(
        part.map(({id: fileId, ...data}) => ({
          analysisId: id,
          fileId,
          ...data,
        })),
      )
      .run();
  });
  batches(graph.entities, (part) => {
    db.insert(analysisEntities)
      .values(
        part.map((data) => ({
          analysisId: id,
          entityId: data.id,
          kind: data.kind,
          fileId: data.fileId ?? null,
          data,
        })),
      )
      .run();
  });
  batches(graph.edges, (part, offset) => {
    db.insert(analysisEdges)
      .values(
        part.map((data, index) => ({
          analysisId: id,
          ordinal: offset + index,
          sourceId: data.sourceId,
          targetId: data.targetId,
          kind: data.kind,
          category: data.category,
          status: data.status,
          data,
        })),
      )
      .run();
  });
  batches(graph.diagnostics, (part, offset) => {
    db.insert(analysisDiagnostics)
      .values(
        part.map((data, index) => ({
          analysisId: id,
          ordinal: offset + index,
          code: data.code,
          data,
        })),
      )
      .run();
  });
  return id;
}

function snapshotView(
  row: typeof analysisSnapshots.$inferSelect | undefined,
): StoredAnalysis | undefined {
  if (!row?.analyzerVersion || !row.branch || !row.revision || !row.metrics)
    return undefined;
  const {
    id,
    repositoryId,
    revision,
    branch,
    analyzerVersion,
    metrics,
    createdAt,
  } = row;
  return {
    id,
    repositoryId,
    revision,
    branch,
    analyzerVersion,
    metrics,
    createdAt,
  };
}

export function createCatalog(db: SqliteSession): AnalysisCatalog {
  function snapshot(id: string) {
    return db
      .select()
      .from(analysisSnapshots)
      .where(eq(analysisSnapshots.id, id))
      .get();
  }

  function diagnostics(id: string) {
    return db
      .select({data: analysisDiagnostics.data})
      .from(analysisDiagnostics)
      .where(eq(analysisDiagnostics.analysisId, id))
      .orderBy(asc(analysisDiagnostics.ordinal))
      .all()
      .map(({data}) => data);
  }

  return {
    async listRepositories() {
      return db
        .select()
        .from(repositories)
        .orderBy(desc(repositories.createdAt), asc(repositories.id))
        .limit(historyLimit)
        .all();
    },
    async getRepository(id) {
      return db
        .select()
        .from(repositories)
        .where(eq(repositories.id, id))
        .get();
    },
    async listAnalyses(repositoryId) {
      const complete = isNotNull(analysisSnapshots.analyzerVersion);
      const predicate = repositoryId
        ? and(complete, eq(analysisSnapshots.repositoryId, repositoryId))
        : complete;
      return db
        .select()
        .from(analysisSnapshots)
        .where(predicate)
        .orderBy(desc(analysisSnapshots.createdAt), asc(analysisSnapshots.id))
        .limit(historyLimit)
        .all()
        .flatMap((row) => snapshotView(row) ?? []);
    },
    async getAnalysis(id) {
      return snapshotView(snapshot(id));
    },
    async getGraph(id) {
      if (!snapshotView(snapshot(id))) return undefined;
      const files = db
        .select()
        .from(analysisFiles)
        .where(eq(analysisFiles.analysisId, id))
        .orderBy(asc(analysisFiles.fileId))
        .all()
        .map(({fileId, path, language, metadataType, component}) => ({
          id: fileId,
          path,
          language,
          ...(metadataType !== null && {metadataType}),
          ...(component !== null && {component}),
        }));
      const entities = db
        .select({data: analysisEntities.data})
        .from(analysisEntities)
        .where(eq(analysisEntities.analysisId, id))
        .orderBy(asc(analysisEntities.entityId))
        .all()
        .map(({data}) => data);
      const edges = db
        .select({data: analysisEdges.data})
        .from(analysisEdges)
        .where(eq(analysisEdges.analysisId, id))
        .orderBy(asc(analysisEdges.ordinal))
        .all()
        .map(({data}) => data);
      return {
        schemaVersion: 1,
        files,
        entities,
        edges,
        diagnostics: diagnostics(id),
      };
    },
    async getFindings(id) {
      const row = snapshot(id);
      if (!snapshotView(row) || !row?.metrics) return undefined;
      return {
        cycles: row.cycles ?? [],
        diagnostics: diagnostics(id),
        unresolvedCount: row.metrics.unresolvedCount,
      };
    },
  };
}
