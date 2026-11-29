import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './tests/chrome',
  timeout: 55_000,
  workers: 1,
});
