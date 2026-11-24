import {lstat, mkdir, readdir, realpath, rm} from 'node:fs/promises';
import {join} from 'node:path';

import type {
  AnalysisJobError,
  AnalysisJobQueue,
  JobClaim,
  PublicRepositoryRevision,
} from '@repoatlas/core';
import {ArchiveError, GitHubImportError} from '@repoatlas/github';
import type {ArchiveLimits} from '@repoatlas/github';

import {AnalysisTaskError, runAnalysisThread} from './thread.ts';
import type {RunAnalysis} from './thread.ts';

export interface AnalysisWorker {
  start(): Promise<void>;
  wake(): void;
  cancel(id: string): void;
  stop(): Promise<void>;
}

export interface WorkerOptions {
  queue: AnalysisJobQueue;
  directory: string;
  limits: ArchiveLimits;
  concurrency: number;
  scanTimeoutMs: number;
  fetchSource(
    source: PublicRepositoryRevision,
    directory: string,
    signal: AbortSignal,
  ): Promise<void>;
  analyze?: RunAnalysis;
  log?: (event: string, fields: Record<string, unknown>) => void;
  leaseMs?: number;
  pollMs?: number;
}

const scanName = /^([a-f0-9-]{36})\.([a-f0-9-]{36})$/;
const removedClaim = new Error('Analysis claim expired or was cancelled.');

function publicFailure(error: unknown, timedOut: boolean): AnalysisJobError {
  if (timedOut)
    return {
      code: 'SCAN_TIMEOUT',
      message: 'The analysis exceeded the configured time limit.',
    };
  if (error instanceof AnalysisTaskError) return error.failure;
  if (error instanceof GitHubImportError || error instanceof ArchiveError) {
    return {
      code: error.code,
      message: error.message,
      ...(error instanceof GitHubImportError &&
        error.retryAfterSeconds !== undefined && {
          retryAfterSeconds: error.retryAfterSeconds,
        }),
    };
  }
  return {
    code: 'ANALYSIS_FAILED',
    message: 'RepoAtlas could not finish the analysis. Try the analysis again.',
  };
}

export function createAnalysisWorker({
  queue,
  directory,
  limits,
  concurrency,
  scanTimeoutMs,
  fetchSource,
  analyze = runAnalysisThread,
  log = () => {},
  leaseMs = 15_000,
  pollMs = 350,
}: WorkerOptions): AnalysisWorker {
  const running = new Map<
    string,
    {claim: JobClaim; controller: AbortController; task: Promise<void>}
  >();
  let accepting = false;
  let canonicalDirectory = directory;
  let timer: ReturnType<typeof setInterval> | undefined;
  let scheduled: ReturnType<typeof setImmediate> | undefined;
  let tick: Promise<void> | undefined;
  let nextSweep = 0;

  function cleanup(path: string): Promise<void> {
    return rm(path, {
      recursive: true,
      force: true,
      maxRetries: 2,
      retryDelay: 50,
    });
  }

  async function sweep(now: number) {
    for (const name of await readdir(canonicalDirectory)) {
      const match = scanName.exec(name);
      if (!match) continue;
      const id = match[1]!;
      const token = match[2]!;
      if (running.has(token) || (await queue.hasActiveClaim(id, token, now)))
        continue;

      try {
        await cleanup(join(canonicalDirectory, name));
      } catch (error) {
        log('analysis.cleanup_failed', {jobId: id, error});
      }
    }
  }

  async function execute(claim: JobClaim, controller: AbortController) {
    const {job, token} = claim;
    const workspace = join(canonicalDirectory, job.id + '.' + token);
    const timeout = AbortSignal.timeout(scanTimeoutMs);
    const signal = AbortSignal.any([controller.signal, timeout]);
    const heartbeat = setInterval(
      () => {
        void queue
          .renew(claim, Date.now(), leaseMs)
          .then((renewed) => {
            if (!renewed) controller.abort(removedClaim);
          })
          .catch((error: unknown) => {
            log('analysis.heartbeat_failed', {jobId: job.id, error});
            controller.abort(removedClaim);
          });
      },
      Math.max(1, Math.floor(leaseMs / 3)),
    );

    try {
      signal.throwIfAborted();
      await mkdir(workspace, {mode: 0o700});
      let result;
      try {
        await fetchSource(job.source, workspace, signal);
        signal.throwIfAborted();
        result = await analyze(workspace, {
          files: limits.files,
          signal,
          async onPhase(phase) {
            signal.throwIfAborted();
            if (!(await queue.advance(claim, phase, Date.now()))) {
              controller.abort(removedClaim);
              signal.throwIfAborted();
            }
          },
        });
      } finally {
        await cleanup(workspace);
      }
      signal.throwIfAborted();
      await queue.complete(claim, result, Date.now());
    } catch (error) {
      if (!accepting) {
        await queue.interrupt(claim, Date.now());
      } else if (!controller.signal.aborted) {
        const failure = publicFailure(error, timeout.aborted);
        log('analysis.failed', {jobId: job.id, code: failure.code});
        await queue.fail(claim, failure, Date.now());
      }
    } finally {
      clearInterval(heartbeat);
    }
  }

  async function processQueue() {
    const now = Date.now();
    const recovered = await queue.recoverExpired(now);
    if (recovered || now >= nextSweep) {
      nextSweep = now + 5_000;
      await sweep(now);
    }
    while (accepting && running.size < concurrency) {
      const claim = await queue.claim(Date.now(), leaseMs);
      if (!claim) break;
      if (!accepting) {
        await queue.interrupt(claim, Date.now());
        break;
      }
      const controller = new AbortController();
      const task = execute(claim, controller)
        .catch((error: unknown) => {
          log('analysis.queue_write_failed', {jobId: claim.job.id, error});
        })
        .finally(() => {
          running.delete(claim.token);
          wake();
        });
      running.set(claim.token, {claim, controller, task});
    }
  }

  function wake() {
    if (!accepting || tick || scheduled) return;
    scheduled = setImmediate(() => {
      scheduled = undefined;
      if (!accepting) return;
      tick = processQueue()
        .catch((error: unknown) => {
          log('analysis.queue_poll_failed', {error});
        })
        .finally(() => {
          tick = undefined;
        });
    });
  }

  return {
    async start() {
      if (accepting) return;
      await mkdir(directory, {recursive: true, mode: 0o700});
      if (!(await lstat(directory)).isDirectory())
        throw new Error('The analysis temporary path must be a directory.');
      canonicalDirectory = await realpath(directory);
      accepting = true;
      timer = setInterval(wake, pollMs);
      wake();
    },
    wake,
    cancel(id) {
      for (const {claim, controller} of running.values()) {
        if (claim.job.id === id) controller.abort(removedClaim);
      }
    },
    async stop() {
      accepting = false;
      clearInterval(timer);
      if (scheduled) clearImmediate(scheduled);
      scheduled = undefined;
      for (const {controller} of running.values())
        controller.abort(removedClaim);
      await tick;
      await Promise.all([...running.values()].map(({task}) => task));
    },
  };
}
