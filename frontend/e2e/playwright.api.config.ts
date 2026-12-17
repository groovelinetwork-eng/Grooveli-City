import { defineConfig, devices } from '@playwright/test';

/**
 * API-mode journeys (Step 2: authentication and sessions) against a PRODUCTION
 * build compiled with NEXT_PUBLIC_DATA_MODE=api / VITE_DATA_MODE=api:
 *
 *   pnpm --filter @grooveli/frontend-e2e build:api     # once (separate outputs: .next-api, dist-api)
 *   pnpm --filter @grooveli/frontend-e2e test:api      # mocked backend (page.route), no network, no credentials
 *   pnpm --filter @grooveli/frontend-e2e test:api:live # real backend through the same-origin proxy (see scripts/run-live-auth.mjs)
 *
 * Live runs record no traces, screenshots or video, so typed credentials can never
 * end up in test artifacts.
 */
const live = process.env.E2E_LIVE === '1';

export default defineConfig({
  testDir: './tests',
  testMatch: live ? ['api-auth.live.spec.ts', 'api-applications.live.spec.ts'] : ['api-auth.spec.ts', 'api-auth-multitab.spec.ts', 'api-auth-verification.spec.ts', 'api-applications.spec.ts', 'api-profile.spec.ts', 'api-career.spec.ts', 'api-assistant.spec.ts', 'api-movers.spec.ts', 'api-chess-draughts.spec.ts', 'api-ludo.spec.ts', 'api-games-hub.spec.ts', 'api-landing.spec.ts', 'api-six-changes.spec.ts'],
  timeout: live ? 240_000 : 90_000,
  expect: { timeout: live ? 90_000 : 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0, // never retry: a retried live test would send another login
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3100',
    trace: live ? 'off' : 'retain-on-failure',
    screenshot: live ? 'off' : 'only-on-failure',
    video: 'off',
  },
  webServer: [
    {
      command: 'pnpm --filter @grooveli/web city:copy:api && pnpm --filter @grooveli/web exec next start --port 3100',
      url: 'http://localhost:3100/help',
      reuseExistingServer: false,
      timeout: 180_000,
      cwd: '../..',
      env: {
        NEXT_DIST_DIR: '.next-api',
        // Mocked runs intercept /api/v1 in the browser; live runs set the real backend origin.
        API_PROXY_TARGET: process.env.API_PROXY_TARGET ?? '',
      },
    },
  ],
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1366, height: 860 } } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], channel: 'chromium' }, grep: /@mobile/ },
  ],
});
