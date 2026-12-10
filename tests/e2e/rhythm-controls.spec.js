import { expect, test } from '@playwright/test';
import { enterWorkspace } from './helpers/enterWorkspace.js';

test('keeps rhythm controls responsive and locks instrument changes during playback', async ({ page }) => {
  await enterWorkspace(page);

  await expect(page.locator('.instrument-btn').first()).toBeVisible();

  // Expand the collapsed "進階演奏設定" panel to access BPM and time signature controls
  const advancedPanel = page.locator('details.universe-advanced-panel');
  await advancedPanel.locator('> summary').click();

  const timeSigNumSelect = page.locator('#rhythm-controls').getByLabel('Time signature numerator');
  const bpmSlider = page.locator('#rhythm-controls').getByRole('slider', { name: 'BPM', exact: true });

  await expect(timeSigNumSelect).toBeVisible();
  await expect(bpmSlider).toBeVisible();

  for (const value of ['3', '4', '6', '4']) {
    await timeSigNumSelect.selectOption(value);
  }

  for (const value of [20, 300, 42.5, 260, 90]) {
    await bpmSlider.fill(String(value));
  }

  await expect(timeSigNumSelect).toHaveValue('4');
  await expect(bpmSlider).toHaveValue('90');
  await expect(page.locator('#lyre-keyboard')).toBeVisible();

  await page.getByRole('button', { name: 'Soft Lead' }).click();

  const transport = page.locator('section[aria-label="主播放控制列"]');
  await transport.getByRole('button', { name: '播放', exact: true }).click();

  await expect(transport.getByRole('button', { name: '暫停', exact: true })).toBeVisible();
  const timeline = transport.locator('input[aria-label="播放進度條"]');
  await expect.poll(async () => Number(await timeline.inputValue()) || 0, {
    timeout: 8000,
  }).toBeGreaterThan(0);

  await expect(page.locator('.blend-toggle input')).toBeDisabled();
  await expect(page.locator('.instrument-btn').first()).toBeDisabled();
});

test('supports keyboard tab navigation across Stage, Import/Export, and Cloud Archive', async ({ page }) => {
  await enterWorkspace(page);

  const stageTab = page.getByRole('tab', { name: '演奏台' });
  const ioTab = page.getByRole('tab', { name: '匯入匯出' });
  const cloudTab = page.getByRole('tab', { name: '雲端曲庫' });

  await stageTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(ioTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#converter')).toBeVisible();
  await expect(page.locator('#export-hub')).toBeVisible();

  await page.keyboard.press('ArrowRight');
  await expect(cloudTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#workspace-panel-cloud')).toBeVisible();
  await expect(page.locator('#cloud-library-panel')).toBeVisible();
});
