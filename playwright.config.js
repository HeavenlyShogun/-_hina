import { existsSync } from 'node:fs';
import { chromium, defineConfig, devices } from '@playwright/test';

const devPort = Number(process.env.VITE_DEV_PORT) || 3000;
const baseURL = `http://127.0.0.1:${devPort}`;

function resolveChromiumExecutablePath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }

  try {
    const defaultExecutable = chromium.executablePath();
    if (defaultExecutable && existsSync(defaultExecutable)) {
      return undefined;
    }
  } catch {
    // Fall back to container-installed headless shell when default revision is unavailable.
  }

  const containerShell = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
  return existsSync(containerShell) ? containerShell : undefined;
}

const chromiumExecutablePath = resolveChromiumExecutablePath();

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  use: {
    baseURL,
    trace: 'on-first-retry',
    ...(chromiumExecutablePath
      ? { launchOptions: { executablePath: chromiumExecutablePath } }
      : {}),
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${devPort}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
