import { expect, test } from '@playwright/test';

test('opens directly into the 3-tab workspace without blocking errors', async ({ page }) => {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.stack || error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.goto('/');

  await expect(page.getByRole('tab', { name: '演奏台' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('section[aria-label="主播放控制列"]')).toBeVisible();
  await expect(page.locator('#lyre-keyboard')).toBeVisible();
  await expect(page.locator('.lyre-key-button')).toHaveCount(21);
  await expect(page.locator('#rhythm-controls')).toBeVisible();

  await page.getByRole('tab', { name: '匯入匯出' }).click();
  await expect(page.locator('#converter')).toBeVisible();
  await expect(page.locator('#export-hub')).toBeVisible();

  await page.getByRole('tab', { name: '雲端曲庫' }).click();
  await expect(page.locator('#workspace-panel-cloud')).toBeVisible();
  await expect(page.locator('#cloud-library-panel')).toBeVisible();
  await expect(page.getByLabel('搜尋已載入曲目名稱')).toBeVisible();

  expect({ pageErrors, consoleErrors }).toEqual({ pageErrors: [], consoleErrors: [] });
});
