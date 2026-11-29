import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {execPath} from 'node:process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {expect, test} from '@playwright/test';
import type {AnalysisGraph} from '../../packages/graph/src/index.ts';

const graph: AnalysisGraph = {
  schemaVersion: 1,
  files: [
    {id: 'main.ts', path: 'main.ts', language: 'typescript'},
    {id: 'helper.ts', path: 'helper.ts', language: 'typescript'},
  ],
  entities: [],
  diagnostics: [],
  edges: [
    {
      category: 'dependency',
      kind: 'import',
      status: 'resolved',
      sourceId: 'main.ts',
      targetId: 'helper.ts',
      reference: './helper',
      location: {line: 2, column: 5},
    },
  ],
};

const assets = new URL('../../apps/vscode/dist/webview/', import.meta.url);

test.beforeAll(async () => {
  await promisify(execFile)(execPath, [
    fileURLToPath(
      new URL('../../apps/vscode/scripts/build.mjs', import.meta.url),
    ),
  ]);
});

test('the VS Code graph renders with a CSP and requests source navigation', async ({
  page,
}) => {
  const messages: unknown[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('recordRequest', (request: unknown) =>
    messages.push(request),
  );
  await page.addInitScript(
    (state) => {
      Object.assign(window, {
        acquireVsCodeApi: () => ({
          postMessage: (request: {type: string}) => {
            if (request.type === 'ready')
              window.postMessage({type: 'state', state}, '*');
            void (
              window as unknown as {
                recordRequest(value: unknown): Promise<void>;
              }
            ).recordRequest(request);
          },
        }),
      });
    },
    {
      name: '<Synthetic fixture>',
      status: 'ready',
      revision: 7,
      graph,
      selected: undefined,
      stale: false,
    },
  );
  await page.route('https://repoatlas-webview.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/graph.js' || path === '/graph.css') {
      await route.fulfill({
        contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript',
        body: await readFile(new URL(path.slice(1), assets)),
      });
      return;
    }
    if (path !== '/') {
      await route.fulfill({status: 404});
      return;
    }
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'nonce-fixture';">
      <link rel="stylesheet" href="/graph.css">
      <div id="root"></div>
      <script nonce="fixture" defer src="/graph.js"></script>`,
    });
  });
  await page.goto('https://repoatlas-webview.test/');
  await expect(
    page.getByRole('heading', {name: '<Synthetic fixture>'}),
  ).toBeVisible();
  await expect(
    page
      .getByRole('img', {name: 'Directed workspace dependency graph'})
      .locator('canvas')
      .first(),
  ).toBeVisible();
  await page.getByRole('button', {name: 'Zoom in'}).click();
  await page.getByRole('searchbox').fill('main');
  await page.getByRole('button', {name: 'main.ts', exact: true}).click();
  await page.getByRole('button', {name: 'Open source'}).click();
  await page.getByText('Dependencies (1)', {exact: true}).click();
  await page.getByRole('button', {name: 'main.ts:2'}).click();
  await expect
    .poll(() => messages)
    .toEqual([
      {type: 'ready'},
      {type: 'openFile', id: 'main.ts', revision: 7},
      {type: 'revealEdge', index: 0, revision: 7},
    ]);
  expect(errors).toEqual([]);
});
