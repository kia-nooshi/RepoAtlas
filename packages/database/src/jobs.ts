import {randomUUID} from 'node:crypto';

import {activeJobStates, isTerminalJobState} from '@repoatlas/core';
import type {
  AnalysisJobQueue,
  AnalysisJobRecord,
  AnalysisPhase,
  JobClaim,
  JobState,
  PublicRepositoryRevision,
} from '@repoatlas/core';
import {and, asc, desc, eq, gt, inArray, lte} from 'drizzle-orm';

import {findSnapshot, writeCompletedAnalysis} from './catalog.ts';
import type {Atomic, SqliteSession} from './catalog.ts';
import {analysisJobEvents, analysisJobs, repositories} from './schema.ts';

const maxAttempts = 2;
const pendingStates: readonly JobState[] = ['queued', ...activeJobStates];
const predecessor: Record<AnalysisPhase, JobState> = {
  parsing: 'fetching',
  resolving: 'parsing',
  analyzing: 'resolving',
};
const interruptedError = {
  code: 'WORKER_INTERRUPTED',
  message:
    'The analysis worker was interrupted twice. Start a new analysis to try again.',
};
type Row = typeof analysisJobs.$inferSelect;
type Change = Partial<Omit<typeof analysisJobs.$inferInsert, 'id'>>;

function jobView(row: Row): AnalysisJobRecord {
  const {
    id,
    repositoryId,
    source,
    analyzerVersion,
    state,
    attempts,
    snapshotId,
    error,
    createdAt,
    updatedAt,
  } = row;
  return {
    id,
    repositoryId,
    source,
    analyzerVersion,
    state,
    attempts,
    snapshotId,
    error,
    createdAt,
    updatedAt,
  };
}

export function createJobQueue(
  db: SqliteSession,
  atomic: Atomic,
): AnalysisJobQueue {
  function byId(id: string) {
    return db.select().from(analysisJobs).where(eq(analysisJobs.id, id)).get();
  }

  function event(row: Row): AnalysisJobRecord {
    const job = jobView(row);
    db.insert(analysisJobEvents).values({jobId: job.id, job}).run();
    return job;
  }

  function change(row: Row, updates: Change, now: number): AnalysisJobRecord {
    const updated = db
      .update(analysisJobs)
      .set({...updates, updatedAt: new Date(now).toISOString()})
      .where(eq(analysisJobs.id, row.id))
      .returning()
      .get();
    return event(updated);
  }

  function ownedBy(id: string, token: string, now: number) {
    return db
      .select()
      .from(analysisJobs)
      .where(
        and(
          eq(analysisJobs.id, id),
          eq(analysisJobs.claimToken, token),
          gt(analysisJobs.leaseUntil, now),
          inArray(analysisJobs.state, activeJobStates),
        ),
      )
      .get();
  }

  function owned(claim: JobClaim, now: number) {
    return ownedBy(claim.job.id, claim.token, now);
  }

  function interrupted(row: Row, now: number) {
    const exhausted = row.attempts >= maxAttempts;
    return change(
      row,
      {
        state: exhausted ? 'failed' : 'queued',
        claimToken: null,
        leaseUntil: null,
        error: exhausted ? interruptedError : null,
      },
      now,
    );
  }

  function insertJob(
    source: PublicRepositoryRevision,
    repositoryId: string,
    analyzerVersion: string,
    timestamp: string,
    snapshotId: string | null,
  ) {
    const row = db
      .insert(analysisJobs)
      .values({
        id: randomUUID(),
        repositoryId,
        source,
        revision: source.revision,
        analyzerVersion,
        state: snapshotId ? 'completed' : 'queued',
        snapshotId,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .returning()
      .get();
    return event(row);
  }

  return {
    async enqueue(source, analyzerVersion, now) {
      return atomic(() => {
        const repositoryId = `github:${source.externalId}`;
        const timestamp = new Date(now).toISOString();
        const metadata = {
          name: `${source.owner}/${source.name}`,
          defaultBranch: source.defaultBranch,
          sourceLocation: source.url,
        };
        db.insert(repositories)
          .values({
            id: repositoryId,
            sourceKind: 'github',
            createdAt: timestamp,
            ...metadata,
          })
          .onConflictDoUpdate({target: repositories.id, set: metadata})
          .run();
        const snapshot = findSnapshot(
          db,
          repositoryId,
          source.revision,
          analyzerVersion,
        );
        if (snapshot) {
          const completed = db
            .select()
            .from(analysisJobs)
            .where(
              and(
                eq(analysisJobs.snapshotId, snapshot.id),
                eq(analysisJobs.state, 'completed'),
              ),
            )
            .orderBy(asc(analysisJobs.createdAt), asc(analysisJobs.id))
            .get();
          return {
            job: completed
              ? jobView(completed)
              : insertJob(
                  source,
                  repositoryId,
                  analyzerVersion,
                  timestamp,
                  snapshot.id,
                ),
            reuse: 'snapshot',
          };
        }
        const pending = db
          .select()
          .from(analysisJobs)
          .where(
            and(
              eq(analysisJobs.repositoryId, repositoryId),
              eq(analysisJobs.revision, source.revision),
              eq(analysisJobs.analyzerVersion, analyzerVersion),
              inArray(analysisJobs.state, pendingStates),
            ),
          )
          .get();
        if (pending) return {job: jobView(pending), reuse: 'active'};
        return {
          job: insertJob(
            source,
            repositoryId,
            analyzerVersion,
            timestamp,
            null,
          ),
          reuse: 'none',
        };
      });
    },
    async claim(now, leaseMs) {
      return atomic(() => {
        const row = db
          .select()
          .from(analysisJobs)
          .where(eq(analysisJobs.state, 'queued'))
          .orderBy(asc(analysisJobs.createdAt), asc(analysisJobs.id))
          .get();
        if (!row) return undefined;
        const token = randomUUID();
        const job = change(
          row,
          {
            state: 'fetching',
            attempts: row.attempts + 1,
            claimToken: token,
            leaseUntil: now + leaseMs,
          },
          now,
        );
        return {job, token};
      });
    },
    async advance(claim, state, now) {
      return atomic(() => {
        const row = owned(claim, now);
        if (!row || row.state !== predecessor[state]) return false;
        change(row, {state}, now);
        return true;
      });
    },
    async renew(claim, now, leaseMs) {
      return (
        db
          .update(analysisJobs)
          .set({leaseUntil: now + leaseMs})
          .where(
            and(
              eq(analysisJobs.id, claim.job.id),
              eq(analysisJobs.claimToken, claim.token),
              gt(analysisJobs.leaseUntil, now),
              inArray(analysisJobs.state, activeJobStates),
            ),
          )
          .run().changes === 1
      );
    },
    async hasActiveClaim(id, token, now) {
      return !!ownedBy(id, token, now);
    },
    async recoverExpired(now) {
      return atomic(() => {
        const rows = db
          .select()
          .from(analysisJobs)
          .where(
            and(
              inArray(analysisJobs.state, activeJobStates),
              lte(analysisJobs.leaseUntil, now),
            ),
          )
          .all();
        for (const row of rows) interrupted(row, now);
        return rows.length;
      });
    },
    async interrupt(claim, now) {
      atomic(() => {
        const row = owned(claim, now);
        if (row) interrupted(row, now);
      });
    },
    async cancel(id, now) {
      return atomic(() => {
        const row = byId(id);
        if (!row) return undefined;
        return isTerminalJobState(row.state)
          ? jobView(row)
          : change(
              row,
              {state: 'cancelled', claimToken: null, leaseUntil: null},
              now,
            );
      });
    },
    async fail(claim, error, now) {
      atomic(() => {
        const row = owned(claim, now);
        if (row)
          change(
            row,
            {state: 'failed', error, claimToken: null, leaseUntil: null},
            now,
          );
      });
    },
    async complete(claim, result, now) {
      atomic(() => {
        const row = owned(claim, now);
        if (row?.state !== 'analyzing') return;
        const snapshotId = writeCompletedAnalysis(
          db,
          jobView(row),
          result,
          new Date(now).toISOString(),
        );
        change(
          row,
          {state: 'completed', snapshotId, claimToken: null, leaseUntil: null},
          now,
        );
      });
    },
    async getJob(id) {
      const row = byId(id);
      return row && jobView(row);
    },
    async listJobs() {
      return db
        .select()
        .from(analysisJobs)
        .orderBy(desc(analysisJobs.createdAt), asc(analysisJobs.id))
        .limit(100)
        .all()
        .map(jobView);
    },
    async getEvents(id, after) {
      return db
        .select({
          sequence: analysisJobEvents.sequence,
          job: analysisJobEvents.job,
        })
        .from(analysisJobEvents)
        .where(
          and(
            eq(analysisJobEvents.jobId, id),
            gt(analysisJobEvents.sequence, after),
          ),
        )
        .orderBy(asc(analysisJobEvents.sequence))
        .all();
    },
  };
}
