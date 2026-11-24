import {GitHubClient} from '@repoatlas/github';

import {
  fixtureGitHub,
  repositoryArchive,
} from '../../../packages/github/test/fixture.ts';
import {createRuntime} from '../src/runtime.ts';

const {fetcher} = fixtureGitHub(await repositoryArchive());
const github = new GitHubClient(async (input, options) => {
  const signal = options?.signal;
  await wait(75, undefined, signal ? {signal} : {});
  return fetcher(input, options);
});
const {app, port} = await createRuntime({github});
await app.listen({host: '127.0.0.1', port});

process.once('SIGTERM', () => void app.close());
process.once('SIGINT', () => void app.close());
import {setTimeout as wait} from 'node:timers/promises';
