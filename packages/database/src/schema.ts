import type {
  AnalysisJobError,
  AnalysisJobRecord,
  AnalysisMetrics,
  JobState,
  PublicRepositoryRevision,
} from '@repoatlas/core';
import type {
  AnalysisDiagnostic,
  AnalysisEdge,
  AnalysisFileNode,
  GraphEntity,
} from '@repoatlas/graph';
import {sql} from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const repositories = sqliteTable(
  'repositories',
  {
    id: text('id').primaryKey().notNull(),
    name: text('name').notNull(),
    sourceKind: text('source_kind', {enum: ['local', 'github']}).notNull(),
    sourceLocation: text('source_location').notNull(),
    defaultBranch: text('default_branch'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    check(
      'repositories_source_kind_check',
      sql`${table.sourceKind} in ('local', 'github')`,
    ),
  ],
);

export const analysisSnapshots = sqliteTable(
  'analysis_snapshots',
  {
    id: text('id').primaryKey().notNull(),
    repositoryId: text('repository_id')
      .notNull()
      .references(() => repositories.id, {onDelete: 'cascade'}),
    revision: text('revision'),
    branch: text('branch'),
    analyzerVersion: text('analyzer_version'),
    metrics: text('metrics', {mode: 'json'}).$type<AnalysisMetrics>(),
    cycles: text('cycles', {mode: 'json'}).$type<string[][]>(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('analysis_snapshots_repository_created_idx').on(
      table.repositoryId,
      table.createdAt,
    ),
    uniqueIndex('analysis_snapshots_commit_version_idx').on(
      table.repositoryId,
      table.revision,
      table.analyzerVersion,
    ),
  ],
);

export const analysisJobs = sqliteTable(
  'analysis_jobs',
  {
    id: text('id').primaryKey().notNull(),
    repositoryId: text('repository_id')
      .notNull()
      .references(() => repositories.id, {onDelete: 'cascade'}),
    source: text('source', {mode: 'json'})
      .$type<PublicRepositoryRevision>()
      .notNull(),
    revision: text('revision').notNull(),
    analyzerVersion: text('analyzer_version').notNull(),
    state: text('state').$type<JobState>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    claimToken: text('claim_token'),
    leaseUntil: integer('lease_until'),
    snapshotId: text('snapshot_id').references(() => analysisSnapshots.id, {
      onDelete: 'cascade',
    }),
    error: text('error', {mode: 'json'}).$type<AnalysisJobError>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check(
      'analysis_jobs_state_check',
      sql`${table.state} in ('queued', 'fetching', 'parsing', 'resolving', 'analyzing', 'completed', 'failed', 'cancelled')`,
    ),
    index('analysis_jobs_state_lease_idx').on(table.state, table.leaseUntil),
    uniqueIndex('analysis_jobs_active_key_idx')
      .on(table.repositoryId, table.revision, table.analyzerVersion)
      .where(
        sql`${table.state} in ('queued', 'fetching', 'parsing', 'resolving', 'analyzing')`,
      ),
  ],
);

export const analysisJobEvents = sqliteTable(
  'analysis_job_events',
  {
    sequence: integer('sequence').primaryKey({autoIncrement: true}),
    jobId: text('job_id')
      .notNull()
      .references(() => analysisJobs.id, {onDelete: 'cascade'}),
    job: text('job', {mode: 'json'}).$type<AnalysisJobRecord>().notNull(),
  },
  (table) => [
    index('analysis_job_events_job_seq_idx').on(table.jobId, table.sequence),
  ],
);

export const analysisFiles = sqliteTable(
  'analysis_files',
  {
    analysisId: text('analysis_id')
      .notNull()
      .references(() => analysisSnapshots.id, {onDelete: 'cascade'}),
    fileId: text('file_id').notNull(),
    path: text('path').notNull(),
    language: text('language').$type<AnalysisFileNode['language']>().notNull(),
    metadataType: text('metadata_type'),
    component: text('component'),
  },
  (table) => [primaryKey({columns: [table.analysisId, table.fileId]})],
);

export const analysisEntities = sqliteTable(
  'analysis_entities',
  {
    analysisId: text('analysis_id')
      .notNull()
      .references(() => analysisSnapshots.id, {onDelete: 'cascade'}),
    entityId: text('entity_id').notNull(),
    kind: text('kind').$type<GraphEntity['kind']>().notNull(),
    fileId: text('file_id'),
    data: text('data', {mode: 'json'}).$type<GraphEntity>().notNull(),
  },
  (table) => [primaryKey({columns: [table.analysisId, table.entityId]})],
);

export const analysisEdges = sqliteTable(
  'analysis_edges',
  {
    analysisId: text('analysis_id')
      .notNull()
      .references(() => analysisSnapshots.id, {onDelete: 'cascade'}),
    ordinal: integer('ordinal').notNull(),
    sourceId: text('source_id').notNull(),
    targetId: text('target_id').notNull(),
    kind: text('kind').notNull(),
    category: text('category').$type<AnalysisEdge['category']>().notNull(),
    status: text('status').$type<AnalysisEdge['status']>().notNull(),
    data: text('data', {mode: 'json'}).$type<AnalysisEdge>().notNull(),
  },
  (table) => [
    primaryKey({columns: [table.analysisId, table.ordinal]}),
    index('analysis_edges_source_idx').on(table.analysisId, table.sourceId),
  ],
);

export const analysisDiagnostics = sqliteTable(
  'analysis_diagnostics',
  {
    analysisId: text('analysis_id')
      .notNull()
      .references(() => analysisSnapshots.id, {onDelete: 'cascade'}),
    ordinal: integer('ordinal').notNull(),
    code: text('code').notNull(),
    data: text('data', {mode: 'json'}).$type<AnalysisDiagnostic>().notNull(),
  },
  (table) => [primaryKey({columns: [table.analysisId, table.ordinal]})],
);
