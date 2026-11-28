import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './visual',
  fullyParallel: false,
  workers: 1,
  updateSnapshots: 'none',
  snapshotPathTemplate: '{testDir}/baselines/{projectName}/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixels: 0, animations: 'disabled', caret: 'hide' } },
  use: { launchOptions: { chromiumSandbox: true }, baseURL: 'http://127.0.0.1:5173', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'allow' },
  projects: [{ name: 'windows-chromium', use: { browserName: 'chromium' } }],
  webServer: { command: 'npm run dev:mock -- --port 5173 --strictPort', url: 'http://127.0.0.1:5173', reuseExistingServer: true },
});
