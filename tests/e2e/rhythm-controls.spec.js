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

  await page.getByRole('button', { name: /Synth Lead/ }).click();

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

test('enforces 44px performance controls on coarse-pointer devices', async ({ browser }) => {
  const devPort = Number(process.env.VITE_DEV_PORT) || 3000;
  const context = await browser.newContext({
    baseURL: `http://127.0.0.1:${devPort}`,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  try {
    const page = await context.newPage();
    await enterWorkspace(page);
    await expect.poll(() => page.evaluate(
      () => window.matchMedia('(pointer: coarse)').matches,
    )).toBe(true);

    const expectTouchFloor = async (selector) => {
      const sizes = await page.locator(selector).evaluateAll((elements) => (
        elements.map((element) => ({
          minHeight: Number.parseFloat(getComputedStyle(element).minHeight),
          minWidth: Number.parseFloat(getComputedStyle(element).minWidth),
        }))
      ));

      expect(sizes.length, `Expected controls for selector: ${selector}`).toBeGreaterThan(0);
      for (const size of sizes) {
        expect(size.minHeight, `${selector} min-height`).toBeGreaterThanOrEqual(44);
        expect(size.minWidth, `${selector} min-width`).toBeGreaterThanOrEqual(44);
      }
    };

    await expectTouchFloor('#performance-setup .performance-modes button');
    await expectTouchFloor('#performance-setup .audition-tone-button');
    await expectTouchFloor('#performance-setup .source-category-tabs button');
    await expectTouchFloor('#performance-setup .solo-pitch-select-wrap select');

    await page.getByRole('button', { name: '樂團 Band (5 槽位)', exact: true }).click();
    await expectTouchFloor('#performance-setup .band-preset-btn');
    await expectTouchFloor('#performance-setup .channel-config-row button');
    await expectTouchFloor('#performance-setup .channel-config-row select');
  } finally {
    await context.close();
  }
});

test('respects reduced-motion preferences across all workspaces', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterWorkspace(page);

  const expectMotionReduced = async (selector) => {
    const target = page.locator(selector).first();
    await expect(target).toBeVisible();
    const timing = await target.evaluate((element) => {
      const toSeconds = (value) => Math.max(...value.split(',').map((part) => {
        const token = part.trim();
        const amount = Number.parseFloat(token);
        return token.endsWith('ms') ? amount / 1000 : amount;
      }));
      const style = getComputedStyle(element);
      return {
        animation: toSeconds(style.animationDuration),
        transition: toSeconds(style.transitionDuration),
      };
    });

    expect(timing.animation, `${selector} animation duration`).toBeLessThanOrEqual(0.0001);
    expect(timing.transition, `${selector} transition duration`).toBeLessThanOrEqual(0.0001);
  };

  await expectMotionReduced('#performance-setup .instrument-btn');
  await expectMotionReduced('.universe-advanced-summary');

  await page.locator('details[data-drawer="midi"] > summary').click();
  await expectMotionReduced('.universe-drawer-summary');

  await page.getByRole('tab', { name: '匯入匯出' }).click();
  await expectMotionReduced('#converter button');

  await page.getByRole('tab', { name: '雲端曲庫' }).click();
  await expectMotionReduced('#cloud-library-tab-mine');
});
