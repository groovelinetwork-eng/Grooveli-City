import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

/**
 * Simulated multi-tab API authentication (mocked backend via context routes;
 * no live calls). Two pages in one context share cookies and the same-origin
 * BroadcastChannel, like two real tabs.
 */
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const envelope = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const unauthenticated = () => ({ status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Please sign in', error: { code: 'UNAUTHENTICATED' } }) });
const AVATAR = { body: 1, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 };

async function installContextFixture(context: BrowserContext) {
  const state = {
    userId: 'u1',
    displayName: 'Ada Lovelace',
    signedIn: true,
    activeOrganizationId: null as string | null,
    revalidationMode: 'authenticated' as 'authenticated' | 'anonymous' | 'failure' | 'user-b',
    /** false: the logout request "fails" (500) and the session stays active server-side. */
    logoutSucceeds: true,
    logoutRequests: 0,
  };
  let heldSession: Deferred<unknown> | null = null;
  let heldPage: Page | null = null;
  let heldLogout: Deferred<unknown> | null = null;
  const sessionChecks = new Map<Page, number>();
  const currentUser = () =>
    state.revalidationMode === 'user-b'
      ? { id: 'u2', displayName: 'User B', email: 'b@example.test', emailVerified: true }
      : { id: state.userId, displayName: state.displayName, email: 'ada@example.test', emailVerified: true };
  const signedIn = () => state.signedIn && state.revalidationMode !== 'anonymous';

  await context.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    if (key === 'GET /health') return route.fulfill(envelope({ status: 'ok' }));
    if (key === 'GET /auth/session') {
      const from = route.request().frame().page();
      sessionChecks.set(from, (sessionChecks.get(from) ?? 0) + 1);
      if (heldSession && heldPage && route.request().frame().page() === heldPage) await heldSession.promise;
      if (state.revalidationMode === 'failure') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Unavailable', error: { code: 'SERVICE_UNAVAILABLE' } }) });
      if (!signedIn()) return route.fulfill(unauthenticated());
      return route.fulfill(envelope({ user: currentUser(), memberships: [], activeOrganizationId: state.activeOrganizationId, onboardingComplete: true }));
    }
    if (key === 'GET /city/me') {
      if (!signedIn()) return route.fulfill(envelope(null));
      return route.fulfill(envelope({ displayName: currentUser().displayName, level: 3, levelProgress: 0.25, avatar: AVATAR, avatarFromProfile: true }));
    }
    if (key === 'POST /auth/logout') {
      state.logoutRequests += 1;
      if (heldLogout) await heldLogout.promise;
      if (!state.logoutSucceeds) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'boom', error: { code: 'INTERNAL' } }) });
      if (state.revalidationMode !== 'user-b') {
        state.signedIn = false;
        await context.clearCookies();
      }
      return route.fulfill(envelope(null));
    }
    if (key === 'PUT /auth/session/active-organization') {
      const body = req.postDataJSON() as { organizationId: string | null };
      state.activeOrganizationId = body.organizationId;
      return route.fulfill(envelope({ user: currentUser(), memberships: [{ organizationId: body.organizationId, roles: ['org-admin'] }], activeOrganizationId: state.activeOrganizationId, onboardingComplete: true }));
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }) });
  });

  await context.addCookies([{ name: 'grooveli_session', value: 'mock-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  return {
    state,
    /** GET /auth/session requests sent by one page. */
    sessionChecks: (page: Page) => sessionChecks.get(page) ?? 0,
    holdSession(page: Page) {
      heldPage = page;
      heldSession = deferred<unknown>();
      return heldSession;
    },
    releaseSession() {
      heldSession?.resolve(undefined);
      heldSession = null;
      heldPage = null;
    },
    holdLogout() {
      heldLogout = deferred<unknown>();
      return heldLogout;
    },
    releaseLogout() {
      heldLogout?.resolve(undefined);
      heldLogout = null;
    },
  };
}

/** Records auth channel messages seen by this page (types and transition ids only). */
async function recordAuthEvents(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __authEvents: string[]; __authRecorder: BroadcastChannel };
    w.__authEvents = [];
    w.__authRecorder = new BroadcastChannel('grooveli-auth');
    w.__authRecorder.onmessage = (e: MessageEvent<{ type: string; transitionId?: string }>) => w.__authEvents.push(e.data.transitionId ? `${e.data.type}:${e.data.transitionId}` : e.data.type);
  });
}
const authEvents = (page: Page) => page.evaluate(() => (window as unknown as { __authEvents: string[] }).__authEvents);
const post = (page: Page, message: { type: string; transitionId?: string }) =>
  page.evaluate((m) => {
    const channel = new BroadcastChannel('grooveli-auth');
    channel.postMessage(m);
    channel.close();
  }, message);

/** Sign out the way a user does: open the account menu, then press its (now visible) Sign out button. */
async function openAccountMenu(page: Page) {
  await page.getByTestId('account-menu').click();
  const button = page.getByTestId('sign-out');
  await expect(button).toBeVisible();
  return button;
}
async function signOutViaMenu(page: Page) {
  await (await openAccountMenu(page)).click();
}

async function openSignedIn(context: BrowserContext, page?: Page) {
  const p = page ?? (await context.newPage());
  await p.goto('/app');
  await expect(p.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  await expect(p.getByTestId('account-menu')).toContainText('Ada Lovelace');
  return p;
}

test.describe('simulated multi-tab API authentication', () => {
  test('logout-begin reaches the other tab while the POST is held; both tabs hide identity until completion', async ({ page, context }) => {
    const fixture = await installContextFixture(context);
    const first = await openSignedIn(context, page);
    const second = await openSignedIn(context);
    await recordAuthEvents(second);
    fixture.holdLogout();
    try {
      await signOutViaMenu(first);
      await expect.poll(() => fixture.state.logoutRequests).toBe(1);
      // The POST has not been answered, yet the begin event has arrived and both tabs are gated.
      await expect.poll(async () => (await authEvents(second)).filter((e) => e.startsWith('logout-begin:')).length).toBe(1);
      expect((await authEvents(second)).some((e) => /^logout-(complete|failed)/.test(e))).toBe(false);
      for (const p of [first, second]) {
        await expect(p.getByRole('heading', { name: /Welcome/ })).toHaveCount(0);
        await expect(p.getByText('Ada Lovelace')).toHaveCount(0);
        await expect(p.getByText('ada@example.test')).toHaveCount(0);
      }
    } finally {
      fixture.releaseLogout();
    }
    await expect(first).toHaveURL(/\/login\?signedOut=1$/);
    await expect(second.getByRole('heading', { name: /You're signed out/ })).toBeVisible();
    const events = await authEvents(second);
    const id = events[0]!.slice('logout-begin:'.length);
    expect(events).toEqual([`logout-begin:${id}`, `logout-complete:${id}`]);
    expect(fixture.state.logoutRequests).toBe(1);
  });

  test('repeated sign-out clicks make one logout request', async ({ page, context }) => {
    const fixture = await installContextFixture(context);
    await openSignedIn(context, page);
    const observer = await openSignedIn(context);
    await recordAuthEvents(observer);
    fixture.holdLogout();
    try {
      const button = await openAccountMenu(page);
      // Two real clicks in quick succession: the second lands before React re-renders the button as disabled,
      // so it reaches the click handler and only the provider's single-flight logout can stop a second request.
      await button.dblclick();
      await expect.poll(() => fixture.state.logoutRequests).toBe(1);
      // While the POST is held, the private shell (account menu and its Sign out control) is gone, not merely disabled:
      // no third click is possible and no stale identity is shown.
      await expect(page.getByTestId('sign-out')).toHaveCount(0);
      await expect(page.getByText('Ada Lovelace')).toHaveCount(0);
      await expect(page.getByText('Checking your session')).toBeVisible();
      await expect.poll(async () => (await authEvents(observer)).filter((e) => e.startsWith('logout-begin:')).length).toBe(1);
      expect(fixture.state.logoutRequests).toBe(1);
    } finally {
      fixture.releaseLogout();
    }
    await expect(page).toHaveURL(/\/login\?signedOut=1$/);
    await expect(observer.getByRole('heading', { name: /You're signed out/ })).toBeVisible();
    const events = await authEvents(observer);
    const id = events[0]!.slice('logout-begin:'.length);
    expect(events).toEqual([`logout-begin:${id}`, `logout-complete:${id}`]);
    expect(fixture.state.logoutRequests).toBe(1);
  });

  test('an unconfirmed logout leaves both tabs signed out locally, and later session revalidation does not restore identity', async ({ page, context }) => {
    const fixture = await installContextFixture(context);
    const first = await openSignedIn(context, page);
    const second = await openSignedIn(context);
    fixture.state.logoutSucceeds = false; // the server session stays active
    await signOutViaMenu(first);
    await expect(first).toHaveURL(/\/login\?signedOut=unconfirmed$/);
    await expect(second.getByRole('heading', { name: /You're signed out/ })).toBeVisible();
    await expect(second.getByText(/could not confirm sign-out/)).toBeVisible();
    // A later non-sign-in revalidation makes this tab ask the backend, which still says "Ada" (the server
    // session is active). Wait for that real request, then check she is not shown again. (Focus refetch after
    // logout is covered by the web and city unit tests; in this settled state a focus signal sends no request.)
    const before = fixture.sessionChecks(second);
    await post(first, { type: 'organization-changed' });
    await expect.poll(() => fixture.sessionChecks(second)).toBeGreaterThan(before);
    await expect(second.getByRole('heading', { name: /You're signed out/ })).toBeVisible();
    await expect(second.getByText('Ada Lovelace')).toHaveCount(0);
    await expect(second.getByRole('heading', { name: /Welcome/ })).toHaveCount(0);
  });

  test('a tab whose logout completion never arrives recovers to a signed-out state', async ({ page, context }) => {
    await installContextFixture(context);
    await openSignedIn(context, page);
    await post(page, { type: 'logout-begin', transitionId: 'lost-transition' });
    await expect(page.getByRole('heading', { name: /Welcome/ })).toHaveCount(0);
    await expect(page.getByText('Ada Lovelace')).toHaveCount(0);
    // The recovery timeout (logoutTiming.recoveryMs, 150 s) is exercised by unit tests; here the initiating tab leaving is simulated instead.
    await post(page, { type: 'logout-failed', transitionId: 'lost-transition' });
    await expect(page.getByRole('heading', { name: /You're signed out/ })).toBeVisible();
    await expect(page.getByText('Ada Lovelace')).toHaveCount(0);
  });

  test('a newer sign-in (User B) survives the completion of User A logout', async ({ page, context }) => {
    const fixture = await installContextFixture(context);
    const first = await openSignedIn(context, page);
    const second = await openSignedIn(context);
    await recordAuthEvents(second);
    fixture.holdLogout();
    try {
      await signOutViaMenu(first);
      await expect(second.getByText('Ada Lovelace')).toHaveCount(0);
      fixture.state.revalidationMode = 'user-b'; // User B signs in elsewhere
      await post(second, { type: 'signed-in' });
      await expect(second.getByTestId('account-menu')).toContainText('User B');
    } finally {
      fixture.releaseLogout();
    }
    await expect.poll(() => fixture.state.logoutRequests).toBe(1);
    // User A's logout has finished and its completion reached this tab (correlated by transition id).
    await expect.poll(async () => {
      const events = await authEvents(second);
      const begin = events.find((e) => e.startsWith('logout-begin:'));
      return !!begin && events.some((e) => /^logout-(complete|failed):/.test(e) && e.endsWith(begin.slice('logout-begin'.length)));
    }).toBe(true);
    await expect(second.getByTestId('account-menu')).toContainText('User B');
    await expect(second.getByRole('heading', { name: /Welcome/ })).toBeVisible();
    await expect(second.getByRole('heading', { name: /You're signed out/ })).toHaveCount(0);
  });

  test('revalidation failure keeps private content hidden', async ({ page, context }) => {
    const fixture = await installContextFixture(context);
    await page.goto('/app');
    await expect(page).toHaveURL(/\/app$/);
    fixture.state.revalidationMode = 'failure';
    await post(page, { type: 'signed-in' });
    await expect(page.getByRole('heading', { name: /Welcome/ })).toHaveCount(0);
  });

  test('account-switch revalidation hides User A until User B is confirmed', async ({ page, context }) => {
    const fixture = await installContextFixture(context);
    await page.goto('/app');
    await expect(page).toHaveURL(/\/app$/);
    fixture.holdSession(page);
    fixture.state.revalidationMode = 'user-b';
    try {
      await post(page, { type: 'signed-in' });
      await expect(page.getByRole('heading', { name: /Welcome/ })).toHaveCount(0);
      await expect(page.getByText('Ada Lovelace')).toHaveCount(0);
    } finally {
      fixture.releaseSession();
    }
    await expect(page.getByTestId('account-menu')).toContainText('User B');
  });

  test('city: web logout removes the private identity while public exploration stays available', async ({ page, context }) => {
    const fixture = await installContextFixture(context);
    const web = await openSignedIn(context, page);
    const city = await context.newPage();
    await city.goto('/city/?renderer=2d&district=tech');
    await expect(city.getByRole('heading', { name: /directory view/i })).toBeVisible();
    await expect(city.getByText(/Signed in as Ada Lovelace/)).toBeVisible();
    fixture.holdLogout();
    try {
      await signOutViaMenu(web);
      await expect(city.getByText(/Ada Lovelace/)).toHaveCount(0);
      await expect(city.getByRole('button', { name: 'Technology Hub' })).toBeVisible();
    } finally {
      fixture.releaseLogout();
    }
    await expect(web).toHaveURL(/\/login\?signedOut=1$/);
    await expect(city.getByText(/^Guest\./)).toBeVisible();
    await expect(city.getByText(/Ada Lovelace/)).toHaveCount(0);
    await expect(city.getByRole('button', { name: 'Technology Hub' })).toBeVisible();
  });
});
