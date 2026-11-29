import {setTimeout as wait} from 'node:timers/promises';

import {GitHubClient} from '@repoatlas/github';

import {
  fixtureGitHub,
  repositoryArchive,
} from '../../../packages/github/test/fixture.ts';
import {createRuntime} from '../src/runtime.ts';

const bytes = await repositoryArchive();
const {fetcher} = fixtureGitHub(bytes);

const github = new GitHubClient(async (input, options) => {
  const signal = options?.signal;
  const url = new URL(String(input));
  const delay =
    process.env.REPOATLAS_TEST_EPHEMERAL_PORT &&
    url.hostname === 'codeload.github.com'
      ? 1_600
      : 75;
  await wait(delay, undefined, signal ? {signal} : {});
  return fetcher(input, options);
});
const {app, port} = await createRuntime({github});
const address = await app.listen({
  host: '127.0.0.1',
  port: process.env.REPOATLAS_TEST_EPHEMERAL_PORT ? 0 : port,
});
if (process.env.REPOATLAS_TEST_EPHEMERAL_PORT)
  console.log('FIXTURE_API_URL=' + address);

process.once('SIGTERM', () => void app.close());
process.once('SIGINT', () => void app.close());
