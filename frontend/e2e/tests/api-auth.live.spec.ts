/**
 * LIVE API-mode authentication through the same-origin proxy (opt-in).
 *
 * Run only via scripts/run-live-auth.mjs, which supplies credentials from the
 * git-ignored verification file as environment variables (never committed,
 * never printed). Bounded: exactly one login per account (2 in total), no
 * retries, no state changes besides sign-in and sign-out. Organisation
 * switching is NOT exercised live (not authorised); it is covered by the
 * mocked journeys and unit tests.
 */
import { expect, test, type Page } from '@playwright/test';

const env = (k: string) => process.env[k] ?? '';
const CANDIDATE = { email: env('E2E_CANDIDATE_EMAIL'), password: env('E2E_CANDIDATE_PASSWORD') };
const MEMBER = { email: env('E2E_MEMBER_EMAIL'), password: env('E2E_MEMBER_PASSWORD') };
const MAX_LOGINS = 2;
let logins = 0;

test.describe.configure({ mode: 'serial' });
test.skip(process.env.E2E_LIVE !== '1' || !CANDIDATE.email || !MEMBER.email, 'live credentials not provided');

async function signInOnce(page: Page, account: { email: string; password: string }) {
  if (logins >= MAX_LOGINS) throw new Error('Live login budget reached; not sending another login.');
  logins += 1;
  await page.getByLabel('Email').fill(account.email);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(account.password);
  await page.getByTestId('login-submit').click();
}

async function sessionStatus(page: Page) {
  const res = await page.request.get('/api/v1/auth/session');
  return { status: res.status(), body: res.status() === 200 ? ((await res.json()) as { data: { user: { email: string }; memberships: unknown[]; activeOrganizationId: string | null } }).data : null };
}

test('candidate: protected redirect, real login, restoration, city identity, logout', async ({ page, context }) => {
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?next=%2Fapp$/);

  await signInOnce(page, CANDIDATE);
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { name: /^Welcome, / })).toBeVisible();

  // The browser holds a backend session cookie bound to this origin (value never read or printed).
  const cookie = (await context.cookies()).find((c) => c.name === 'grooveli_session');
  expect(cookie, 'session cookie stored for the frontend origin').toBeTruthy();
  expect(cookie!.domain).toMatch(/localhost/);
  expect(cookie!.httpOnly).toBe(true);
  expect(cookie!.sameSite).toBe('Lax');

  const s = await sessionStatus(page);
  expect(s.status).toBe(200);
  expect(s.body!.user.email.toLowerCase()).toBe(CANDIDATE.email.toLowerCase());
  expect(s.body!.memberships).toEqual([]);

  // Restoration: refresh and a new tab.
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Welcome, / })).toBeVisible();
  const tab = await context.newPage();
  await tab.goto('/app');
  await expect(tab.getByRole('heading', { name: /^Welcome, / })).toBeVisible();
  await tab.close();

  // Organisation area without memberships: explained, not crashed or leaked.
  await page.goto('/org');
  await expect(page.getByRole('heading', { name: 'This area is for organisation members' })).toBeVisible();

  // Web → city (same origin): identity from GET /city/me.
  await page.goto('/city/?renderer=2d');
  await expect(page.getByText(/Signed in as (?!Guest)/)).toBeVisible();

  // Logout through the proxy: server session ended, cookie gone, history safe.
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: /^Welcome, / })).toBeVisible();
  await page.goto('/account'); // a second private page, so Back lands on a private entry (/app)
  await page.getByTestId('sign-out').click();
  await expect(page).toHaveURL(/\/login\?signedOut=1$/);
  expect((await sessionStatus(page)).status).toBe(401);
  expect((await context.cookies()).find((c) => c.name === 'grooveli_session')).toBeUndefined();
  await page.goBack();
  await expect(page).toHaveURL(/\/login/);
});

test('member with several organisations: selection required (no auto-select), org area gated, logout', async ({ page }) => {
  await page.goto('/login');
  await signInOnce(page, MEMBER);
  await expect(page).toHaveURL(/\/select-organization$/);
  const s = await sessionStatus(page);
  expect(s.status).toBe(200);
  expect(s.body!.activeOrganizationId).toBeNull();
  const memberships = s.body!.memberships.length;
  expect(memberships).toBeGreaterThan(1);
  await expect(page.getByRole('list', { name: 'Your organisations' }).getByRole('button', { name: 'Open workspace' })).toHaveCount(memberships);

  // Without an active organisation the workspace routes back to selection (nothing is switched live).
  await page.goto('/org/people');
  await expect(page).toHaveURL(/\/select-organization\?next=%2Forg%2Fpeople$/);

  // The selection page offers sign-out directly (no workspace shell before an organisation is chosen).
  await page.getByTestId('sign-out').click();
  await expect(page).toHaveURL(/\/login\?signedOut=1$/);
  expect((await sessionStatus(page)).status).toBe(401);
  expect(logins).toBeLessThanOrEqual(MAX_LOGINS); // per run; -g may run a single journey
});
