import { expect } from '@playwright/test';

/**
 * Navigates to the app root, verifies WelcomeGate renders, clicks the primary
 * entry CTA, and waits until the interactive lyre workspace is mounted.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ url?: string }} [options]
 */
export async function enterWorkspace(page, { url = '/' } = {}) {
  await page.goto(url);

  const entryButton = page.getByRole('button', { name: '進入音樂宇宙' });
  await expect(page.getByRole('heading', { name: /讓每一段旋律/ })).toBeVisible();
  await expect(entryButton).toBeVisible();
  await entryButton.click();

  await expect(page.locator('#lyre-keyboard')).toBeVisible();
  await expect(page.locator('.lyre-key-button')).toHaveCount(21);
}
