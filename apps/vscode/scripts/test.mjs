import {cp, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {env} from 'node:process';

import {runTests} from '@vscode/test-electron';
import {build} from 'esbuild';

const extension = resolve(import.meta.dirname, '..');
const repository = resolve(extension, '..', '..');
const cache = join(repository, '.vscode-test');
await mkdir(cache, {recursive: true});
const run = await mkdtemp(join(cache, 'run-'));
try {
  const fixture = join(run, 'fixture');
  const suite = join(run, 'suite.cjs');
  const profile = join(run, 'user');
  await cp(join(repository, 'fixtures', 'traditional'), fixture, {
    recursive: true,
  });
  await writeFile(
    join(fixture, 'unsupported.txt'),
    'Synthetic unsupported file.',
  );
  await mkdir(join(profile, 'User'), {recursive: true});
  await writeFile(
    join(profile, 'User', 'settings.json'),
    JSON.stringify({
      'telemetry.telemetryLevel': 'off',
      'update.mode': 'none',
      'workbench.startupEditor': 'none',
      'extensions.autoCheckUpdates': false,
    }),
  );
  await build({
    absWorkingDir: extension,
    entryPoints: ['test/suite.ts'],
    outfile: suite,
    bundle: true,
    conditions: ['development'],
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['vscode'],
  });
  await runTests({
    extensionDevelopmentPath: extension,
    extensionTestsPath: suite,
    cachePath: cache,
    extensionTestsEnv: {
      ELECTRON_RUN_AS_NODE: undefined,
      VSCODE_IPC_HOOK: undefined,
    },
    version: env.REPOATLAS_VSCODE_VERSION || '1.105.1',
    ...(env.REPOATLAS_VSCODE_EXECUTABLE && {
      vscodeExecutablePath: env.REPOATLAS_VSCODE_EXECUTABLE,
    }),
    launchArgs: [
      fixture,
      '--disable-extensions',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-workspace-trust',
      '--user-data-dir',
      profile,
      '--extensions-dir',
      join(run, 'extensions'),
    ],
  });
} finally {
  await rm(run, {recursive: true, force: true});
}
