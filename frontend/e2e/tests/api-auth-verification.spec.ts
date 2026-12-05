import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

/**
 * Assignment 08D: signup, email verification and password recovery journeys in
 * API mode against a controlled fixture backend (context routes). No live
 * backend, no accounts, no email: "emails" are fixture tokens the test opens
 * directly. Two pages in one context share cookies and the same-origin
 * BroadcastChannel, like two real tabs.
 */
type Deferred = { promise: Promise<void>; resolve: () => void };
const deferred = (): Deferred => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

interface FixtureUser {
  id: string;
  displayName: string;
  email: string;
  password: string;
  verified: boolean;
}

const envelope = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const failure = (status: number, code: string, message: string, fields?: Record<string, string>) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify({ success: false, message, error: { code, ...(fields ? { fields } : {}) } }),
});
/** Deterministic link tokens (43 URL-safe characters, like the backend's). */
const token = (kind: 'v' | 'r', n: number) => `${kind}${String(n).padStart(4, '0')}`.padEnd(43, 'x');

async function installFixture(context: BrowserContext) {
  const users = new Map<string, FixtureUser>();
  const state = {
    current: null as string | null,
    verifyTokens: new Map<string, string>(),
    resetTokens: new Map<string, string>(),
    lastVerifyToken: '',
    lastResetToken: '',
    resendRequests: 0,
    verifyRequests: 0,
    logoutRequests: 0,
  };
  let seq = 0;
  let heldLogout: Deferred | null = null;
  const sessionChecks = new Map<Page, number>();
  const setCookie = (on: boolean) =>
    on ? context.addCookies([{ name: 'grooveli_session', value: 'fixture-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]) : context.clearCookies({ name: 'grooveli_session' });
  const sessionOf = (u: FixtureUser) => ({ user: { id: u.id, displayName: u.displayName, email: u.email, emailVerified: u.verified }, memberships: [], activeOrganizationId: null, onboardingComplete: false });
  const issueVerify = (email: string) => {
    for (const [t, e] of state.verifyTokens) if (e === email) state.verifyTokens.delete(t); // only the newest link works
    const t = token('v', ++seq);
    state.verifyTokens.set(t, email);
    state.lastVerifyToken = t;
  };

  await context.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    const me = state.current ? users.get(state.current) : undefined;
    if (key === 'GET /health') return route.fulfill(envelope({ status: 'ok' }));
    if (key === 'GET /auth/session') {
      const from = req.frame().page();
      sessionChecks.set(from, (sessionChecks.get(from) ?? 0) + 1);
      return route.fulfill(me ? envelope(sessionOf(me)) : failure(401, 'UNAUTHENTICATED', 'Please sign in'));
    }
    if (key === 'POST /auth/signup') {
      const body = req.postDataJSON() as { name: string; email: string; password: string };
      const email = body.email.trim().toLowerCase();
      if (users.has(email)) return route.fulfill(failure(409, 'CONFLICT', 'We could not create an account with these details.'));
      const u: FixtureUser = { id: `u${++seq}`, displayName: body.name, email, password: body.password, verified: false };
      users.set(email, u);
      state.current = email;
      issueVerify(email);
      await setCookie(true);
      return route.fulfill(envelope(sessionOf(u), 201));
    }
    if (key === 'POST /auth/login') {
      const body = req.postDataJSON() as { email: string; password: string };
      const u = users.get(body.email.trim().toLowerCase());
      if (!u || u.password !== body.password) return route.fulfill(failure(401, 'UNAUTHENTICATED', 'Incorrect email or password'));
      state.current = u.email;
      await setCookie(true);
      return route.fulfill(envelope(sessionOf(u)));
    }
    if (key === 'POST /auth/logout') {
      state.logoutRequests += 1;
      if (heldLogout) await heldLogout.promise;
      state.current = null;
      await setCookie(false);
      return route.fulfill(envelope(null));
    }
    if (key === 'POST /auth/email/verify') {
      state.verifyRequests += 1;
      const t = (req.postDataJSON() as { token: string }).token;
      const email = state.verifyTokens.get(t);
      if (!email) return route.fulfill(failure(400, 'VALIDATION_FAILED', 'This link is invalid or has expired', { token: 'Invalid or expired' }));
      state.verifyTokens.delete(t);
      users.get(email)!.verified = true;
      return route.fulfill(envelope(null));
    }
    if (key === 'POST /auth/email/resend') {
      if (!me) return route.fulfill(failure(401, 'UNAUTHENTICATED', 'Please sign in'));
      state.resendRequests += 1;
      if (!me.verified) issueVerify(me.email);
      return route.fulfill(envelope(null, 202));
    }
    if (key === 'POST /auth/password/forgot') {
      const email = (req.postDataJSON() as { email: string }).email.trim().toLowerCase();
      if (users.has(email)) {
        const t = token('r', ++seq);
        state.resetTokens.set(t, email);
        state.lastResetToken = t;
      }
      return route.fulfill(envelope(null, 202)); // same answer either way
    }
    if (key === 'POST /auth/password/reset') {
      const body = req.postDataJSON() as { token: string; password: string };
      const email = state.resetTokens.get(body.token);
      if (!email) return route.fulfill(failure(400, 'VALIDATION_FAILED', 'This link is invalid or has expired', { token: 'Invalid or expired' }));
      state.resetTokens.delete(body.token);
      users.get(email)!.password = body.password;
      state.current = null; // every session for the user is revoked
      await setCookie(false);
      return route.fulfill(envelope(null));
    }
    if (key === 'GET /city/me') return route.fulfill(envelope(null));
    return route.fulfill(failure(404, 'NOT_FOUND', 'Not found'));
  });

  return {
    state,
    users,
    sessionChecks: (page: Page) => sessionChecks.get(page) ?? 0,
    /** An existing account, signed in (cookie set). */
    async seedSignedIn(u: Omit<FixtureUser, 'id'>) {
      const user = { id: `u${++seq}`, ...u };
      users.set(u.email, user);
      state.current = u.email;
      if (!u.verified) issueVerify(u.email);
      await setCookie(true);
      return user;
    },
    holdLogout() {
      heldLogout = deferred();
    },
    releaseLogout() {
      heldLogout?.resolve();
      heldLogout = null;
    },
  };
}

async function signUp(page: Page, kind: 'individual' | 'organization', email: string) {
  await page.goto(kind === 'organization' ? '/signup?type=organization' : '/signup');
  await page.getByLabel(/Your name/).fill(kind === 'organization' ? 'Grace Founder' : 'Ada Candidate');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('long-enough-pass-1');
  await page.getByLabel('Confirm password').fill('long-enough-pass-1');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: kind === 'organization' ? /Continue to organisation setup/ : /Continue to profile setup/ }).click();
}

const notice = (page: Page) => page.getByTestId('email-verification-notice');

/**
 * Records auth channel event types seen by a page (no identity is ever on the channel).
 * Installed after the app's own channel, so the app has handled an event by the time
 * the recorder lists it (BroadcastChannel delivers in creation order).
 */
async function recordAuthEvents(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __authEvents: string[]; __authRecorder: BroadcastChannel };
    w.__authEvents = [];
    w.__authRecorder = new BroadcastChannel('grooveli-auth');
    w.__authRecorder.onmessage = (e: MessageEvent<{ type: string }>) => w.__authEvents.push(e.data.type);
  });
}
const authEvents = (page: Page) => page.evaluate(() => (window as unknown as { __authEvents: string[] }).__authEvents);
/** A request issued by the page after everything it has already sent; resolves once the fixture answered it. */
const roundTrip = (page: Page) => page.evaluate(() => fetch('/api/v1/health').then((r) => r.status));

test.describe('API email verification journeys (fixture backend)', () => {
  test('candidate: signup → onboarding notice → verification link → refreshed account status', async ({ page, context }) => {
    const fixture = await installFixture(context);
    await signUp(page, 'individual', 'ada.candidate@example.test');
    await expect(page).toHaveURL(/\/onboarding\/candidate$/);
    await expect(notice(page)).toContainText('ada.candidate@example.test');
    await expect(notice(page)).toContainText(/spam or junk/);
    await expect(notice(page)).toContainText(/24 hours/);

    // Open the "email" link: the token leaves the address bar, and nothing is sent until the user confirms.
    await page.goto(`/verify-email?utm=mail&token=${fixture.state.lastVerifyToken}`);
    const confirm = page.getByRole('button', { name: 'Confirm my email' });
    await expect(confirm).toBeVisible();
    expect(page.url()).not.toContain('token=');
    expect(page.url()).toContain('utm=mail');
    expect(fixture.state.verifyRequests).toBe(0);
    await confirm.click();
    await expect(page.getByRole('heading', { name: 'Email address confirmed' })).toBeVisible();
    await expect(page.getByText(/ada\.candidate@example\.test, and this account shows as verified/)).toBeVisible();

    await page.goto('/account');
    await expect(page.getByText('Verified', { exact: true })).toBeVisible();
    await page.goto('/onboarding/candidate');
    await page.waitForLoadState('networkidle');
    await expect(notice(page)).toHaveCount(0);

    // The used link no longer works, and the page does not claim it was "already used".
    await page.goto(`/verify-email?token=${fixture.state.lastVerifyToken}`);
    await page.getByRole('button', { name: 'Confirm my email' }).click();
    await expect(page.getByRole('heading', { name: "This verification link can't be used" })).toBeVisible();
  });

  test('organisation: signup → onboarding notice, resend accepted without a delivery claim', async ({ page, context }) => {
    const fixture = await installFixture(context);
    await signUp(page, 'organization', 'grace.founder@example.test');
    await expect(page).toHaveURL(/\/onboarding\/organization$/);
    await expect(page.getByRole('heading', { name: 'Set up your organisation' })).toBeVisible();
    await expect(notice(page)).toContainText('grace.founder@example.test');
    const firstLink = fixture.state.lastVerifyToken;
    const resend = page.getByTestId('resend-verification');
    await resend.click();
    await expect(page.getByRole('status').filter({ hasText: 'Request accepted' })).toContainText(/can't confirm delivery/);
    await expect(resend).toBeDisabled(); // short UX pause; the backend limit is the real control
    expect(fixture.state.resendRequests).toBe(1);
    expect(fixture.state.lastVerifyToken).not.toBe(firstLink);
  });

  test('password recovery and reset, including an unusable link', async ({ page, context }) => {
    const fixture = await installFixture(context);
    fixture.users.set('reset.me@example.test', { id: 'u-reset', displayName: 'Reset Me', email: 'reset.me@example.test', password: 'old-password-123', verified: true });

    await page.goto('/forgot-password');
    await page.getByLabel('Email').fill('reset.me@example.test');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByText(/If an account exists for that address/)).toBeVisible();
    await expect(page.getByText(/can't confirm that an email was delivered/)).toBeVisible();

    await page.goto(`/reset-password?token=${token('r', 9999)}`);
    await page.getByLabel(/^New password/).fill('new-password-456');
    await page.getByLabel('Confirm new password').fill('new-password-456');
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByText(/This reset link can't be used/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');

    await page.goto(`/reset-password?token=${fixture.state.lastResetToken}`);
    await expect(page.getByLabel(/^New password/)).toBeVisible();
    expect(page.url()).not.toContain('token=');
    await page.getByLabel(/^New password/).fill('new-password-456');
    await page.getByLabel('Confirm new password').fill('new-password-456');
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible();

    await page.getByRole('link', { name: 'Sign in with your new password' }).click();
    await page.getByLabel('Email').fill('reset.me@example.test');
    await page.getByRole('textbox', { name: 'Password', exact: true }).fill('new-password-456');
    await page.getByTestId('login-submit').click();
    await expect(page).not.toHaveURL(/\/login/);
  });

  test('cross-tab: verifying in one tab refreshes the other tab from the backend', async ({ page, context }) => {
    const fixture = await installFixture(context);
    await fixture.seedSignedIn({ displayName: 'Ada Lovelace', email: 'ada@example.test', password: 'pw-1234567890', verified: false });
    const account = page;
    await account.goto('/account');
    await expect(account.getByText('Not verified')).toBeVisible();
    const verifyTab = await context.newPage();
    await verifyTab.goto(`/verify-email?token=${fixture.state.lastVerifyToken}`);
    await expect(verifyTab.getByRole('button', { name: 'Confirm my email' })).toBeVisible();
    const before = fixture.sessionChecks(account);
    await verifyTab.getByRole('button', { name: 'Confirm my email' }).click();
    await expect(verifyTab.getByRole('heading', { name: 'Email address confirmed' })).toBeVisible();
    // No reload, no focus: the other tab re-reads its session once because of the event.
    await expect(account.getByText('Verified', { exact: true })).toBeVisible();
    expect(fixture.sessionChecks(account) - before).toBe(1);
    await expect(account.getByText('Not verified')).toHaveCount(0);
  });

  test('race: a verification event during logout does not restore the signed-out tab', async ({ page, context }) => {
    const fixture = await installFixture(context);
    await fixture.seedSignedIn({ displayName: 'Ada Lovelace', email: 'ada@example.test', password: 'pw-1234567890', verified: false });
    await page.goto('/account');
    await expect(page.getByText('Not verified')).toBeVisible();
    const verifyTab = await context.newPage();
    await verifyTab.goto(`/verify-email?token=${fixture.state.lastVerifyToken}`);
    await expect(verifyTab.getByRole('button', { name: 'Confirm my email' })).toBeVisible();

    fixture.holdLogout();
    try {
      await page.getByTestId('sign-out').click(); // the account page's own sign-out (its header has no account menu)
      await expect.poll(() => fixture.state.logoutRequests).toBe(1);
      await expect(page.getByText('ada@example.test')).toHaveCount(0);
      await recordAuthEvents(page);
      const before = fixture.sessionChecks(page);
      await verifyTab.getByRole('button', { name: 'Confirm my email' }).click();
      await expect(verifyTab.getByRole('heading', { name: 'Email address confirmed' })).toBeVisible();
      // Observable completion instead of a fixed wait: the signed-out tab has received the event,
      // and a request it issues afterwards has been answered.
      await expect.poll(() => authEvents(page)).toContain('email-verified');
      expect(await roundTrip(page)).toBe(200);
      expect(fixture.sessionChecks(page)).toBe(before); // the event was ignored mid-logout
      await expect(page.getByText('ada@example.test')).toHaveCount(0);
    } finally {
      fixture.releaseLogout();
    }
    await expect(page).toHaveURL(/\/login\?signedOut=1$/);
    await expect(page.getByText('ada@example.test')).toHaveCount(0);
  });

  test('race: an account switch before the event shows only the backend’s current account', async ({ page, context }) => {
    const fixture = await installFixture(context);
    await fixture.seedSignedIn({ displayName: 'Ada Lovelace', email: 'ada@example.test', password: 'pw-1234567890', verified: false });
    const adaLink = fixture.state.lastVerifyToken;
    await page.goto('/account');
    await expect(page.getByText('Not verified')).toBeVisible();
    const verifyTab = await context.newPage();
    await verifyTab.goto(`/verify-email?token=${adaLink}`);
    await expect(verifyTab.getByRole('button', { name: 'Confirm my email' })).toBeVisible();

    // The browser's session becomes another (verified) account without any other signal.
    fixture.users.set('bob@example.test', { id: 'u-bob', displayName: 'Bob Builder', email: 'bob@example.test', password: 'pw-bob-123456', verified: true });
    fixture.state.current = 'bob@example.test';
    await verifyTab.getByRole('button', { name: 'Confirm my email' }).click();
    // The link verified Ada's address, but this tab is now Bob: it reports Bob's own state and never names Ada.
    await expect(verifyTab.getByText(/signed in as bob@example\.test, and this account shows as verified/)).toBeVisible();
    await expect(verifyTab.getByText('ada@example.test')).toHaveCount(0);
    await expect(page.getByText('bob@example.test').first()).toBeVisible();
    await expect(page.getByText('ada@example.test')).toHaveCount(0);
  });
});
