import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {execPath, env} from 'node:process';
import {fileURLToPath} from 'node:url';

import {chromium, expect, test} from '@playwright/test';
import type {BrowserContext, Page} from '@playwright/test';

import {
  featureRevision,
  fixtureGitHub,
  revision,
} from '../../packages/github/test/fixture.ts';

const extension = fileURLToPath(
  new URL('../../apps/chrome-extension/dist', import.meta.url),
);
const key = 'a'.repeat(64);
const repositoryUrl = 'https://github.com/demo/repo';

async function startApi(id: string) {
  const child = spawn(
    execPath,
    ['--conditions=development', 'apps/api/test/fixture-server.ts'],
    {
      env: {
        ...env,
        REPOATLAS_DATABASE_PATH: ':memory:',
        REPOATLAS_TEST_EPHEMERAL_PORT: '1',
        REPOATLAS_CHROME_EXTENSION_ID: id,
        REPOATLAS_CHROME_PAIRING_KEY: key,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  const stopped = once(child, 'close');
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let output = '';
      const timeout = setTimeout(
        () => reject(new Error('The fixture API did not start.')),
        10_000,
      );
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        const match = /FIXTURE_API_URL=(http:\/\/127\.0\.0\.1:\d+)/.exec(
          output,
        );
        if (!match) return;
        clearTimeout(timeout);
        resolve(match[1]!);
      });
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      void stopped.then(() => {
        clearTimeout(timeout);
        reject(new Error('The fixture API exited.'));
      });
    });
    return {
      url,
      async stop() {
        child.kill('SIGTERM');
        await stopped;
      },
    };
  } catch (error) {
    child.kill('SIGTERM');
    await stopped;
    throw error;
  }
}

async function mockGitHub(context: BrowserContext) {
  await context.route('https://github.com/**', async (route) => {
    const privateTag = route.request().url().includes('/secret/')
      ? '<meta name="octolytics-dimension-repository_public" content="false">'
      : '';
    await route.fulfill({
      contentType: 'text/html',
      body:
        '<!doctype html>' +
        privateTag +
        '<main>GitHub synthetic repository</main>',
    });
  });
  const {fetcher} = fixtureGitHub(new Uint8Array());
  await context.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const headers = await request.allHeaders();
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();

    const path = new URL(request.url()).pathname;
    const response =
      path === '/repos/demo/secret'
        ? Response.json({private: true})
        : path === '/repos/demo/limited'
          ? new Response(null, {status: 429, headers: {'retry-after': '24'}})
          : await fetcher(request.url());
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    });
  });
}

async function surface(
  context: BrowserContext,
  extensionOrigin: string,
  name: 'popup' | 'panel' | 'options',
) {
  const page = await context.newPage();
  if (name !== 'options') {
    // Chrome renders the production view in a browser-owned surface. Keep the
    // fixture's GitHub tab selected while testing the same view as a normal tab.
    await page.addInitScript((origin) => {
      if (location.origin !== origin) return;
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = ((params: Parameters<typeof chrome.tabs.query>[0]) =>
        query(
          params.active
            ? {url: 'https://github.com/*', currentWindow: true}
            : params,
        )) as typeof chrome.tabs.query;
    }, extensionOrigin);
  }
  await page.goto(extensionOrigin + '/' + name + '.html');
  return page;
}

test('loads the packaged extension, pairs, analyzes and inspects a public repository', async () => {
  const info = test.info();
  const context = await chromium.launchPersistentContext(
    info.outputPath('profile'),
    {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + extension,
        '--load-extension=' + extension,
        '--host-resolver-rules=MAP api.github.com ~NOTFOUND',
      ],
    },
  );
  let api: Awaited<ReturnType<typeof startApi>> | undefined;
  try {
    await mockGitHub(context);
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const extensionId = new URL(worker.url()).hostname;
    const origin = 'chrome-extension://' + extensionId;
    const permissions = await worker.evaluate(() =>
      chrome.permissions.getAll(),
    );
    expect(permissions.permissions?.sort()).toEqual(['sidePanel', 'storage']);
    expect(permissions.origins?.sort()).toEqual([
      'https://api.github.com/*',
      'https://github.com/*',
      'https://github.com/*/*',
    ]);

    const github = await context.newPage();
    await github.goto(repositoryUrl);
    const control = github.getByRole('button', {
      name: 'Open RepoAtlas for demo/repo',
    });
    await expect(control).toHaveCount(1);
    await github.evaluate(() => {
      history.pushState({}, '', '/demo/repo/blob/main/src/index.ts');
      document.dispatchEvent(new Event('turbo:load'));
      document.dispatchEvent(new Event('turbo:load'));
    });
    await expect(control).toHaveCount(1);
    await github.evaluate(() => {
      history.pushState({}, '', '/demo/repo/issues');
      document.dispatchEvent(new Event('turbo:load'));
    });
    await expect(control).toHaveCount(0);
    await github.evaluate(() => {
      history.pushState({}, '', '/demo/repo/blob/main/src/index.ts');
      document.dispatchEvent(new Event('turbo:load'));
    });
    await expect(control).toHaveCount(1);
    interface NativePanelState {
      repoatlasOpenedPanel?: string;
    }
    await worker.evaluate(() => {
      const state = globalThis as NativePanelState;
      chrome.sidePanel.onOpened.addListener(({path}) => {
        state.repoatlasOpenedPanel = path;
      });
    });
    await control.click();
    await expect
      .poll(() =>
        worker.evaluate(
          () => (globalThis as NativePanelState).repoatlasOpenedPanel,
        ),
      )
      .toBe('/panel.html');
    const popup = await surface(context, origin, 'popup');
    await expect(popup.getByRole('heading', {name: 'demo/repo'})).toBeVisible();
    await expect(popup.getByText('Synthetic dependency fixture')).toBeVisible();
    await expect(popup.getByText('Current path')).toContainText('src/index.ts');
    await expect(
      popup.getByRole('button', {name: 'Analyze Repository'}),
    ).toBeDisabled();
    await popup.getByRole('button', {name: 'Browse branches'}).click();
    await expect(
      popup.getByLabel('Available branches').locator('option'),
    ).toHaveText(['Select a branch', 'main', 'feature/ref']);
    await popup.close();

    api = await startApi(extensionId);
    const options = await surface(context, origin, 'options');
    await options.getByLabel('Local API address').fill(api.url);
    await options.getByLabel('Local pairing key').fill(key);
    await options.getByRole('button', {name: 'Save settings'}).click();
    await expect(options.getByRole('status')).toHaveText(
      'Settings saved. Local API connected.',
      {timeout: 8_000},
    );

    const panel = await surface(context, origin, 'panel');
    await expect(panel.getByRole('heading', {name: 'demo/repo'})).toBeVisible();
    await panel.getByRole('button', {name: 'Analyze Repository'}).click();
    await expect(
      panel.getByRole('button', {name: 'Cancel analysis'}),
    ).toBeVisible();
    await panel.getByRole('button', {name: 'Cancel analysis'}).click();
    await expect(panel.locator('.job-state')).toHaveText('Cancelled');

    await panel.getByRole('button', {name: 'Browse branches'}).click();
    await panel.getByLabel('Available branches').selectOption('feature/ref');
    await panel.getByRole('button', {name: 'Analyze Repository'}).click();
    await expect(panel.locator('.job-state')).toHaveText('Completed', {
      timeout: 12_000,
    });
    await expect(
      panel.getByText('Analyzed files', {exact: true}),
    ).toBeVisible();
    await panel.getByRole('button', {name: 'Explorer', exact: true}).click();
    await expect(panel.locator('.graph-viewport canvas').first()).toBeVisible();
    await expect(
      panel.getByRole('heading', {name: 'File inspector'}),
    ).toBeVisible();
    const source = panel.getByRole('link', {name: 'Open on GitHub'});
    await expect(source).toHaveAttribute(
      'href',
      repositoryUrl + '/blob/' + featureRevision + '/src/index.ts',
    );
    const openedSource = context.waitForEvent('page');
    await source.click();
    const githubSource = await openedSource;
    await githubSource.waitForURL(
      repositoryUrl + '/blob/' + featureRevision + '/src/index.ts',
    );
    await githubSource.close();
    await panel.getByRole('button', {name: 'Analyze impact'}).click();
    await panel
      .getByRole('button', {name: 'Show dependency path'})
      .first()
      .click();
    await expect(
      panel.getByRole('heading', {name: 'Shortest dependency path'}),
    ).toBeVisible();
    await panel.getByRole('button', {name: 'Health', exact: true}).click();
    await expect(
      panel.getByRole('heading', {name: 'Dependency cycles'}),
    ).toBeVisible();

    const openedDashboard = context.waitForEvent('page');
    await context.route('http://127.0.0.1:5173/**', (route) =>
      route.fulfill({body: 'Synthetic dashboard handoff'}),
    );
    await panel.getByRole('button', {name: 'Open Full Dashboard'}).click();
    const dashboard = await openedDashboard;
    await dashboard.waitForURL(
      (url) => url.searchParams.get('revision') === featureRevision,
    );
    expect(new URL(dashboard.url()).searchParams.get('repository')).toBe(
      repositoryUrl,
    );
    await dashboard.close();

    await panel.getByLabel('Revision type').selectOption('commit');
    await panel.getByLabel('Commit SHA').fill(featureRevision);
    await panel.getByRole('button', {name: 'Analyze Repository'}).click();
    await expect(
      panel.getByText('A stored analysis already covers this commit.'),
    ).toBeVisible();

    await options.getByLabel('Show the RepoAtlas button on GitHub').uncheck();
    await options.getByRole('button', {name: 'Save settings'}).click();
    await expect(control).toHaveCount(0);
    await options.getByRole('button', {name: 'Clear cache'}).click();
    await expect(options.getByRole('status')).toContainText(
      'Extension cache cleared',
    );

    await github.goto('https://github.com/demo/broken/commit/' + revision);
    await panel.reload();
    await expect(panel.getByLabel('Commit SHA')).toHaveValue(revision);
    await panel.getByRole('button', {name: 'Analyze Repository'}).click();
    await expect(panel.locator('.job-state')).toHaveText('Failed', {
      timeout: 12_000,
    });

    async function seePublicError(page: Page, name: string, message: RegExp) {
      await github.goto('https://github.com/demo/' + name);
      await page.reload();
      await expect(page.getByRole('alert')).toHaveText(message);
      await expect(
        page.getByRole('button', {name: 'Analyze Repository'}),
      ).toHaveCount(0);
    }
    await seePublicError(panel, 'secret', /public repository/);
    await seePublicError(panel, 'unavailable', /public repository/);
    await seePublicError(panel, 'limited', /Retry after 24 seconds/);
  } finally {
    await context.close();
    await api?.stop();
  }
});
