import { expect } from '@playwright/test';

/**
 * Navigates to the app root and waits until the direct-entry 3-tab
 * Universe Music Studio workspace is mounted.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ url?: string }} [options]
 */
export async function enterWorkspace(page, { url = '/' } = {}) {
  await page.goto(url);

  await expect(page.getByRole('tab', { name: '演奏台' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '匯入匯出' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '雲端曲庫' })).toBeVisible();
  await expect(page.locator('#lyre-keyboard')).toBeVisible();
  await expect(page.locator('.lyre-key-button')).toHaveCount(21);
}
