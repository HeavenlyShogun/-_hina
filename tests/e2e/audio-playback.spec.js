import { expect, test } from '@playwright/test';
import { enterWorkspace } from './helpers/enterWorkspace.js';

test('loads the default slim score and starts audible playback state', async ({ page }) => {
  await enterWorkspace(page);

  await expect(page.locator('#active-score-selector')).toBeVisible();

  await page.getByRole('button', { name: /Synth Lead/ }).click();
  await page.keyboard.down('q');
  await expect(page.locator('.lyre-key-button.playing-active').first()).toBeVisible();
  await page.keyboard.up('q');
  await expect(page.locator('.lyre-key-button.playing-active')).toHaveCount(0);

  const transport = page.locator('section[aria-label="主播放控制列"]');
  await transport.getByRole('button', { name: '播放', exact: true }).click();

  await expect(transport.getByRole('button', { name: '暫停', exact: true })).toBeVisible();
  const timeline = transport.locator('input[aria-label="播放進度條"]');

  let firstReading = 0;
  await expect.poll(async () => {
    firstReading = Number(await timeline.inputValue()) || 0;
    return firstReading;
  }, { timeout: 8000 }).toBeGreaterThan(0);

  await expect.poll(async () => (
    Number(await timeline.inputValue()) || 0
  ), { timeout: 8000 }).toBeGreaterThan(firstReading);

  await expect(page.locator('.blend-toggle input')).toBeDisabled();
});

test('switches between solo and 5-slot band performance modes', async ({ page }) => {
  await enterWorkspace(page);

  const soloMode = page.getByRole('button', { name: '獨奏 Solo', exact: true });
  const bandMode = page.getByRole('button', { name: '樂團 Band (5 槽位)', exact: true });

  await expect(soloMode).toHaveAttribute('aria-pressed', 'true');
  await bandMode.click();
  await expect(bandMode).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Slot 1 · Melody', { exact: true })).toBeVisible();
  await soloMode.click();
  await expect(soloMode).toHaveAttribute('aria-pressed', 'true');
});

test('automatically starts playback when advancing to the next library score', async ({ page }) => {
  await enterWorkspace(page);

  const transport = page.locator('section[aria-label="主播放控制列"]');
  const nextButton = transport.getByRole('button', { name: '下一首', exact: true });
  await expect(nextButton).toBeEnabled();
  await nextButton.click();
  await expect(transport.getByRole('button', { name: '暫停', exact: true })).toBeVisible();
  const timeline = transport.locator('input[aria-label="播放進度條"]');
  await expect.poll(async () => Number(await timeline.inputValue()) || 0, {
    timeout: 8000,
  }).toBeGreaterThan(0);
});

test('exposes playlist transport controls to browser media-session actions', async ({ page }) => {
  test.setTimeout(60000);

  await page.addInitScript(() => {
    window.__mediaActions = {};
    Object.defineProperty(navigator, 'mediaSession', {
      configurable: true,
      value: {
        setActionHandler: (action, handler) => { window.__mediaActions[action] = handler; },
        setPositionState: () => {},
      },
    });
    window.MediaMetadata = class MediaMetadata {
      constructor(metadata) { Object.assign(this, metadata); }
    };
  });

  await enterWorkspace(page);

  await page.locator('details[data-drawer="playlist"] > summary').click();
  const playlistPanel = page.locator('#playlist-manager');
  await expect(playlistPanel).toBeVisible();
  await expect(playlistPanel.getByRole('button', { name: /播放|暫停/ }).first()).toBeVisible();
  await expect(playlistPanel.getByRole('button', { name: '上一首', exact: true })).toBeVisible();
  await expect(playlistPanel.getByRole('button', { name: '下一首', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(window.__mediaActions).sort())).toEqual([
    'nexttrack',
    'pause',
    'play',
    'previoustrack',
    'seekbackward',
    'seekforward',
    'seekto',
  ]);

  await playlistPanel.locator('details summary').click();
  await playlistPanel.getByRole('button', { name: '加入歌單 surges' }).click();
  await playlistPanel.getByRole('button', { name: '加入歌單 Neo-aspect' }).click();
  await playlistPanel.getByRole('button', { name: '播放 surges' }).click();
  await expect(playlistPanel.locator('button[aria-label="暫停"]')).toBeVisible({ timeout: 25000 });

  await page.evaluate(async () => window.__mediaActions.nexttrack());
  await expect(playlistPanel.locator('section[aria-label="目前播放"] h3')).toHaveText('Neo-aspect', { timeout: 25000 });
  await expect(playlistPanel.locator('button[aria-label="暫停"]')).toBeVisible({ timeout: 25000 });
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe('playing');
});
