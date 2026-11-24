import {HEALTH_PATH, isHealthResponse} from '@repoatlas/shared';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import {buildApp} from '../src/app.ts';

describe('RepoAtlas API', () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('serves the shared health response', async () => {
    const response = await app.inject({method: 'GET', url: HEALTH_PATH});

    expect(response.statusCode).toBe(200);
    expect(isHealthResponse(response.json())).toBe(true);
    expect(response.json()).toEqual({service: 'repoatlas-api', status: 'ok'});
  });

  it('returns request IDs in structured errors', async () => {
    const response = await app.inject({method: 'GET', url: '/api/missing'});

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
        requestId: expect.any(String),
      },
    });
  });
});
