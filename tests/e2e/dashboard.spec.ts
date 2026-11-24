import {expect, test} from '@playwright/test';

test('renders the dashboard and reaches the real API through Vite', async ({
  page,
}) => {
  await page.goto('/');

  await expect(page).toHaveTitle(/RepoAtlas/);
  await expect(
    page.getByRole('heading', {name: 'Dependency explorer'}),
  ).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('API online');
  await expect(
    page.getByRole('img', {name: 'Example graph with 5 files and 5 imports'}),
  ).toBeVisible();
  await expect(page.locator('.graph-viewport canvas').first()).toBeVisible();
  await page.getByRole('button', {name: 'Fit graph'}).click();
  await page.getByText('5 files · 5 imports', {exact: true}).click();
  await expect(
    page.getByText('src/index.ts imports src/router.ts'),
  ).toBeVisible();
});

test('allows retrying a failed health check', async ({page}) => {
  await page.route('**/api/health', (route) => route.fulfill({status: 503}));
  await page.goto('/');

  await expect(page.getByRole('status')).toHaveText('API unavailable');
  await page.unroute('**/api/health');
  await page.getByRole('button', {name: 'Retry'}).click();
  await expect(page.getByRole('status')).toHaveText('API online');
});
