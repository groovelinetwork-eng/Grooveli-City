import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/query-core';
import {
  ApiError,
  SignupIdentityMismatchError,
  accessFromSession,
  createAuthChannel,
  adaptCityMe,
  createApiClient,
  createAuthService,
  createSessionEpoch,
  decideRoute,
  homePathFor,
  isPlausibleToken,
  normalizeEmail,
  postLoginPath,
  queryKeys,
  reconcileSessionCache,
  safeReturnPath,
  sessionIdentity,
  validateEmail,
  validateNewPassword,
  type AuthenticatedSession,
} from '../src/api';
import { DEFAULT_AVATAR } from '../src/avatar';

// ── fake backend ─────────────────────────────────────────────────────────
type Route = (init: RequestInit) => Response | Promise<Response>;
function backend(routes: Record<string, Route>) {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${new URL(String(input), 'http://x').pathname.replace('/api/v1', '')}`;
    calls.push(key);
    const r = routes[key];
    if (!r) return json({ success: false, message: 'nope', error: { code: 'NOT_FOUND' } }, 404);
    return r(init);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const err = (status: number, code: string, message: string, fields?: Record<string, string>) => json({ success: false, message, error: { code, ...(fields ? { fields } : {}) } }, status);
const health: Route = () => ok({ status: 'ok' });
const anon: Route = () => err(401, 'UNAUTHENTICATED', 'Please sign in');
const hang: Route = (init) => new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));

const sessionDto = (over: Partial<{ activeOrganizationId: string | null; memberships: unknown[] }> = {}) => ({
  user: { id: 'u1', displayName: 'Test User', email: 't@example.test', emailVerified: true },
  memberships: [
    { organizationId: 'org-a', roles: ['hr-manager'] },
    { organizationId: 'org-b', roles: ['org-admin'] },
  ],
  activeOrganizationId: null,
  onboardingComplete: true,
  ...over,
});
const service = (routes: Record<string, Route>, timeouts = { read: 50, coldStart: 50, auth: 50 }) => {
  const b = backend(routes);
  return { auth: createAuthService(createApiClient({ baseUrl: '/api/v1', fetch: b.fetch, timeouts }), { confirmDelayMs: 0 }), calls: b.calls };
};

// ── login ────────────────────────────────────────────────────────────────
describe('login', () => {
  it('checks readiness, logs in once, and confirms the session through GET /auth/session', async () => {
    const { auth, calls } = service({ 'GET /health': health, 'POST /auth/login': () => ok(sessionDto()), 'GET /auth/session': () => ok(sessionDto()) });
    const s = await auth.login({ email: ' t@example.test ', password: 'secret-pass' });
    expect(s).toMatchObject({ status: 'authenticated', user: { id: 'u1' }, activeOrganizationId: null });
    expect(calls).toEqual(['GET /health', 'POST /auth/login', 'GET /auth/session']);
  });

  it('does not trust a 200 alone: no session after login means the cookie was not kept', async () => {
    const { auth } = service({ 'GET /health': health, 'POST /auth/login': () => ok(sessionDto()), 'GET /auth/session': anon });
    await expect(auth.login({ email: 'a@example.test', password: 'x' })).rejects.toMatchObject({ category: 'unexpected-response', message: expect.stringMatching(/did not keep the session/) });
  });

  it('surfaces invalid credentials, lockout and validation errors without retrying', async () => {
    for (const [route, category] of [
      [() => err(401, 'UNAUTHENTICATED', 'Incorrect email or password'), 'unauthenticated'],
      [() => err(429, 'RATE_LIMITED', 'Too many failed attempts'), 'rate-limited'],
      [() => err(400, 'VALIDATION_FAILED', 'Check the form', { email: 'Invalid email' }), 'validation'],
      [() => err(403, 'FORBIDDEN', 'This account has been suspended'), 'forbidden'],
    ] as const) {
      const { auth, calls } = service({ 'GET /health': health, 'POST /auth/login': route });
      const e = (await auth.login({ email: 'a@example.test', password: 'x' }).catch((x) => x)) as ApiError;
      expect(e.category).toBe(category);
      expect(calls.filter((c) => c === 'POST /auth/login')).toHaveLength(1);
    }
  });

  it('does not send the login at all when the backend never becomes ready', async () => {
    const { auth, calls } = service({ 'GET /health': () => new Response('down', { status: 503 }) });
    await expect(auth.login({ email: 'a@example.test', password: 'x' })).rejects.toMatchObject({ category: 'unavailable' });
    expect(calls).not.toContain('POST /auth/login');
  });

  it('a timed-out login is resolved by a bounded session check, never by a second login', async () => {
    const yes = service({ 'GET /health': health, 'POST /auth/login': hang, 'GET /auth/session': () => ok(sessionDto()) });
    expect(await yes.auth.login({ email: 'a@example.test', password: 'x' })).toMatchObject({ status: 'authenticated' });
    expect(yes.calls.filter((c) => c === 'POST /auth/login')).toHaveLength(1);

    const no = service({ 'GET /health': health, 'POST /auth/login': hang, 'GET /auth/session': anon });
    const e = (await no.auth.login({ email: 'a@example.test', password: 'x' }).catch((x) => x)) as ApiError;
    expect(e.message).toMatch(/could not confirm/);
    expect(no.calls.filter((c) => c === 'POST /auth/login')).toHaveLength(1);

    const down = service({ 'GET /health': health, 'POST /auth/login': hang, 'GET /auth/session': () => new Response('x', { status: 503 }) });
    await expect(down.auth.login({ email: 'a@example.test', password: 'x' })).rejects.toMatchObject({ message: expect.stringMatching(/could not confirm/) });
    expect(down.calls.filter((c) => c === 'GET /auth/session')).toHaveLength(2); // bounded
  });
});

describe('signup', () => {
  it('creates the account once and confirms the session', async () => {
    let body: unknown;
    const { auth } = service({
      'GET /health': health,
      'POST /auth/signup': (init) => ((body = JSON.parse(String(init.body))), ok(sessionDto({ memberships: [] }), 201)),
      'GET /auth/session': () => ok(sessionDto({ memberships: [] })),
    });
    const s = await auth.signup({ name: ' Ada ', email: 't@example.test', password: 'long-enough-1', accountType: 'candidate' });
    expect(s.memberships).toEqual([]);
    expect(body).toEqual({ name: 'Ada', email: 't@example.test', password: 'long-enough-1', accountType: 'candidate' });
  });
  // 08D / FE-03: an uncertain signup is matched to the submitted address, never to whoever is signed in.
  it('an uncertain signup is accepted only when the confirmed session is the submitted account (normalised email)', async () => {
    const { auth, calls } = service({ 'GET /health': health, 'POST /auth/signup': hang, 'GET /auth/session': () => ok(sessionDto({ memberships: [] })) });
    const s = await auth.signup({ name: 'Test', email: '  T@Example.TEST ', password: 'long-enough-1', accountType: 'candidate' });
    expect(s.user.email).toBe('t@example.test');
    expect(calls.filter((c) => c === 'POST /auth/signup')).toHaveLength(1);
  });
  it('an uncertain signup with a different signed-in account is unresolved, keeps that session and is never resent', async () => {
    const { auth, calls } = service({ 'GET /health': health, 'POST /auth/signup': hang, 'GET /auth/session': () => ok(sessionDto()) });
    const e = (await auth.signup({ name: 'New', email: 'new@example.test', password: 'long-enough-1', accountType: 'candidate' }).catch((x) => x)) as ApiError;
    expect(e).toBeInstanceOf(SignupIdentityMismatchError);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.message).toMatch(/still signed in to a different account/);
    expect(e.message).not.toMatch(/t@example\.test|new@example\.test/); // no identity in the message
    expect(calls.filter((c) => c === 'POST /auth/signup')).toHaveLength(1);
    expect(calls.filter((c) => c === 'POST /auth/logout')).toHaveLength(0);
  });
  it('a completed signup whose confirmed session is another account is not accepted either', async () => {
    const { auth, calls } = service({ 'GET /health': health, 'POST /auth/signup': () => ok(sessionDto(), 201), 'GET /auth/session': () => ok(sessionDto()) });
    await expect(auth.signup({ name: 'New', email: 'new@example.test', password: 'long-enough-1', accountType: 'organization' })).rejects.toBeInstanceOf(SignupIdentityMismatchError);
    expect(calls.filter((c) => c === 'POST /auth/signup')).toHaveLength(1);
  });
  it('an uncertain signup with no session stays unconfirmed (no second signup)', async () => {
    const { auth, calls } = service({ 'GET /health': health, 'POST /auth/signup': hang, 'GET /auth/session': anon });
    const e = (await auth.signup({ name: 'New', email: 'new@example.test', password: 'long-enough-1', accountType: 'candidate' }).catch((x) => x)) as ApiError;
    expect(e).not.toBeInstanceOf(SignupIdentityMismatchError);
    expect(e.message).toMatch(/could not confirm whether this completed/);
    expect(calls.filter((c) => c === 'POST /auth/signup')).toHaveLength(1);
  });
  it('normalises emails the way the backend does', () => {
    expect(normalizeEmail('  Ada@Example.TEST ')).toBe('ada@example.test');
  });
  it('reports duplicates with the backend’s neutral message', async () => {
    const { auth } = service({ 'GET /health': health, 'POST /auth/signup': () => err(409, 'CONFLICT', 'We could not create an account with these details.') });
    await expect(auth.signup({ name: 'A', email: 'a@example.test', password: 'long-enough-1', accountType: 'organization' })).rejects.toMatchObject({ category: 'conflict' });
  });
});

describe('logout', () => {
  it('is confirmed only when the server revokes the session and a re-check is signed out', async () => {
    const { auth, calls } = service({ 'POST /auth/logout': () => ok(null), 'GET /auth/session': anon });
    expect(await auth.logout()).toEqual({ serverConfirmed: true });
    expect(calls).toEqual(['POST /auth/logout', 'GET /auth/session']);
  });
  it('treats an already-ended session (401) as confirmed', async () => {
    const { auth } = service({ 'POST /auth/logout': anon, 'GET /auth/session': anon });
    expect((await auth.logout()).serverConfirmed).toBe(true);
  });
  it('reports an unconfirmed logout without throwing (local sign-out still proceeds)', async () => {
    const offline = service({ 'POST /auth/logout': () => Promise.reject(new TypeError('offline')), 'GET /auth/session': () => Promise.reject(new TypeError('offline')) });
    const r = await offline.auth.logout();
    expect(r.serverConfirmed).toBe(false);
    expect(r.error?.category).toBe('network');
    const stillIn = service({ 'POST /auth/logout': () => ok(null), 'GET /auth/session': () => ok(sessionDto()) });
    expect((await stillIn.auth.logout()).serverConfirmed).toBe(false);
  });
});

describe('organisation switching', () => {
  const current = { status: 'authenticated', user: { id: 'u1', displayName: 'T', email: 't@example.test' }, memberships: [{ organizationId: 'org-a', roles: ['hr-manager'] }, { organizationId: 'org-b', roles: ['org-admin'] }], activeOrganizationId: null, onboardingComplete: true } as AuthenticatedSession;

  it('rejects organisations outside the session memberships without calling the backend', async () => {
    const { auth, calls } = service({});
    await expect(auth.switchOrganization(current, 'org-evil')).rejects.toMatchObject({ category: 'forbidden' });
    expect(calls).toEqual([]);
  });
  it('switches, then confirms the authoritative session', async () => {
    let sent: unknown;
    const { auth, calls } = service({
      'GET /health': health,
      'PUT /auth/session/active-organization': (init) => ((sent = JSON.parse(String(init.body))), ok(sessionDto({ activeOrganizationId: 'org-b' }))),
      'GET /auth/session': () => ok(sessionDto({ activeOrganizationId: 'org-b' })),
    });
    const s = await auth.switchOrganization(current, 'org-b');
    expect(sent).toEqual({ organizationId: 'org-b' });
    expect(s.activeOrganizationId).toBe('org-b');
    expect(calls).toEqual(['GET /health', 'PUT /auth/session/active-organization', 'GET /auth/session']);
  });
  it('fails when the backend refuses or the confirmed session does not reflect the switch', async () => {
    const refused = service({ 'GET /health': health, 'PUT /auth/session/active-organization': () => err(403, 'FORBIDDEN', 'You are not an active member of this organisation') });
    await expect(refused.auth.switchOrganization(current, 'org-a')).rejects.toMatchObject({ category: 'forbidden' });
    const mismatch = service({ 'GET /health': health, 'PUT /auth/session/active-organization': () => ok(sessionDto()), 'GET /auth/session': () => ok(sessionDto({ activeOrganizationId: null })) });
    await expect(mismatch.auth.switchOrganization(current, 'org-a')).rejects.toMatchObject({ category: 'unexpected-response' });
  });
});

describe('password and email operations', () => {
  it('send the documented bodies once', async () => {
    const bodies: Record<string, unknown> = {};
    const capture = (k: string, status = 200): Route => (init) => ((bodies[k] = init.body ? JSON.parse(String(init.body)) : null), ok(null, status));
    const { auth } = service({
      'GET /health': health,
      'POST /auth/password/forgot': capture('forgot', 202),
      'POST /auth/password/reset': capture('reset'),
      'POST /auth/password/change': capture('change'),
      'POST /auth/email/verify': capture('verify'),
      'POST /auth/email/resend': capture('resend', 202),
    });
    await auth.forgotPassword(' a@example.test ');
    await auth.resetPassword('t'.repeat(32), 'new-password-1');
    await auth.changePassword('old-password', 'new-password-1');
    await auth.verifyEmail('v'.repeat(32));
    await auth.resendVerification();
    expect(bodies).toEqual({
      forgot: { email: 'a@example.test' },
      reset: { token: 't'.repeat(32), password: 'new-password-1' },
      change: { currentPassword: 'old-password', newPassword: 'new-password-1' },
      verify: { token: 'v'.repeat(32) },
      resend: null,
    });
  });
  it('keeps structured token errors (code, field) for invalid, expired and used links, and Retry-After for rate limits', async () => {
    const { auth } = service({
      'GET /health': health,
      'POST /auth/email/verify': () => err(400, 'VALIDATION_FAILED', 'This link has already been used', { token: 'Already used' }),
      'POST /auth/email/resend': () => new Response(JSON.stringify({ success: false, message: 'Too many requests', error: { code: 'RATE_LIMITED' } }), { status: 429, headers: { 'content-type': 'application/json', 'Retry-After': '120' } }),
    });
    await expect(auth.verifyEmail('v'.repeat(43))).rejects.toMatchObject({ category: 'validation', code: 'VALIDATION_FAILED', fields: { token: 'Already used' } });
    await expect(auth.resendVerification()).rejects.toMatchObject({ category: 'rate-limited', retryAfterMs: 120_000 });
  });
  it('surfaces invalid/expired tokens and wrong current passwords as validation errors with fields', async () => {
    const { auth } = service({
      'GET /health': health,
      'POST /auth/password/reset': () => err(400, 'VALIDATION_FAILED', 'This link is invalid or has expired', { token: 'Invalid or expired' }),
      'POST /auth/password/change': () => err(400, 'VALIDATION_FAILED', 'Current password is incorrect', { currentPassword: 'Incorrect' }),
    });
    await expect(auth.resetPassword('t'.repeat(32), 'new-password-1')).rejects.toMatchObject({ category: 'validation', fields: { token: 'Invalid or expired' } });
    await expect(auth.changePassword('x', 'new-password-1')).rejects.toMatchObject({ category: 'validation', fields: { currentPassword: 'Incorrect' } });
  });
  it('validates inputs against the documented rules', () => {
    expect(validateEmail('')).toMatch(/Enter your email/);
    expect(validateEmail('nope')).toMatch(/valid email/);
    expect(validateEmail('a@b.co')).toBeNull();
    expect(validateNewPassword('short')).toMatch(/at least 10/);
    expect(validateNewPassword('a'.repeat(129))).toMatch(/at most 128/);
    expect(validateNewPassword('ten-chars!')).toBeNull();
    expect(isPlausibleToken('abc')).toBe(false);
    expect(isPlausibleToken('a'.repeat(20))).toBe(true);
    expect(isPlausibleToken(`${'a'.repeat(20)}<script>`)).toBe(false);
  });
});

// ── access model ─────────────────────────────────────────────────────────
describe('access model', () => {
  const s = (over: Partial<AuthenticatedSession> = {}): AuthenticatedSession => ({
    status: 'authenticated',
    user: { id: 'u1', displayName: 'T', email: 't@example.test' },
    memberships: [],
    activeOrganizationId: null,
    onboardingComplete: true,
    ...over,
  });
  const member = (id: string, roles: AuthenticatedSession['memberships'][number]['roles']) => ({ organizationId: id, roles });

  it('routes each identity to the right home without auto-selecting organisations', () => {
    expect(homePathFor(null)).toBe('/login');
    expect(homePathFor(s())).toBe('/app');
    expect(homePathFor(s({ memberships: [member('a', ['employee'])] }))).toBe('/select-organization');
    expect(homePathFor(s({ memberships: [member('a', ['employee']), member('b', ['org-admin'])] }))).toBe('/select-organization');
    expect(homePathFor(s({ memberships: [member('a', ['employee'])], activeOrganizationId: 'a' }))).toBe('/org');
    expect(homePathFor(s({ memberships: [member('a', ['employee'])], activeOrganizationId: 'gone' }))).toBe('/select-organization');
  });

  it('derives roles and permissions from the active membership only (multi-role, multi-org)', () => {
    const multi = s({ memberships: [member('a', ['recruiter', 'manager']), member('b', ['org-admin'])], activeOrganizationId: 'a' });
    const a = accessFromSession(multi);
    expect(a.roles).toEqual(['recruiter', 'manager']);
    expect(a.permissions.has('recruitment.manage')).toBe(true);
    expect(a.permissions.has('hr.leave.approve')).toBe(true); // via manager
    expect(a.permissions.has('payroll.view')).toBe(false); // not granted by a broadly related role
    expect(a.permissions.has('org.settings.manage')).toBe(false); // admin only in org b
    expect(accessFromSession(s()).permissions.size).toBe(0);
  });

  it('decides route access: sign-in, organisation context and permission', () => {
    const emp = s({ memberships: [member('a', ['employee'])], activeOrganizationId: 'a' });
    expect(decideRoute({ auth: 'session' }, null)).toEqual({ kind: 'sign-in' });
    expect(decideRoute({ auth: 'session' }, s())).toEqual({ kind: 'allow' });
    expect(decideRoute({ auth: 'organization' }, s())).toEqual({ kind: 'no-organization' });
    expect(decideRoute({ auth: 'organization' }, s({ memberships: [member('a', ['employee'])] }))).toEqual({ kind: 'select-organization' });
    expect(decideRoute({ auth: 'organization', permission: 'self.service' }, emp)).toEqual({ kind: 'allow' });
    expect(decideRoute({ auth: 'organization', permission: 'payroll.view' }, emp)).toEqual({ kind: 'forbidden', permission: 'payroll.view' });
  });

  it('accepts only safe internal return paths (open-redirect prevention)', () => {
    expect(safeReturnPath('/app/jobs?district=tech')).toBe('/app/jobs?district=tech');
    expect(safeReturnPath('/city/?district=plaza')).toBe('/city/?district=plaza');
    expect(safeReturnPath('/org/payroll?token=abc&x=1')).toBe('/org/payroll?x=1');
    expect(safeReturnPath('/games/invitations?gameSession=s1&invite=i1')).toBe('/games/invitations?gameSession=s1&invite=i1'); // G06 sign-in return
    expect(safeReturnPath('/gamesx')).toBeNull();
    for (const bad of ['https://evil.test', '//evil.test/app', '/\\evil.test', '/app\\..\\x', 'javascript:alert(1)', '/login', '/reset-password?token=x', '/admin', '', '/app\u0000', '/%2F%2Fevil.test']) {
      expect(safeReturnPath(bad), bad).toBeNull();
    }
    expect(safeReturnPath(`/app?${'a'.repeat(600)}`)).toBeNull();
  });

  it('chooses the post-login destination from the return path and the user’s access', () => {
    const cand = s();
    const memberNoActive = s({ memberships: [member('a', ['employee'])] });
    expect(postLoginPath(cand, '/app/jobs')).toBe('/app/jobs');
    expect(postLoginPath(cand, '/org/payroll')).toBe('/app'); // not a member: never sent to an org page
    expect(postLoginPath(memberNoActive, '/org/people')).toBe('/select-organization?next=%2Forg%2Fpeople');
    expect(postLoginPath(cand, 'https://evil.test')).toBe('/app');
  });
});

// ── cache isolation & stale responses ────────────────────────────────────
describe('session isolation', () => {
  it('User A signs out and User B signs in: A’s private data is removed', async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.user('api', 'user-a', 'applications'), ['a-private']);
    qc.setQueryData(queryKeys.sessionScoped('api', 'city-me'), { displayName: 'A' });
    qc.setQueryData(queryKeys.public('api', 'jobs'), ['public']);
    const a = { userId: 'user-a', activeOrganizationId: null };
    expect(await reconcileSessionCache(qc, a, { userId: null, activeOrganizationId: null })).toBe('user-changed');
    expect(qc.getQueryData(queryKeys.user('api', 'user-a', 'applications'))).toBeUndefined();
    expect(qc.getQueryData(queryKeys.sessionScoped('api', 'city-me'))).toBeUndefined();
    expect(qc.getQueryData(queryKeys.public('api', 'jobs'))).toEqual(['public']);
  });

  it('a response started under an old session or organisation is discarded after the change', async () => {
    const epoch = createSessionEpoch();
    let release!: (v: string) => void;
    const slow = epoch.guard(() => new Promise<string>((r) => (release = r)));
    const p = slow();
    epoch.advance(); // logout / organisation switch happened meanwhile
    release('old-session-data');
    await expect(p).rejects.toMatchObject({ category: 'aborted', operation: 'session-changed' });

    const qc = new QueryClient();
    const key = queryKeys.org('api', 'u1', 'org-a', 'employees');
    let finish!: (v: string[]) => void;
    const fetching = qc.fetchQuery({ queryKey: key, queryFn: epoch.guard(() => new Promise<string[]>((r) => (finish = r))), retry: false });
    await Promise.resolve();
    epoch.advance();
    await reconcileSessionCache(qc, { userId: 'u1', activeOrganizationId: 'org-a' }, { userId: 'u1', activeOrganizationId: 'org-b' });
    finish(['org-a employee']);
    await fetching.catch(() => undefined);
    expect(qc.getQueryData(key)).toBeUndefined();
  });

  it('sessionIdentity ignores anything but the authoritative session', () => {
    expect(sessionIdentity(null)).toEqual({ userId: null, activeOrganizationId: null });
    expect(sessionIdentity({ status: 'anonymous' })).toEqual({ userId: null, activeOrganizationId: null });
  });
});

describe('city identity', () => {
  it('maps signed-in visitors, signed-out (null), and falls back to the default avatar for an invalid one', () => {
    expect(adaptCityMe(null, 'GET /city/me')).toBeNull();
    const v = adaptCityMe({ displayName: 'Tolu', level: 3, levelProgress: 0.4, avatar: DEFAULT_AVATAR }, 'GET /city/me')!;
    expect(v).toMatchObject({ displayName: 'Tolu', level: 3, avatarFromProfile: true });
    expect(v).not.toHaveProperty('email');
    const bad = adaptCityMe({ displayName: 'X', level: 1, levelProgress: 2, avatar: { body: 9 } as never }, 'GET /city/me')!;
    expect(bad).toMatchObject({ avatar: DEFAULT_AVATAR, avatarFromProfile: false, levelProgress: 1 });
  });
});

// ── 08D / FE-04: advisory verification event on the auth channel ──────────
describe('auth channel advisory events', () => {
  it('delivers email-verified only to listeners that opt in, with no identity', async () => {
    const sender = createAuthChannel();
    const city = createAuthChannel();
    const web = createAuthChannel();
    const cityEvents: string[] = [];
    const webEvents: string[] = [];
    city.subscribe((t) => cityEvents.push(t));
    web.subscribe((t) => webEvents.push(t), { advisory: true });
    sender.post('email-verified');
    sender.post('signed-out');
    await vi.waitFor(() => expect(webEvents).toEqual(['email-verified', 'signed-out']));
    await vi.waitFor(() => expect(cityEvents).toEqual(['signed-out']));
    for (const c of [sender, city, web]) c.close();
  });
});
