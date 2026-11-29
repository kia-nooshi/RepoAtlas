import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname} from 'node:path';

import {openSqliteStorage, resolveDatabasePath} from '@repoatlas/database';
import {GitHubClient, extractGitHubArchive} from '@repoatlas/github';
import {createAnalysisWorker} from '@repoatlas/worker';
import type {RunAnalysis} from '@repoatlas/worker';

import {buildApp} from './app.ts';
import {chromePairing} from './chrome-access.ts';

interface RuntimeOptions {
  logger?: boolean;
  env?: NodeJS.ProcessEnv;
  github?: GitHubClient;
  analyze?: RunAnalysis;
}

function integerSetting(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  maximum: number,
): number {
  const configured = env[name] ?? String(fallback);
  const value = Number(configured);
  if (
    !/^\d+$/.test(configured) ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > maximum
  ) {
    throw new Error(
      name + ' must be an integer from 1 to ' + String(maximum) + '.',
    );
  }
  return value;
}

export async function createRuntime({
  logger = false,
  env = process.env,
  github = new GitHubClient(),
  analyze,
}: RuntimeOptions = {}) {
  const pairing = chromePairing(env);
  const port = integerSetting(env, 'REPOATLAS_API_PORT', 8787, 65_535);
  const concurrency = integerSetting(env, 'REPOATLAS_WORKER_CONCURRENCY', 2, 4);
  const scanTimeoutMs = integerSetting(
    env,
    'REPOATLAS_SCAN_TIMEOUT_MS',
    120_000,
    1_800_000,
  );
  const limits = {
    archiveBytes: integerSetting(
      env,
      'REPOATLAS_ARCHIVE_MAX_BYTES',
      32 * 1_024 ** 2,
      1_024 ** 3,
    ),
    extractedBytes: integerSetting(
      env,
      'REPOATLAS_EXTRACT_MAX_BYTES',
      128 * 1_024 ** 2,
      2 * 1_024 ** 3,
    ),
    files: integerSetting(env, 'REPOATLAS_IMPORT_MAX_FILES', 15_000, 50_000),
  };
  const filename = resolveDatabasePath(env.REPOATLAS_DATABASE_PATH);
  const inMemory = filename === ':memory:';
  const memoryPrefix = resolveDatabasePath('data/.memory-imports-');
  const storage = openSqliteStorage(filename);
  let directory = filename + '.imports';
  if (inMemory) {
    try {
      await mkdir(dirname(memoryPrefix), {recursive: true});
      directory = await mkdtemp(memoryPrefix);
    } catch (error) {
      storage.close();
      throw error;
    }
  }
  const worker = createAnalysisWorker({
    queue: storage.jobs,
    directory,
    limits,
    concurrency,
    scanTimeoutMs,
    ...(analyze && {analyze}),
    async fetchSource(source, target, signal) {
      const response = await github.fetchArchive(source, signal);
      await extractGitHubArchive(response, target, limits, signal);
    },
    log(event, fields) {
      app.log.warn({event, ...fields}, 'Repository analysis');
    },
  });

  const app = buildApp({
    logger,
    ...(pairing && {pairing}),
    imports: {github, worker, catalog: storage.catalog, queue: storage.jobs},
  });
  app.addHook('onClose', async () => {
    try {
      await worker.stop();
    } finally {
      storage.close();
      if (inMemory) await rm(directory, {recursive: true, force: true});
    }
  });
  try {
    await worker.start();
  } catch (error) {
    await app.close();
    throw error;
  }
  return {app, port};
}
