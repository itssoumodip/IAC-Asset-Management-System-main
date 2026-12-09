import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'role-pages.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  outputDir: '../test-results/role-pages',
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5174',
    ...devices['Desktop Chrome'],
    channel: 'msedge',
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node ../node_modules/vite/bin/vite.js ../apps/web --host 127.0.0.1 --port 5174',
    url: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5174',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
