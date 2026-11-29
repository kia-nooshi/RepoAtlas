import {expect, test} from '@playwright/test';

test('renders the repository library and reaches the API through Vite', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/RepoAtlas/);
  await expect(
    page.getByRole('heading', {name: 'Repository library'}),
  ).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('API online');
  await expect(
    page.getByRole('heading', {name: 'Repositories', exact: true}),
  ).toBeVisible();
  await page
    .getByRole('button', {name: 'Import repository', exact: true})
    .click();
  await expect(page.getByLabel('GitHub repository URL')).toBeFocused();
});

test('allows retrying a failed health check', async ({page}) => {
  await page.route('**/api/health', (route) => route.fulfill({status: 503}));
  await page.goto('/');
  await expect(page.getByRole('status')).toHaveText('API unavailable');
  await page.unroute('**/api/health');
  await page.getByRole('button', {name: 'Retry'}).click();
  await expect(page.getByRole('status')).toHaveText('API online');
});
