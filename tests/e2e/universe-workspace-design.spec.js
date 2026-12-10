import { expect, test } from '@playwright/test';
import { enterWorkspace } from './helpers/enterWorkspace.js';

test('keeps a shared Universe shell with distinct workspace identities', async ({ page }) => {
  await enterWorkspace(page);

  const readTheme = async (selector) => page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      accent: style.getPropertyValue('--workspace-accent').trim(),
      panelRadius: style.getPropertyValue('--universe-panel-radius').trim(),
    };
  });

  const stageTheme = await readTheme('.universe-stage-workspace');

  await page.getByRole('tab', { name: '匯入匯出' }).click();
  await expect(page.locator('#converter')).toBeVisible();
  await expect(page.locator('#workspace-panel-io .workspace-identity')).toBeVisible();
  const dataHubTheme = await readTheme('.universe-data-hub');

  await page.getByRole('tab', { name: '雲端曲庫' }).click();
  await expect(page.locator('#cloud-library-panel')).toBeVisible();
  await expect(page.locator('#workspace-panel-cloud .workspace-identity')).toBeVisible();
  const archiveTheme = await readTheme('.universe-archive-workspace');

  expect(stageTheme.accent).toBe('#63e7f5');
  expect(dataHubTheme.accent).toBe('#55d6f0');
  expect(archiveTheme.accent).toBe('#a78bfa');

  expect(new Set([
    stageTheme.accent,
    dataHubTheme.accent,
    archiveTheme.accent,
  ]).size).toBe(3);

  expect([
    stageTheme.panelRadius,
    dataHubTheme.panelRadius,
    archiveTheme.panelRadius,
  ]).toEqual(['1.35rem', '1.35rem', '1.35rem']);
});
