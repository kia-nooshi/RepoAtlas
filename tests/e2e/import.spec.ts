import {expect, test} from '@playwright/test';

test('validates a repository URL, imports the pinned commit, and reopens the stored graph', async ({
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
  await expect(
    page.getByRole('heading', {name: 'Stored dependency graph'}),
  ).toBeVisible();
  await expect(
    page.getByRole('img', {
      name: 'Dependency graph with 2 files and 2 dependencies',
    }),
  ).toBeVisible();
  await expect(page.locator('.graph-viewport canvas').first()).toBeVisible();
  await expect(
    page.getByRole('button', {name: /demo\/repo.*2 files/}),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole('heading', {name: 'Stored dependency graph'}),
  ).toBeVisible();
  await page.getByLabel('Filter file paths').fill('helper');
  await expect(
    page.getByRole('img', {
      name: 'Dependency graph with 1 file and 0 dependencies',
    }),
  ).toBeVisible();
  await page
    .getByText('Findings · 1 diagnostic · 1 cycle', {exact: true})
    .click();
  await expect(
    page.getByText('Could not resolve ./missing within the repository.', {
      exact: false,
    }),
  ).toBeVisible();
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
