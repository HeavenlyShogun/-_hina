import { expect, test } from '@playwright/test';
import { enterWorkspace } from './helpers/enterWorkspace.js';

function buildSampleSlimJsonBuffer(title, notePitch = 60) {
  const payload = {
    version: '3.2-ultra-slim',
    columns: ['startTick', 'durationTicks', 'note', 'velocity', 'trackId'],
    meta: { title, displayTitle: title, sourceType: 'json' },
    transport: { bpm: 120, timeSigNum: 4, timeSigDen: 4, resolution: 480 },
    tracks: [['Piano', 0, 'piano', 0, null, 0, []]],
    notes: [
      [0, 240, notePitch, 0.85, 0],
      [240, 240, notePitch + 4, 0.85, 0],
      [480, 240, notePitch + 7, 0.85, 0],
    ],
  };
  return Buffer.from(JSON.stringify(payload), 'utf-8');
}

test('supports batch score conversion with multi-select and batch export actions', async ({ page }) => {
  await enterWorkspace(page);

  await page.getByRole('tab', { name: '匯入匯出' }).click();
  const converter = page.locator('#converter');
  await expect(converter).toBeVisible();

  const fileInput = converter.locator('input[type="file"]');
  await fileInput.setInputFiles([
    {
      name: 'batch-alpha.json',
      mimeType: 'application/json',
      buffer: buildSampleSlimJsonBuffer('Batch Alpha', 60),
    },
    {
      name: 'batch-beta.json',
      mimeType: 'application/json',
      buffer: buildSampleSlimJsonBuffer('Batch Beta', 64),
    },
  ]);

  await expect(converter.getByText('Batch Alpha', { exact: true })).toBeVisible();
  await expect(converter.getByText('Batch Beta', { exact: true })).toBeVisible();
  await expect(converter.getByRole('button', { name: '批量匯出 MIDI' })).toBeEnabled();
  await expect(converter.getByRole('button', { name: '批量匯出 ESP32' })).toBeEnabled();
  await expect(converter.getByRole('button', { name: '批量匯出 JSON' })).toBeEnabled();

  await converter.getByRole('button', { name: '載入', exact: true }).first().click();
  await expect(converter.getByText('已載入：Batch Alpha')).toBeVisible();
});
