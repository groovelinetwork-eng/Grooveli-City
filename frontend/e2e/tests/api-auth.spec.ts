/**
 * API-mode authentication journeys with a backend mocked in the browser
 * (page.route on /api/v1). Exercises the real production build: middleware,
 * AuthBoundary, forms, organisation selection, role-aware shell, logout and
 * the city identity — without network access or credentials.
 */
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

type Membership = { organizationId: string; roles: string[] };
interface FakeBackend {
  signedIn: boolean;
  memberships: Membership[];
  active: string | null;
  loginStatus: number;
  calls: string[];
}

const ORG_NAMES: Record<string, string> = { 'org-a': 'Alpha Org', 'org-b': 'Beta Org' };
const body = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data, message: 'OK' } : data) });
const error = (status: number, code: string, message: string) => body({ success: false, message, error: { code } }, status);

async function mockBackend(page: Page, context: BrowserContext, init: Partial<FakeBackend> = {}): Promise<FakeBackend> {
  const state: FakeBackend = { signedIn: false, memberships: [], active: null, loginStatus: 200, calls: [], ...init };
  let logoutConfirmed = false;
  const session = () => ({ user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true }, memberships: state.memberships, activeOrganizationId: state.active, onboardingComplete: true });
  const setCookie = (on: boolean) =>
    on
      ? context.addCookies([{ name: 'grooveli_session', value: 'mock-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }])
      : context.clearCookies({ name: 'grooveli_session' });
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    state.calls.push(key);
    if (key === 'GET /health') return route.fulfill(body({ status: 'ok' }));
    if (key === 'GET /auth/session') return route.fulfill(state.signedIn && !logoutConfirmed ? body(session()) : error(401, 'UNAUTHENTICATED', 'Please sign in'));
    if (key === 'POST /auth/login') {
      if (state.loginStatus === 401) return route.fulfill(error(401, 'UNAUTHENTICATED', 'Incorrect email or password'));
      state.signedIn = true;
      await setCookie(true);
      return route.fulfill(body(session()));
    }
    if (key === 'POST /auth/logout') {
      state.signedIn = false;
      logoutConfirmed = true;
      await setCookie(false);
      return route.fulfill(body(null));
    }
    if (key === 'PUT /auth/session/active-organization') {
      state.active = (req.postDataJSON() as { organizationId: string | null }).organizationId;
      return route.fulfill(body(session()));
    }
    const org = path.match(/^\/orgs\/([\w-]+)$/);
    if (req.method() === 'GET' && org) {
      const id = org[1]!;
      return route.fulfill(
        body({
          profile: { id, name: ORG_NAMES[id] ?? id, tagline: '', logoColor: '#1E6FFF', logoGlyph: (ORG_NAMES[id] ?? id)[0], industry: 'Tech', district: 'tech', description: '', website: 'https://example.test', size: '11-50', structure: '', workArrangements: [], values: [], culture: { environment: '', leadership: '', collaboration: '', development: '', inclusion: '', workLife: '' }, benefits: [], headquarters: '', verified: true },
          vacancies: [],
        }),
      );
    }
    // Step 5 private workspace reads (documented shapes): members see their organisation's structure and dashboard counts.
    const ws = path.match(/^\/orgs\/([\w-]+)\/(workspace|dashboard)$/);
    if (req.method() === 'GET' && ws && state.signedIn && state.memberships.some((m) => m.organizationId === ws[1])) {
      return route.fulfill(
        ws[2] === 'workspace'
          ? body({ organizationId: ws[1], tier: 'growth', locations: [], departments: [], policies: [], members: [], invitations: [], workflows: [], setupChecklist: {} })
          : body({ openVacancies: 0, pendingLeave: 0, reviewsDue: 0, setupChecklist: {} }),
      );
    }
    // Step 7 HR directory (documented EmployeeRecord shape), only for organisations the user belongs to.
    const hr = path.match(/^\/orgs\/([\w-]+)\/hr\/employees$/);
    if (req.method() === 'GET' && hr && state.signedIn && state.memberships.some((m) => m.organizationId === hr[1])) {
      return route.fulfill(body({ items: [{ id: 'e1', organizationId: hr[1], name: 'Grace Okafor', title: 'Analyst', departmentId: 'd1', locationId: 'l1', managerId: null, email: 'grace@example.test', startDate: '2025-01-06', employmentType: 'full-time', status: 'active', avatar: { body: 0, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 }, publicDirectory: false, documents: [], lifecycleTasks: [], emergencyContact: '' }], page: 1, pageSize: 100, total: 1 }));
    }
    if (key === 'GET /city/me') return route.fulfill(body(state.signedIn ? { displayName: 'Ada Lovelace', level: 2, levelProgress: 0.5, avatar: { body: 0, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 } } : null));
    if (key === 'GET /city/world') {
      const hq = {
        organization: {
          id: 'kestrel-systems',
          name: 'Kestrel Systems',
          tagline: 'Build. Ship. Learn.',
          logoColor: '#2563eb',
          logoGlyph: 'K',
          industry: 'Software & cloud platforms',
          district: 'tech',
          description: 'Public simulated technology company.',
          website: 'https://example.test',
          size: '51-200',
          culture: { environment: '', leadership: '', collaboration: '', development: '', inclusion: '', workLife: '' },
          benefits: [],
          workArrangements: ['hybrid'],
          values: [],
          verified: true,
        },
        vacancies: [{ id: 'job-k-backend', title: 'Backend Engineer', department: 'Engineering', workMode: 'hybrid', employmentType: 'full-time', postedOn: '2026-11-20' }],
        departments: ['Engineering'],
        directory: [],
        announcements: [],
      };
      return route.fulfill(body({ hqs: [hq], events: [], jobCounts: { tech: 1 } }));
    }
    const hqMatch = path.match(/^\/city\/hq\/([\w-]+)$/);
    if (req.method() === 'GET' && hqMatch) {
      if (hqMatch[1] !== 'kestrel-systems') return route.fulfill(error(404, 'NOT_FOUND', 'HQ not found'));
      return route.fulfill(body({
        organization: { id: 'kestrel-systems', name: 'Kestrel Systems', tagline: 'Build. Ship. Learn.', logoColor: '#2563eb', logoGlyph: 'K', industry: 'Software & cloud platforms', district: 'tech', description: 'Public simulated technology company.', website: 'https://example.test', size: '51-200', culture: { environment: '', leadership: '', collaboration: '', development: '', inclusion: '', workLife: '' }, benefits: [], workArrangements: ['hybrid'], values: [], verified: true },
        vacancies: [{ id: 'job-k-backend', title: 'Backend Engineer', department: 'Engineering', workMode: 'hybrid', employmentType: 'full-time', postedOn: '2026-11-20' }],
        departments: ['Engineering'],
        directory: [],
        announcements: [],
      }));
    }
    if (key === 'GET /games') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ games: [{ id: 'chess', availability: 'coming-soon' }, { id: 'checkers', availability: 'coming-soon' }, { id: 'ludo', availability: 'coming-soon' }, { id: 'pool', availability: 'coming-soon' }, { id: 'puzzle', availability: 'coming-soon' }] }) });
    return route.fulfill(error(404, 'NOT_FOUND', 'Not found'));
  });
  return state;
}

async function signIn(page: Page) {
  await page.getByLabel('Email').fill('ada@example.test');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('correct-horse-battery');
  await page.getByTestId('login-submit').click();
}

test('signed-out visitors are sent to sign in, then returned to where they were going', async ({ page, context }) => {
  const state = await mockBackend(page, context);
  await page.goto('/app/jobs?district=tech');
  await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Fjobs%3Fdistrict%3Dtech/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText(/Demo personas/)).toHaveCount(0);
  await signIn(page);
  await expect(page).toHaveURL(/\/app\/jobs\?district=tech$/);
  await expect(page.getByRole('tablist', { name: 'Job lists' })).toBeVisible(); // job discovery is live since Step 3A
  await expect(page.getByTestId('account-menu')).toContainText('Ada Lovelace');
  expect(state.calls.filter((c) => c === 'POST /auth/login')).toHaveLength(1);

  // Session restoration across a refresh and a new tab.
  await page.reload();
  await expect(page.getByTestId('account-menu')).toContainText('Ada Lovelace');
  const tab = await context.newPage();
  await mockBackend(tab, context, { signedIn: true });
  await tab.goto('/app');
  await expect(tab.getByRole('heading', { name: 'Welcome, Ada Lovelace' })).toBeVisible();
});

test('wrong credentials show a neutral error, keyboard only', async ({ page, context }) => {
  await mockBackend(page, context, { loginStatus: 401 });
  await page.goto('/login');
  await page.getByLabel('Email').focus();
  await page.keyboard.type('ada@example.test');
  await page.keyboard.press('Tab');
  await page.keyboard.type('wrong-password');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Password', exact: true })).toHaveValue('');
  await expect(page).toHaveURL(/\/login$/);
});

test('members choose an organisation (not auto-selected), get role-aware navigation and restricted pages', async ({ page, context }) => {
  const state = await mockBackend(page, context, { memberships: [{ organizationId: 'org-a', roles: ['hr-manager'] }, { organizationId: 'org-b', roles: ['org-admin'] }] });
  await page.goto('/login');
  await signIn(page);
  await expect(page).toHaveURL(/\/select-organization$/);
  await expect(page.getByText('Alpha Org')).toBeVisible();
  await expect(page.getByText('Beta Org')).toBeVisible();
  expect(state.calls).not.toContain('PUT /auth/session/active-organization');

  await page.getByTestId('select-org-org-a').click();
  await expect(page).toHaveURL(/\/org$/);
  await expect(page.getByRole('heading', { name: /Alpha Org/ })).toBeVisible();
  await expect(page.getByTestId('account-menu')).toContainText('HR manager');
  // The shell names the landmark after the active organisation (Step 5), so this also checks the selected org is shown.
  const nav = page.getByRole('navigation', { name: 'Alpha Org workspace' });
  await expect(nav.getByRole('link', { name: /Employee directory/ })).toBeVisible();
  await expect(nav.getByRole('link', { name: /Payroll run preview/ })).toHaveCount(0); // hr-manager lacks payroll.prepare
  await expect(nav.getByRole('link', { name: /Members & roles/ })).toHaveCount(0);

  await page.goto('/org/payroll/run');
  await expect(page.getByRole('heading', { name: "You don't have access to this page" })).toBeVisible();
  await page.goto('/org/people');
  // HR is integrated (Step 7): the HR manager sees the backend's directory for this organisation only.
  await expect(page.getByRole('heading', { name: 'Employee directory' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Employees' }).getByText('Grace Okafor')).toBeVisible();
  expect(state.calls).toContain('GET /orgs/org-a/hr/employees');

  // Switch organisation from the header: backend-confirmed, roles follow.
  await page.getByLabel('Switch organisation').selectOption('org-b');
  await expect(page).toHaveURL(/\/org$/);
  await expect(page.getByTestId('account-menu')).toContainText('Organisation admin');
  await expect(page.getByRole('navigation', { name: 'Beta Org workspace' }).getByRole('link', { name: /Members & roles/ })).toBeVisible();
});

test('logout ends the session; history cannot bring private pages back', async ({ page, context }) => {
  const state = await mockBackend(page, context);
  await page.goto('/login');
  await signIn(page);
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { name: 'Welcome, Ada Lovelace' })).toBeVisible();
  // A second private page becomes a real history entry; sign-in itself used replace().
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Account & security' })).toBeVisible();
  await page.getByTestId('sign-out').click();
  await expect(page).toHaveURL(/\/login\?signedOut=1$/);
  await expect(page.getByText('You have been signed out.')).toBeVisible();
  expect(state.calls).toContain('POST /auth/logout');
  // Back lands on the earlier /app entry: it must re-check and send the visitor to sign in.
  await page.goBack();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'Welcome, Ada Lovelace' })).toHaveCount(0);
});

test('the city shows the signed-in identity from the session, and guests get a sign-in link back', async ({ page, context }) => {
  const state = await mockBackend(page, context, { signedIn: true });
  await page.goto('/city/?renderer=2d&district=tech');
  await expect(page.getByText(/Signed in as Ada Lovelace/)).toBeVisible();
  expect(state.calls).toContain('GET /city/me');
  await expect(page.getByText(/1 public roles/)).toBeVisible();
  await page.getByRole('button', { name: /Kestrel Systems/ }).click();
  await expect(page.getByRole('heading', { name: 'Kestrel Systems HQ' })).toBeVisible();
  const companyLink = page.getByRole('link', { name: 'Company profile' });
  await expect(companyLink).toBeVisible();
  await expect(companyLink).toHaveAttribute('href', /\/companies\/kestrel-systems/);

  state.signedIn = false;
  const guest = await context.newPage();
  await mockBackend(guest, context);
  await guest.goto('/city/?district=tech');
  // 3D HUD chip, or the 2D directory when WebGL is unavailable; wait until the session check has resolved.
  const chip = guest.getByRole('link', { name: /^Guest/ });
  const directoryGuest = guest.getByText(/Signed in as Guest/);
  await expect(chip.or(directoryGuest)).toBeVisible();
  if (await chip.isVisible()) await expect(chip).toHaveAttribute('href', /\/login\?next=%2Fcity%2F%3Fdistrict%3Dtech$/);
});

test('@mobile sign-in and organisation selection fit a phone screen', async ({ page, context }) => {
  await mockBackend(page, context, { memberships: [{ organizationId: 'org-a', roles: ['employee'] }] });
  await page.goto('/login');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await signIn(page);
  await expect(page).toHaveURL(/\/select-organization$/);
  await expect(page.getByTestId('select-org-org-a')).toBeVisible();
  const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow2).toBeLessThanOrEqual(1);
});
