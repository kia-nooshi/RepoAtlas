import {expect, test} from '@playwright/test';

test('imports a pinned repository and explores its persisted architecture', async ({
  page,
}) => {
  await page.goto('/');
  const url = page.getByLabel('GitHub repository URL');
  await url.fill('https://example.com/demo/repo');
  await page.getByRole('button', {name: 'Check repository'}).click();
  await expect(page.getByRole('alert')).toContainText('Enter a repository URL');

  await url.fill('https://github.com/demo/repo');
  await page.getByRole('button', {name: 'Check repository'}).click();
  await expect(page.getByText('a1a1a1a1a1a1', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Start analysis'}).click();

  const job = page.getByRole('region', {name: 'Analysis progress'});
  await expect(job.locator('.job-state')).toHaveText('Completed');
  await job.getByRole('button', {name: 'Open analysis'}).click();
  await expect(page.getByRole('heading', {name: 'demo/repo'})).toBeVisible();
  await expect(
    page.getByRole('heading', {name: 'Language distribution'}),
  ).toBeVisible();
  await expect(
    page.getByText('Analysis duration', {exact: true}),
  ).toBeVisible();
  await expect(page.getByRole('link', {name: /^(a1){20}$/})).toHaveAttribute(
    'href',
    /github\.com\/demo\/repo\/commit\//,
  );

  const navigation = page.getByRole('navigation', {
    name: 'Dashboard navigation',
  });
  await navigation.getByRole('button', {name: 'Architecture explorer'}).click();
  await expect(
    page.getByRole('img', {name: 'Repository dependency graph'}),
  ).toBeVisible();
  await expect(page.locator('.graph-viewport canvas').first()).toBeVisible();
  const browser = page.getByRole('region', {
    name: 'File and directory navigation',
  });
  await browser.getByText('Directory groups', {exact: true}).click();
  const group = browser.locator('details').getByRole('button', {name: /src/});
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'false');

  await browser.getByLabel('Search files or modules').fill('helper');
  const match = browser.getByRole('button', {name: 'src/helper.ts'});
  await match.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('img', {name: 'Focused dependency graph'}),
  ).toBeVisible();
  const inspector = page.getByRole('region', {name: 'File inspector'});
  await expect(
    inspector.getByRole('heading', {name: 'src/helper.ts'}),
  ).toBeVisible();
  await expect(
    inspector
      .getByRole('region', {name: 'Direct imports'})
      .getByRole('button', {name: 'src/index.ts'}),
  ).toBeVisible();
  await expect(
    inspector
      .getByRole('region', {name: 'Direct imports'})
      .getByRole('link', {name: /View source at src\/helper.ts:/}),
  ).toHaveAttribute('href', /blob\/.*\/src\/helper.ts#L1/);
  await inspector.getByRole('button', {name: 'Analyze impact'}).click();
  await expect(
    page.getByRole('img', {name: 'Reverse dependency graph'}),
  ).toBeVisible();
  await expect(
    page.getByText('1 direct dependent', {exact: true}),
  ).toBeVisible();
  await expect(
    page.getByText(/Static dependency paths indicate potential impact/),
  ).toBeVisible();

  await navigation.getByRole('button', {name: 'Architecture health'}).click();
  const cycles = page.getByRole('region', {name: 'Dependency cycles'});
  await cycles.getByRole('button', {name: 'Show cycle in graph'}).click();
  await expect(
    page.getByRole('img', {name: 'Dependency cycle graph'}),
  ).toBeVisible();
  await expect(page.getByText('2 cycle members', {exact: true})).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('img', {name: 'Dependency cycle graph'}),
  ).toBeVisible();

  await page.getByRole('button', {name: 'Back to overview'}).click();
  await expect(
    page.getByRole('heading', {name: 'Architecture findings'}),
  ).toBeVisible();
  await navigation.getByRole('button', {name: 'Repository library'}).click();
  await page.getByRole('button', {name: 'Open analysis for demo/repo'}).click();
  await expect(
    page.getByRole('heading', {name: 'Language distribution'}),
  ).toBeVisible();
  await page.getByText('Analysis history', {exact: true}).click();
  await expect(page.getByText('Current snapshot', {exact: true})).toBeVisible();
  const handoff = new URLSearchParams({
    repository: 'https://github.com/demo/repo',
    revision: 'a1'.repeat(20),
  });
  await page.goto('/?' + handoff);
  await expect(page.getByRole('heading', {name: 'demo/repo'})).toBeVisible();
  await expect(
    page.getByRole('heading', {name: 'Language distribution'}),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get('analysis')).toBeTruthy();
  await page.setViewportSize({width: 390, height: 844});
  await expect(page.getByRole('heading', {name: 'demo/repo'})).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test('shows a failed state and its safe error for an incomplete download', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('GitHub repository URL')
    .fill('https://github.com/demo/broken');
  await page.getByRole('button', {name: 'Check repository'}).click();
  await page.getByRole('button', {name: 'Start analysis'}).click();
  const job = page.getByRole('region', {name: 'Analysis progress'});
  await expect(job.getByText('Failed', {exact: true})).toBeVisible();
  await expect(job.getByRole('alert')).toContainText(
    'incomplete source archive',
  );
});
