import {
  CHROME_CONNECTION_PATH,
  CHROME_PAIRING_HEADER,
  publicAnalysisPath,
} from '@repoatlas/shared';
import {describe, expect, it} from 'vitest';

import {
  featureRevision,
  fixtureGitHub,
  repositoryArchive,
  source,
} from '../../../packages/github/test/fixture.ts';
import {GitHubClient} from '@repoatlas/github';
import {createRuntime} from '../src/runtime.ts';

const id = 'a'.repeat(32);
const key = 'f'.repeat(64);
const origin = 'chrome-extension://' + id;
const headers = {
  origin,
  [CHROME_PAIRING_HEADER]: key,
  'sec-fetch-site': 'cross-site',
};

describe('Chrome pairing and public snapshots', () => {
  it('requires the configured extension origin and local key for every paired API request', async () => {
    const {app} = await createRuntime({
      env: {
        REPOATLAS_DATABASE_PATH: ':memory:',
        REPOATLAS_CHROME_EXTENSION_ID: id,
        REPOATLAS_CHROME_PAIRING_KEY: key,
      },
    });
    try {
      const preflight = await app.inject({
        method: 'OPTIONS',
        url: CHROME_CONNECTION_PATH,
        headers: {
          origin,
          'access-control-request-method': 'GET',
          'access-control-request-headers': CHROME_PAIRING_HEADER,
        },
      });
      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe(origin);
      const response = await app.inject({url: CHROME_CONNECTION_PATH, headers});
      expect(response.json()).toEqual({paired: true});
      expect(response.headers['access-control-allow-origin']).toBe(origin);
      for (const other of [
        {origin, [CHROME_PAIRING_HEADER]: 'e'.repeat(64)},
        {origin},
        {[CHROME_PAIRING_HEADER]: key},
        {origin: 'https://some-site.test', [CHROME_PAIRING_HEADER]: key},
        {
          origin: 'chrome-extension://' + 'b'.repeat(32),
          [CHROME_PAIRING_HEADER]: key,
        },
      ]) {
        expect(
          (await app.inject({url: CHROME_CONNECTION_PATH, headers: other}))
            .statusCode,
        ).toBe(403);
      }
      expect(
        (await app.inject({url: '/api/analyses', headers})).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            url: '/api/analyses',
            headers: {origin: 'https://some-site.test'},
          })
        ).statusCode,
      ).toBe(403);
      expect((await app.inject('/api/analyses')).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('reuses one exact snapshot across a slash-containing branch and a commit selection', async () => {
    const {fetcher, archiveRequests} = fixtureGitHub(await repositoryArchive());
    const {app} = await createRuntime({
      env: {
        REPOATLAS_DATABASE_PATH: ':memory:',
        REPOATLAS_CHROME_EXTENSION_ID: id,
        REPOATLAS_CHROME_PAIRING_KEY: key,
      },
      github: new GitHubClient(fetcher),
    });
    try {
      async function start(ref: {kind: string; value: string}) {
        const selected = await app.inject({
          method: 'POST',
          url: '/api/repositories/resolve',
          headers,
          payload: {url: source.url, ref},
        });
        expect(selected.statusCode, selected.body).toBe(200);
        const selection = selected.json();
        expect(selection.repository.revision).toBe(featureRevision);
        const result = await app.inject({
          method: 'POST',
          url: '/api/analyses',
          headers,
          payload: {selectionId: selection.selectionId},
        });
        expect([200, 202]).toContain(result.statusCode);
        return result.json();
      }
      const started = await start({kind: 'branch', value: 'feature/ref'});
      await app.inject('/api/jobs/' + started.job.id + '/events');
      const cached = await app.inject({
        url: publicAnalysisPath(source.url, featureRevision),
        headers,
      });
      expect(cached.json()).toMatchObject({
        analysis: {revision: featureRevision, branch: 'feature/ref'},
        job: {state: 'completed'},
      });
      expect(
        await start({kind: 'commit', value: featureRevision.slice(0, 8)}),
      ).toMatchObject({reuse: 'snapshot'});
      expect(archiveRequests).toHaveLength(1);
      expect(
        (
          await app.inject(publicAnalysisPath(source.url, source.revision))
        ).json(),
      ).toEqual({analysis: null, job: null});
    } finally {
      await app.close();
    }
  });
});
