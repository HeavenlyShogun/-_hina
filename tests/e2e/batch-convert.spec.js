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

  // Verify per-item custom export filename in batch queue
  const alphaRenameInput = converter.getByLabel('匯出檔名 Batch Alpha');
  await alphaRenameInput.fill('custom_alpha');
  const [batchEsp32Download] = await Promise.all([
    page.waitForEvent('download'),
    converter.getByRole('button', { name: '下載 ESP32 Batch Alpha' }).click(),
  ]);
  expect(batchEsp32Download.suggestedFilename()).toBe('custom_alpha.txt');

  await converter.getByRole('button', { name: '載入', exact: true }).first().click();
  await expect(converter.getByText('已載入：Batch Alpha')).toBeVisible();

  // Verify independent export filename, 3-format previews, and ESP32 boot.txt shortcut
  const exportHub = page.locator('#export-hub');
  const exportNameInput = exportHub.getByLabel('自訂匯出檔名');
  await exportNameInput.fill('my_stage_song');

  const previewStrip = exportHub.locator('[aria-label="三格式匯出檔名預覽"]');
  await expect(previewStrip).toContainText('MIDI：my_stage_song.mid');
  await expect(previewStrip).toContainText('ESP32：my_stage_song.txt');
  await expect(previewStrip).toContainText('JSON：my_stage_song.json');

  const [midiDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportHub.getByRole('button', { name: /匯出 MIDI（my_stage_song\.mid）/ }).click(),
  ]);
  expect(midiDownload.suggestedFilename()).toBe('my_stage_song.mid');

  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportHub.getByRole('button', { name: /下載 JSON 譜面備份（my_stage_song\.json）/ }).click(),
  ]);
  expect(jsonDownload.suggestedFilename()).toBe('my_stage_song.json');

  // Toggle ESP32 boot.txt shortcut and verify download filename
  await exportHub.getByRole('button', { name: '設為開機音效 boot.txt' }).click();
  await expect(previewStrip).toContainText('ESP32：boot.txt');
  await expect(previewStrip).toContainText('MIDI：my_stage_song.mid');

  const [bootDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportHub.getByRole('button', { name: /匯出 ESP32 譜面（boot\.txt）/ }).click(),
  ]);
  expect(bootDownload.suggestedFilename()).toBe('boot.txt');
});
