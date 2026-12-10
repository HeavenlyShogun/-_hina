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


test('reflows workspaces cleanly across desktop, laptop, tablet, and phone widths', async ({ page }) => {
  await enterWorkspace(page);

  const viewportWidths = [1440, 1024, 768, 390];

  const expectNoHorizontalOverflow = async (workspaceName) => {
    const dimensions = await page.evaluate(() => {
      const viewport = window.innerWidth;
      const overflowingElements = Array.from(document.body.querySelectorAll('*'))
        .map((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            tag: element.tagName.toLowerCase(),
            id: element.id,
            className: typeof element.className === 'string' ? element.className.slice(0, 110) : '',
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            overflowX: style.overflowX,
          };
        })
        .filter((item) => item.width > 0 && item.right > viewport + 1)
        .sort((a, b) => b.right - a.right)
        .slice(0, 12);

      return {
        viewport,
        document: Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth,
        ),
        overflowingElements,
      };
    });

    expect(
      dimensions.document,
      `${workspaceName} should not overflow horizontally at ${dimensions.viewport}px. Offenders: ${JSON.stringify(dimensions.overflowingElements)}`,
    ).toBeLessThanOrEqual(dimensions.viewport + 1);
  };

  const expectColumns = async (firstSelector, secondSelector, shouldStack, label) => {
    const [first, second] = await Promise.all([
      page.locator(firstSelector).boundingBox(),
      page.locator(secondSelector).boundingBox(),
    ]);

    expect(first, `${label}: first panel should be measurable`).not.toBeNull();
    expect(second, `${label}: second panel should be measurable`).not.toBeNull();

    if (shouldStack) {
      expect(second.y, `${label}: panels should stack vertically`)
        .toBeGreaterThanOrEqual(first.y + first.height - 1);
    } else {
      expect(second.x, `${label}: panels should sit side by side`)
        .toBeGreaterThanOrEqual(first.x + first.width - 1);
    }
  };

  for (const width of viewportWidths) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(page.locator('.universe-stage-workspace')).toBeVisible();
    await expectNoHorizontalOverflow('Cosmic Performance Stage');

    await page.getByRole('tab', { name: '匯入匯出' }).click();
    await expect(page.locator('#converter')).toBeVisible();
    await expect(page.locator('#export-hub')).toBeVisible();
    await expectNoHorizontalOverflow('Galactic Data Hub');
    await expectColumns(
      '#converter',
      '#export-hub',
      width <= 1120,
      `Galactic Data Hub at ${width}px`,
    );

    await page.getByRole('tab', { name: '雲端曲庫' }).click();
    await expect(page.locator('#cloud-library-panel')).toBeVisible();
    await expectNoHorizontalOverflow('Universe Archive');
    await expectColumns(
      '.universe-library-grid > div:first-child',
      '.universe-library-grid > div:last-child',
      width <= 960,
      `Universe Archive at ${width}px`,
    );

    await page.getByRole('tab', { name: '演奏台' }).click();
  }
});
