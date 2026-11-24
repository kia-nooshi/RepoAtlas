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
    'playwright-report/**',
    'test-results/**',
    'coverage/**',
    'data/**',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,cts}'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['apps/vscode/src/*.cts'],
    rules: {
      '@typescript-eslint/no-require-imports': ['error', {allowAsImport: true}],
    },
  },
);
