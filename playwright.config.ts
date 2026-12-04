import { defineConfig, devices } from '@playwright/test';

// Browser end-to-end tests: the web build in Chromium (npm run test:e2e, specs in e2e/).
// The Expo web dev server runs on its own port, so it doesn't clash with `mise run web` (:8081).
const PORT = Number(process.env.E2E_PORT) || 8090; // E2E_PORT: another port when 8090 is taken
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Generous: the first page load waits for Metro to bundle the app (slow on CI). Steps fail fast via expect.
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx expo start --web --localhost --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000, // Metro's first bundle is slow
    env: { CI: '1' }, // non-interactive, no file watching
  },
});
