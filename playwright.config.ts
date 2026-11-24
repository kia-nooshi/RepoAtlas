import {defineConfig} from '@playwright/test';

const apiPort = '18787';
const webPort = '15173';
const baseURL = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: './tests/e2e',
  use: {baseURL, browserName: 'chromium'},
  webServer: [
    {
      command: 'node --conditions=development apps/api/test/fixture-server.ts',
      url: `http://127.0.0.1:${apiPort}/api/health`,
      env: {REPOATLAS_API_PORT: apiPort, REPOATLAS_DATABASE_PATH: ':memory:'},
    },
    {
      command: `pnpm --filter @repoatlas/web dev --port ${webPort}`,
      url: baseURL,
      env: {REPOATLAS_API_PORT: apiPort},
    },
  ],
});
