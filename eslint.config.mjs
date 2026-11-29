import js from '@eslint/js';
import {defineConfig, globalIgnores} from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    'fixtures/**',
    '**/dist/**',
    '.tooling/**',
    '.pnpm-store/**',
    '.playwright-browsers/**',
    '.vscode-test/**',
    'playwright-report/**',
    'test-results/**',
    'coverage/**',
    'data/**',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,cts,mts}'],
    extends: [tseslint.configs.recommended],
  },
);
