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
  await expect(page.locator('#editor textarea')).toHaveValue(/surges_slim/);

  await page.getByRole('button', { name: 'Soft Lead' }).click();
  await page.locator('#lyre-keyboard').getByRole('button', { name: '播放' }).click();

  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect.poll(async () => (
    Number(await page.locator('[aria-label="Seek playback timeline"]').getAttribute('aria-valuenow')) || 0
  ), { timeout: 8000 }).toBeGreaterThan(0);
  await expect(page.locator('.blend-toggle input')).toBeDisabled();
  await expect(page.locator('.instrument-btn').first()).toBeDisabled();
});

test('keeps workspace navigation aligned with score sections and supports tab keys', async ({ page }) => {
  await enterWorkspace(page);

  const sectionOrder = await page.locator('#rhythm-controls, #playlist-manager, #editor, #library-and-import')
    .evaluateAll((sections) => sections.map((section) => section.id));
  expect(sectionOrder).toEqual(['rhythm-controls', 'playlist-manager', 'editor', 'library-and-import']);

  await page.getByRole('navigation', { name: 'Workspace quick navigation' })
    .getByRole('button', { name: /^譜面編輯/ })
    .click();
  await expect(page.locator('#editor')).toBeInViewport();

  const libraryTab = page.getByRole('tab', { name: '內建曲庫' });
  const converterTab = page.getByRole('tab', { name: '檔案轉檔' });
  await libraryTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(converterTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#converter')).toBeVisible();
});
