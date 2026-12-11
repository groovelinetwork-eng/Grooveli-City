import { defineConfig, devices } from '@playwright/test';

/**
 * Cross-app E2E. Runs PRODUCTION builds of both apps:
 *   web  → next start on :3000, serving /city from web/public/city (copied from the city build
 *          by `pnpm --filter @grooveli/web city:copy`, as the Vercel build does)
 *   city → vite preview on :3001 (base /city/), for direct-origin journeys
 * Build first: pnpm --filter @grooveli/city build && pnpm --filter @grooveli/web build
 * Seven journeys run as eight executions: J1–J7 on desktop-chromium (J7 skips itself there,
 * it is mobile-only) plus J7 on mobile-chromium.
 */
const reuse = !process.env.CI;

export default defineConfig({
  testDir: './tests',
  // API-mode specs need the API-mode build; they run under playwright.api.config.ts.
  testIgnore: ['**/api-auth*.spec.ts', '**/api-applications*.spec.ts', '**/api-profile*.spec.ts', '**/api-career*.spec.ts', '**/api-assistant*.spec.ts', '**/api-landing.spec.ts'],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'pnpm --filter @grooveli/city exec vite preview --port 3001 --strictPort',
      url: 'http://localhost:3001/city/',
      reuseExistingServer: reuse,
      timeout: 120_000,
      cwd: '../..',
    },
    {
      // `next start` serves /city from web/public/city in production mode (as on Vercel), so copy
      // the current city build there first. The copy is generated and git-ignored.
      command: 'pnpm --filter @grooveli/web city:copy && pnpm --filter @grooveli/web start',
      url: 'http://localhost:3000',
      reuseExistingServer: reuse,
      timeout: 120_000,
      cwd: '../..',
    },
  ],
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1366, height: 860 } } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], channel: 'chromium' }, grep: /@mobile/ },
  ],
});
