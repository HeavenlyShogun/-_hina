import { expect, test } from '@playwright/test';
import { enterWorkspace } from './helpers/enterWorkspace.js';

test('keeps rhythm controls responsive and locks instrument changes during playback', async ({ page }) => {
  await enterWorkspace(page);

  await expect(page.locator('.instrument-btn').first()).toBeVisible();

  const beatGridSelect = page.locator('#rhythm-controls').getByLabel('Beat Grid');
  const bpmSlider = page.locator('#rhythm-controls').getByRole('slider', { name: 'BPM', exact: true });

  for (const value of ['4', '8', '16', '32', '12', '24', '16']) {
    await beatGridSelect.selectOption(value);
  }

  for (const value of [20, 300, 42.5, 260, 90]) {
    await bpmSlider.fill(String(value));
  }

  await expect(beatGridSelect).toHaveValue('16');
  await expect(bpmSlider).toHaveValue('90');
  await expect(page.locator('#lyre-keyboard')).toBeVisible();

  await page.getByRole('button', { name: 'Soft Lead' }).click();
  await page.locator('#lyre-keyboard').getByRole('button', { name: '播放' }).click();

  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect.poll(async () => (
    Number(await page.locator('[aria-label="Seek playback timeline"]').getAttribute('aria-valuenow')) || 0
  ), { timeout: 8000 }).toBeGreaterThan(0);
  await expect(page.locator('.blend-toggle input')).toBeDisabled();
  await expect(page.locator('.instrument-btn').first()).toBeDisabled();
});

test('supports keyboard tab navigation across Stage, Import/Export, and Cloud & Editor', async ({ page }) => {
  await enterWorkspace(page);

  const stageTab = page.getByRole('tab', { name: '演奏台' });
  const ioTab = page.getByRole('tab', { name: '匯入匯出' });
  const cloudTab = page.getByRole('tab', { name: '雲端與編輯' });

  await stageTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(ioTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#converter')).toBeVisible();
  await expect(page.locator('#export-hub')).toBeVisible();

  await page.keyboard.press('ArrowRight');
  await expect(cloudTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#editor textarea')).toHaveValue(/surges_slim/);
});
