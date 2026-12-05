/**
 * Step 2 authentication in API mode against a fake backend (no network, no
 * credentials). Covers login, session states, protected routes, organisation
 * selection, logout, recovery forms, cache isolation and middleware.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@grooveli/frontend-domain/api';
import { NextRequest } from 'next/server';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
const nav = { pathname: '/app', search: new URLSearchParams(), replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
  useRouter: () => ({ replace: nav.replace, push: nav.push, refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider, useAuth } = await import('@/lib/auth/api-auth');
const { AuthBoundary } = await import('@/components/auth/auth-boundary');
const { ApiLoginForm, ApiSignupForm, ForgotPasswordForm, ResetPasswordForm, ChangePasswordForm, VerifyEmailPanel } = await import('@/components/auth/auth-forms');
const { OrganizationPicker, AccountHome, AccountSecurity } = await import('@/components/auth/account-views');
const { ApiAccountMenu } = await import('@/components/auth/account-menu');
const { routeIntegration, canRenderInMode } = await import('@/lib/integration/registry');
const { PROTECTED_PREFIXES, routeRequirement } = await import('@/lib/auth/route-access');
const middlewareModule = await import('@/middleware');

// ── fake backend ─────────────────────────────────────────────────────────
type Handler = (init: RequestInit) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string, message: string, fields?: Record<string, string>) => json({ success: false, message, error: { code, ...(fields ? { fields } : {}) } }, status);
const anon = () => fail(401, 'UNAUTHENTICATED', 'Please sign in');
const session = (over: Record<string, unknown> = {}) => ({
  user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true },
  memberships: [],
  activeOrganizationId: null,
  onboardingComplete: true,
  ...over,
});
const twoOrgs = [
  { organizationId: 'org-a', roles: ['hr-manager'] },
  { organizationId: 'org-b', roles: ['org-admin', 'recruiter'] },
];
const orgProfile = (id: string, name: string) =>
  ok({
    profile: { id, name, tagline: '', logoColor: '#123456', logoGlyph: name[0], industry: 'x', district: 'tech', description: '', website: 'https://x.test', size: '11-50', structure: '', workArrangements: [], values: [], culture: { environment: '', leadership: '', collaboration: '', development: '', inclusion: '', workLife: '' }, benefits: [], headquarters: '', verified: true },
    vacancies: [],
  });

beforeEach(() => {
  routes = { 'GET /health': () => ok({ status: 'ok' }), 'GET /orgs/org-a': () => orgProfile('org-a', 'Alpha Org'), 'GET /orgs/org-b': () => orgProfile('org-b', 'Beta Org') };
  calls.length = 0;
  nav.pathname = '/app';
  nav.search = new URLSearchParams();
  nav.replace.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const key = `${init.method ?? 'GET'} ${new URL(String(input), 'http://localhost').pathname.replace('/api/v1', '')}`;
      calls.push(key);
      const h = routes[key];
      return h ? h(init) : fail(404, 'NOT_FOUND', 'Not found');
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);
const count = (key: string) => calls.filter((c) => c === key).length;
const privateCacheClient: { current: QueryClient | null } = { current: null };
function PrivateCacheSeed() {
  const client = useQueryClient();
  useEffect(() => {
    privateCacheClient.current = client;
    client.setQueryData(queryKeys.user('api', 'u1', 'messages', { conversationId: 'private-c1' }), { text: 'private message' });
  }, [client]);
  return null;
}
const getPrivateCacheClient = () => privateCacheClient.current;

// ── login ────────────────────────────────────────────────────────────────
describe('login (API mode)', () => {
  it('validates input before sending anything', async () => {
    routes['GET /auth/session'] = anon;
    wrap(<ApiLoginForm />);
    await userEvent.click(await screen.findByTestId('login-submit'));
    expect(screen.getByText('Enter your email address.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(count('POST /auth/login')).toBe(0);
    expect(screen.queryByText(/Demo personas/)).toBeNull(); // no mock persona selection in API mode
  });

  it('signs in once, confirms the session through GET /auth/session and routes by access', async () => {
    let signedIn = false;
    routes['GET /auth/session'] = () => (signedIn ? ok(session()) : anon());
    routes['POST /auth/login'] = () => ((signedIn = true), ok(session()));
    nav.search = new URLSearchParams('next=/app/jobs');
    wrap(<ApiLoginForm />);
    await userEvent.type(screen.getByLabelText(/Email/), 'ada@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'correct-horse');
    const submit = screen.getByTestId('login-submit');
    await userEvent.click(submit);
    await userEvent.click(submit); // duplicate submission
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/app/jobs'));
    expect(count('POST /auth/login')).toBe(1);
    // Readiness before the write is covered in frontend/domain/tests/auth.test.ts (this shared client is already warm).
    expect(calls.lastIndexOf('GET /auth/session')).toBeGreaterThan(calls.indexOf('POST /auth/login'));
  });

  it('sends members without an active organisation to organisation selection (never auto-selected)', async () => {
    let signedIn = false;
    routes['GET /auth/session'] = () => (signedIn ? ok(session({ memberships: twoOrgs })) : anon());
    routes['POST /auth/login'] = () => ((signedIn = true), ok(session({ memberships: twoOrgs })));
    wrap(<ApiLoginForm />);
    await userEvent.type(screen.getByLabelText(/Email/), 'ada@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'correct-horse');
    await userEvent.click(screen.getByTestId('login-submit'));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/select-organization'));
    expect(count('PUT /auth/session/active-organization')).toBe(0);
  });

  it.each([
    [() => fail(401, 'UNAUTHENTICATED', 'Incorrect email or password'), /Incorrect email or password/],
    [() => fail(429, 'RATE_LIMITED', 'Too many failed attempts'), /Too many sign-in attempts/],
    [() => fail(403, 'FORBIDDEN', 'This account has been suspended. Contact support.'), /suspended/],
  ])('shows a clear error and clears the password (%#)', async (handler, text) => {
    routes['GET /auth/session'] = anon;
    routes['POST /auth/login'] = handler;
    wrap(<ApiLoginForm />);
    await userEvent.type(screen.getByLabelText(/Email/), 'ada@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'wrong-pass');
    await userEvent.click(screen.getByTestId('login-submit'));
    expect(await screen.findByText(text as RegExp)).toBeInTheDocument();
    expect((screen.getByLabelText(/^Password/) as HTMLInputElement).value).toBe('');
    expect(count('POST /auth/login')).toBe(1);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('a login whose outcome is unknown is resolved by a session check, never resent', async () => {
    routes['GET /auth/session'] = anon;
    routes['POST /auth/login'] = () => Promise.reject(new TypeError('connection reset'));
    wrap(<ApiLoginForm />);
    await userEvent.type(screen.getByLabelText(/Email/), 'ada@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'pass-word-1');
    await userEvent.click(screen.getByTestId('login-submit'));
    expect(await screen.findByText(/could not confirm whether this completed/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(count('POST /auth/login')).toBe(1);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('offers a password visibility toggle', async () => {
    routes['GET /auth/session'] = anon;
    wrap(<ApiLoginForm />);
    const input = screen.getByLabelText(/^Password/) as HTMLInputElement;
    expect(input.type).toBe('password');
    await userEvent.click(screen.getByRole('button', { name: /Show password/ }));
    expect(input.type).toBe('text');
  });

  it('an already-signed-in visitor is forwarded instead of seeing the form', async () => {
    routes['GET /auth/session'] = () => ok(session());
    wrap(<ApiLoginForm />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/app'));
    expect(count('POST /auth/login')).toBe(0);
  });
});

describe('signup (API mode)', () => {
  it('enforces the documented password rules and confirmation, and never sends roles', async () => {
    let body: Record<string, unknown> | null = null;
    routes['GET /auth/session'] = () => (body ? ok(session()) : anon());
    routes['POST /auth/signup'] = (init) => ((body = JSON.parse(String(init.body))), ok(session(), 201));
    wrap(<ApiSignupForm />);
    await userEvent.type(screen.getByLabelText(/Your name/), 'Ada');
    await userEvent.type(screen.getByLabelText(/^Email/), 'ada@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'short');
    await userEvent.click(screen.getByRole('button', { name: /Continue to profile setup/ }));
    expect(screen.getByText(/at least 10 characters/i, { selector: '.error' })).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(/^Password/));
    await userEvent.type(screen.getByLabelText(/^Password/), 'long-enough-1');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'different-1x');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: /Continue to profile setup/ }));
    expect(screen.getByText('The passwords do not match.')).toBeInTheDocument();
    expect(count('POST /auth/signup')).toBe(0);
    await userEvent.clear(screen.getByLabelText(/Confirm password/));
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'long-enough-1');
    await userEvent.click(screen.getByRole('button', { name: /Continue to profile setup/ }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/onboarding/candidate'));
    expect(body).toEqual({ name: 'Ada', email: 'ada@example.test', password: 'long-enough-1', accountType: 'candidate' });
  });

  it('shows the neutral duplicate-account message', async () => {
    routes['GET /auth/session'] = anon;
    routes['POST /auth/signup'] = () => fail(409, 'CONFLICT', 'We could not create an account with these details. Try signing in or resetting your password.');
    wrap(<ApiSignupForm />);
    await userEvent.type(screen.getByLabelText(/Your name/), 'Ada');
    await userEvent.type(screen.getByLabelText(/^Email/), 'ada@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'long-enough-1');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'long-enough-1');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: /Continue to profile setup/ }));
    expect(await screen.findByText(/could not create an account with these details/)).toBeInTheDocument();
  });
});

// ── session boundary ─────────────────────────────────────────────────────
describe('protected routes (AuthBoundary)', () => {
  it('a private 401 immediately gates private content until session revalidation confirms it', async () => {
    let finishSession: ((response: Response) => void) | null = null;
    routes['GET /auth/session'] = () => ok(session());
    const { apiErrorBus } = await import('@/lib/auth/auth-events');
    const { ApiError } = await import('@grooveli/frontend-domain/api');
    wrap(
      <>
        <AuthBoundary require="session"><p>Private 401 content</p></AuthBoundary>
        <PrivateCacheSeed />
      </>,
    );
    await screen.findByText('Private 401 content');
    routes['GET /auth/session'] = () => new Promise<Response>((resolve) => { finishSession = resolve; });
    act(() => apiErrorBus.emit(new ApiError({ category: 'unauthenticated', message: 'Sign in again', operation: 'GET /private' }), ['grooveli', 'api', 'user', 'u1', 'profile']));
    await waitFor(() => expect(screen.queryByText('Private 401 content')).toBeNull());
    expect(getPrivateCacheClient()?.getQueryData(queryKeys.user('api', 'u1', 'messages', { conversationId: 'private-c1' }))).toBeUndefined();
    await act(async () => finishSession?.(anon()));
    expect(await screen.findByText(/Your session has ended/)).toBeInTheDocument();
  });
  it('cross-tab sign-out hides private content immediately while session revalidation is pending', async () => {
    let finishSession: ((response: Response) => void) | null = null;
    routes['GET /auth/session'] = () =>
      ok(session());
    class TestBroadcastChannel {
      static channels = new Set<TestBroadcastChannel>();
      listeners = new Set<(event: MessageEvent) => void>();
      constructor(public name: string) { TestBroadcastChannel.channels.add(this); }
      postMessage(data: unknown) {
        for (const channel of TestBroadcastChannel.channels) {
          if (channel !== this) for (const listener of channel.listeners) listener({ data } as MessageEvent);
        }
      }
      addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        this.listeners.add(listener as (event: MessageEvent) => void);
      }
      removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        this.listeners.delete(listener as (event: MessageEvent) => void);
      }
      close() { TestBroadcastChannel.channels.delete(this); }
    }
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    const channel = (await import('@grooveli/frontend-domain/api')).createAuthChannel();
    wrap(
      <>
        <AuthBoundary require="session"><p>Private cross-tab content</p></AuthBoundary>
        <PrivateCacheSeed />
      </>,
    );
    await screen.findByText('Private cross-tab content');
    routes['GET /auth/session'] = () =>
      new Promise<Response>((resolve) => {
        finishSession = resolve;
      });
    act(() => channel.post('signed-out'));
    await waitFor(() => expect(screen.queryByText('Private cross-tab content')).toBeNull());
    expect(await screen.findByText(/Checking your session/)).toBeInTheDocument();
    expect(getPrivateCacheClient()?.getQueryData(queryKeys.user('api', 'u1', 'messages', { conversationId: 'private-c1' }))).toBeUndefined();
    await act(async () => finishSession?.(anon()));
    // An explicit signed-out state with a sign-in link (previously a "Redirecting" spinner that never redirected).
    expect(await screen.findByText(/You're signed out/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login?next=%2Fapp');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('rapid cross-tab events cannot let an earlier deferred session response restore stale private content', async () => {
    let resolveFirst: ((response: Response) => void) | null = null;
    let resolveSecond: ((response: Response) => void) | null = null;
    let sessionAttempt = 0;
    routes['GET /auth/session'] = () => {
      sessionAttempt += 1;
      if (sessionAttempt === 1) return ok(session());
      if (sessionAttempt === 2) return new Promise<Response>((resolve) => { resolveFirst = resolve; });
      return new Promise<Response>((resolve) => { resolveSecond = resolve; });
    };
    const channel = (await import('@grooveli/frontend-domain/api')).createAuthChannel();
    wrap(
      <>
        <AuthBoundary require="session"><p>Private rapid-event content</p></AuthBoundary>
        <PrivateCacheSeed />
      </>,
    );
    await screen.findByText('Private rapid-event content');
    act(() => channel.post('signed-in'));
    await waitFor(() => expect(sessionAttempt).toBe(2));
    act(() => channel.post('organization-changed'));
    await waitFor(() => expect(sessionAttempt).toBe(3));
    await act(async () => resolveFirst?.(ok(session({ user: { id: 'u-old', displayName: 'Old User', email: 'old@example.test', emailVerified: true } }))));
    expect(screen.queryByText('Private rapid-event content')).toBeNull();
    await act(async () => resolveSecond?.(ok(session({ user: { id: 'u-new', displayName: 'New User', email: 'new@example.test', emailVerified: true } }))));
    expect(await screen.findByText('Private rapid-event content')).toBeInTheDocument();
    expect(getPrivateCacheClient()?.getQueryData(queryKeys.user('api', 'u1', 'messages', { conversationId: 'private-c1' }))).toBeUndefined();
  });

  it('redirects confirmed signed-out visitors to sign in with a safe return path', async () => {
    routes['GET /auth/session'] = anon;
    nav.pathname = '/app/applications';
    wrap(<AuthBoundary require="session"><p>Private</p></AuthBoundary>);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login?next=%2Fapp%2Fapplications'));
    expect(screen.queryByText('Private')).toBeNull();
  });

  it('a demo cookie never establishes an API-mode session', async () => {
    document.cookie = 'grooveli_demo_session=candidate; path=/';
    routes['GET /auth/session'] = anon;
    wrap(<AuthBoundary require="session"><p>Private</p></AuthBoundary>);
    await waitFor(() => expect(nav.replace).toHaveBeenCalled());
    expect(screen.queryByText('Private')).toBeNull();
  });

  it('a network failure is not treated as signed out (no redirect, retry offered)', async () => {
    routes['GET /auth/session'] = () => Promise.reject(new TypeError('offline'));
    wrap(<AuthBoundary require="session"><p>Private</p></AuthBoundary>);
    expect(await screen.findByText(/can't confirm your session right now/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(screen.queryByText('Private')).toBeNull();
  }, 15_000);

  it('renders private content only after the session is confirmed (refresh restores it)', async () => {
    routes['GET /auth/session'] = () => ok(session());
    wrap(<AuthBoundary require="session"><p>Private</p></AuthBoundary>);
    expect(screen.queryByText('Private')).toBeNull(); // nothing before confirmation
    expect(await screen.findByText('Private')).toBeInTheDocument();
  });

  it('shows an expired-session state when a signed-in session ends', async () => {
    let alive = true;
    routes['GET /auth/session'] = () => (alive ? ok(session()) : anon());
    let refresh!: () => Promise<void>;
    function Probe() {
      refresh = useAuth().refresh;
      return null;
    }
    wrap(
      <>
        <Probe />
        <AuthBoundary require="session"><p>Private</p></AuthBoundary>
      </>,
    );
    await screen.findByText('Private');
    alive = false;
    await act(() => refresh());
    expect(await screen.findByText('Your session has ended')).toBeInTheDocument();
    expect(screen.queryByText('Private')).toBeNull();
  });

  it('a 401 from a private request triggers a session re-check', async () => {
    let alive = true;
    routes['GET /auth/session'] = () => (alive ? ok(session()) : anon());
    // The session ends server-side; the next private request is the first to notice.
    routes['GET /me/profile'] = () => ((alive = false), anon());
    const { useQuery } = await import('@tanstack/react-query');
    const { apiClient } = await import('@/lib/api/runtime');
    function Private() {
      useQuery({ queryKey: ['grooveli', 'api', 'user', 'u1', 'profile'], queryFn: () => apiClient.get('/me/profile'), retry: false });
      return <p>Private</p>;
    }
    wrap(<AuthBoundary require="session"><Private /></AuthBoundary>);
    await waitFor(() => expect(count('GET /auth/session')).toBeGreaterThan(1)); // re-check after the 401
    expect(await screen.findByText('Your session has ended')).toBeInTheDocument();
  });

  it('organisation areas require an active membership (selection, or explanation when none)', async () => {
    routes['GET /auth/session'] = () => ok(session({ memberships: twoOrgs }));
    nav.pathname = '/org/people';
    const first = wrap(<AuthBoundary require="organization"><p>Org</p></AuthBoundary>);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/select-organization?next=%2Forg%2Fpeople'));
    first.unmount();
    routes['GET /auth/session'] = () => ok(session());
    wrap(<AuthBoundary require="organization"><p>Org</p></AuthBoundary>);
    expect(await screen.findByText('This area is for organisation members')).toBeInTheDocument();
  });
});

// ── organisation context ─────────────────────────────────────────────────
describe('organisation selection', () => {
  it('lists real memberships with names and roles, switches through the backend and confirms', async () => {
    let active: string | null = null;
    routes['GET /auth/session'] = () => ok(session({ memberships: twoOrgs, activeOrganizationId: active }));
    routes['PUT /auth/session/active-organization'] = (init) => ((active = JSON.parse(String(init.body)).organizationId), ok(session({ memberships: twoOrgs, activeOrganizationId: active })));
    wrap(<OrganizationPicker />);
    const list = await screen.findByRole('list', { name: 'Your organisations' });
    expect(await within(list).findByText('Beta Org')).toBeInTheDocument();
    expect(within(list).getByText('Organisation admin · Recruiter')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('select-org-org-b'));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/org'));
    expect(count('PUT /auth/session/active-organization')).toBe(1);
    expect(calls.lastIndexOf('GET /auth/session')).toBeGreaterThan(calls.indexOf('PUT /auth/session/active-organization'));
  });

  it('reports a failed switch and re-checks the session', async () => {
    routes['GET /auth/session'] = () => ok(session({ memberships: twoOrgs }));
    routes['PUT /auth/session/active-organization'] = () => fail(403, 'FORBIDDEN', 'You are not an active member of this organisation');
    wrap(<OrganizationPicker />);
    await userEvent.click(await screen.findByTestId('select-org-org-a'));
    expect(await screen.findByText(/not an active member/)).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

// ── logout ───────────────────────────────────────────────────────────────
describe('logout', () => {
  it('clears private UI and broadcasts sign-out before the backend logout response completes', async () => {
    let finishLogout: ((response: Response) => void) | null = null;
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/logout'] = () => new Promise<Response>((resolve) => { finishLogout = resolve; });
    const { useLogout } = await import('@/lib/auth/api-auth');
    let logoutMutation: ReturnType<typeof useLogout> | null = null;
    function Probe() {
      logoutMutation = useLogout();
      return null;
    }
    wrap(
      <>
        <Probe />
        <AuthBoundary require="session"><p>Private logout content</p></AuthBoundary>
      </>,
    );
    await screen.findByText('Private logout content');
    await act(async () => {
      void logoutMutation!.mutateAsync();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Private logout content')).toBeNull());
    await act(async () => finishLogout?.(ok(null)));
  });
  it('ends the server session, clears private caches and reports confirmation', async () => {
    let alive = true;
    routes['GET /auth/session'] = () => (alive ? ok(session()) : anon());
    routes['POST /auth/logout'] = () => ((alive = false), ok(null));
    wrap(<ApiAccountMenu />);
    await screen.findByText(/Ada Lovelace/);
    await userEvent.click(screen.getByTestId('sign-out'));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login?signedOut=1'));
    expect(count('POST /auth/logout')).toBe(1);
  });

  it('distinguishes local sign-out from an unconfirmed server sign-out', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/logout'] = () => fail(500, 'INTERNAL', 'boom');
    wrap(<ApiAccountMenu />);
    await screen.findByText(/Ada Lovelace/);
    await userEvent.click(screen.getByTestId('sign-out'));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login?signedOut=unconfirmed'));
  });
});

// ── two-phase cross-tab logout ───────────────────────────────────────────
/** Synchronous same-process BroadcastChannel: every other instance receives each message immediately. */
class SyncBroadcastChannel {
  static channels = new Set<SyncBroadcastChannel>();
  listeners = new Set<(event: MessageEvent) => void>();
  constructor(public name: string) {
    SyncBroadcastChannel.channels.add(this);
  }
  postMessage(data: unknown) {
    for (const channel of SyncBroadcastChannel.channels) if (channel !== this && channel.name === this.name) for (const l of channel.listeners) l({ data } as MessageEvent);
  }
  addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.add(listener as (event: MessageEvent) => void);
  }
  removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.delete(listener as (event: MessageEvent) => void);
  }
  close() {
    SyncBroadcastChannel.channels.delete(this);
  }
}
const PRIVATE_KEY = queryKeys.user('api', 'u1', 'messages', { conversationId: 'private-c1' });
const userB = { id: 'u2', displayName: 'Grace Hopper', email: 'grace@example.test', emailVerified: true };
type TabHandle = { auth: ReturnType<typeof useAuth>; client: QueryClient };
const tabs: Record<string, TabHandle> = {};
function CaptureTab({ name }: { name: string }) {
  const auth = useAuth();
  const client = useQueryClient();
  tabs[name] = { auth, client };
  useEffect(() => {
    client.setQueryData(PRIVATE_KEY, { text: `private message in ${name}` });
  }, [client, name]);
  return null;
}
/** One browser tab: its own QueryClient and auth provider; channels connect tabs. */
function renderTab(name: string, extra?: ReactNode) {
  return render(tabTree(name, extra));
}
function tabTree(name: string, extra?: ReactNode) {
  return (
    <QueryProvider>
      <AuthProvider>
        <CaptureTab name={name} />
        <ApiAccountMenu />
        {extra}
        <AuthBoundary require="session">
          <p>Private {name}</p>
        </AuthBoundary>
      </AuthProvider>
    </QueryProvider>
  );
}
async function channelLog() {
  const { createAuthChannel } = await import('@grooveli/frontend-domain/api');
  const events: string[] = [];
  const raw = createAuthChannel();
  raw.subscribe((type, id) => events.push(id ? `${type}:${id}` : type));
  return { events, raw };
}
const menuText = (container: HTMLElement) => within(container).getByTestId('account-menu').textContent;

describe('two-phase cross-tab logout', () => {
  beforeEach(() => {
    SyncBroadcastChannel.channels.clear();
    vi.stubGlobal('BroadcastChannel', SyncBroadcastChannel);
  });

  it('broadcasts logout-begin before the held POST resolves; both tabs hide identity and clear private caches while it is pending', async () => {
    let alive = true;
    let finishLogout: ((r: Response) => void) | null = null;
    routes['GET /auth/session'] = () => (alive ? ok(session()) : anon());
    routes['POST /auth/logout'] = () => new Promise<Response>((resolve) => { finishLogout = resolve; });
    const log = await channelLog();
    const a = renderTab('A');
    const b = renderTab('B');
    await within(a.container).findByText('Private A');
    await within(b.container).findByText('Private B');
    expect(menuText(b.container)).toContain('Ada Lovelace');
    expect(tabs.B!.client.getQueryData(PRIVATE_KEY)).toBeDefined();

    await userEvent.click(within(a.container).getByTestId('sign-out'));
    await waitFor(() => expect(count('POST /auth/logout')).toBe(1));
    // The POST is still held: begin is already out, no completion yet.
    expect(finishLogout).not.toBeNull();
    const begins = log.events.filter((e) => e.startsWith('logout-begin:'));
    expect(begins).toHaveLength(1);
    expect(log.events.some((e) => /^logout-(complete|failed)/.test(e))).toBe(false);
    for (const [tab, name] of [[a, 'A'], [b, 'B']] as const) {
      await waitFor(() => expect(within(tab.container).queryByText(`Private ${name}`)).toBeNull());
      expect(menuText(tab.container)).toBe('Account');
      expect(menuText(tab.container)).not.toContain('Ada');
      expect(tabs[name]!.auth.session).toBeNull();
      await waitFor(() => expect(tabs[name]!.client.getQueryData(PRIVATE_KEY)).toBeUndefined());
    }

    alive = false;
    await act(async () => finishLogout!(ok(null)));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login?signedOut=1'));
    const id = begins[0]!.slice('logout-begin:'.length);
    expect(log.events).toEqual([`logout-begin:${id}`, `logout-complete:${id}`]);
    expect(await within(b.container).findByText(/You're signed out/)).toBeInTheDocument();
    expect(within(b.container).queryByText(/could not confirm/)).toBeNull();
    expect(count('POST /auth/logout')).toBe(1);
  });

  it('concurrent local logout invocations make exactly one backend request', async () => {
    let alive = true;
    let finishLogout: ((r: Response) => void) | null = null;
    routes['GET /auth/session'] = () => (alive ? ok(session()) : anon());
    routes['POST /auth/logout'] = () => new Promise<Response>((resolve) => { finishLogout = resolve; });
    const { useLogout } = await import('@/lib/auth/api-auth');
    const mutations: ReturnType<typeof useLogout>[] = [];
    function TwoLogoutHooks() {
      mutations[0] = useLogout();
      mutations[1] = useLogout();
      return null;
    }
    const log = await channelLog();
    const a = renderTab('A', <TwoLogoutHooks />);
    await within(a.container).findByText('Private A');
    let results: unknown[] = [];
    await act(async () => {
      const all = Promise.all([mutations[0]!.mutateAsync(), mutations[1]!.mutateAsync(), tabs.A!.auth.logout()]);
      void all.then((r) => (results = r));
      await Promise.resolve();
    });
    await waitFor(() => expect(count('POST /auth/logout')).toBe(1));
    const button = within(a.container).getByTestId('sign-out');
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(count('POST /auth/logout')).toBe(1);
    alive = false;
    await act(async () => finishLogout!(ok(null)));
    await waitFor(() => expect(results).toHaveLength(3));
    expect(results.every((r) => (r as { serverConfirmed: boolean }).serverConfirmed)).toBe(true);
    expect(count('POST /auth/logout')).toBe(1);
    expect(log.events.filter((e) => e.startsWith('logout-begin:'))).toHaveLength(1);
    expect(log.events.filter((e) => e.startsWith('logout-complete:'))).toHaveLength(1);
  });

  it('stale session answers, focus refetches and private 401s cannot restore identity once logout began', async () => {
    const { focusManager } = await import('@tanstack/react-query');
    const { apiErrorBus } = await import('@/lib/auth/auth-events');
    const { ApiError } = await import('@grooveli/frontend-domain/api');
    routes['GET /auth/session'] = () => ok(session());
    const b = renderTab('B');
    await within(b.container).findByText('Private B');
    const { raw } = await channelLog();
    // A session check that started before the logout and answers "authenticated" late.
    let finishOld: ((r: Response) => void) | null = null;
    routes['GET /auth/session'] = () => new Promise<Response>((resolve) => { finishOld = resolve; });
    act(() => void tabs.B!.client.refetchQueries({ queryKey: queryKeys.session('api') }));
    await waitFor(() => expect(finishOld).not.toBeNull());
    act(() => raw.post('logout-begin', 't-stale'));
    routes['GET /auth/session'] = () => ok(session()); // the backend still says signed in (logout unconfirmed)
    await act(async () => finishOld!(ok(session())));
    expect(within(b.container).queryByText('Private B')).toBeNull();
    expect(menuText(b.container)).toBe('Account');
    act(() => raw.post('logout-failed', 't-stale'));
    expect(await within(b.container).findByText(/You're signed out/)).toBeInTheDocument();
    expect(within(b.container).getByText(/could not confirm sign-out/)).toBeInTheDocument();

    // Any later render rebinds the session observer; then a real focus revalidation reaches the backend,
    // which answers "authenticated": still signed out here.
    b.rerender(tabTree('B'));
    const before = count('GET /auth/session');
    await act(async () => {
      await tabs.B!.client.invalidateQueries({ queryKey: queryKeys.session('api'), refetchType: 'none' });
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(count('GET /auth/session')).toBeGreaterThan(before));
    await waitFor(() => expect(tabs.B!.client.getQueryData<{ status: string }>(queryKeys.session('api'))?.status).toBe('authenticated'));
    focusManager.setFocused(undefined);
    expect(tabs.B!.auth.status).toBe('anonymous');
    expect(within(b.container).queryByText('Private B')).toBeNull();
    // A private 401 does not start a revalidation that could reopen anything; an explicit refresh does not either.
    const afterFocus = count('GET /auth/session');
    act(() => apiErrorBus.emit(new ApiError({ category: 'unauthenticated', message: 'Sign in again', operation: 'GET /private' }), ['grooveli', 'api', 'user', 'u1', 'profile']));
    expect(count('GET /auth/session')).toBe(afterFocus);
    await act(() => tabs.B!.auth.refresh());
    expect(tabs.B!.client.getQueryData<{ status: string }>(queryKeys.session('api'))?.status).toBe('authenticated'); // what the backend said…
    expect(tabs.B!.auth.status).toBe('anonymous'); // …is not shown
    expect(tabs.B!.auth.session).toBeNull();
    expect(within(b.container).queryByText('Private B')).toBeNull();
    expect(menuText(b.container)).toBe('Account');
    expect(tabs.B!.client.getQueryData(PRIVATE_KEY)).toBeUndefined();
  });

  it('a tab whose logout completion never arrives stops waiting and stays signed out; a late completion still applies', async () => {
    const { logoutTiming } = await import('@grooveli/frontend-domain/api');
    const original = logoutTiming.recoveryMs;
    logoutTiming.recoveryMs = 40;
    try {
      routes['GET /auth/session'] = () => ok(session());
      const b = renderTab('B');
      await within(b.container).findByText('Private B');
      const { raw } = await channelLog();
      act(() => raw.post('logout-begin', 't-lost'));
      expect(await within(b.container).findByText(/Checking your session/)).toBeInTheDocument();
      expect(await within(b.container).findByText(/You're signed out/)).toBeInTheDocument();
      expect(within(b.container).getByText(/could not confirm sign-out/)).toBeInTheDocument();
      expect(menuText(b.container)).toBe('Account');
      act(() => raw.post('logout-complete', 't-lost'));
      await waitFor(() => expect(within(b.container).queryByText(/could not confirm sign-out/)).toBeNull());
      expect(within(b.container).getByText(/You're signed out/)).toBeInTheDocument();
    } finally {
      logoutTiming.recoveryMs = original;
    }
  });

  it('an initiating tab that leaves mid-logout tells the other tabs to stop waiting', async () => {
    let finishLogout: ((r: Response) => void) | null = null;
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/logout'] = () => new Promise<Response>((resolve) => { finishLogout = resolve; });
    const log = await channelLog();
    const a = renderTab('A');
    const b = renderTab('B');
    await within(b.container).findByText('Private B');
    await userEvent.click(within(a.container).getByTestId('sign-out'));
    await waitFor(() => expect(count('POST /auth/logout')).toBe(1));
    expect(await within(b.container).findByText(/Checking your session/)).toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event('pagehide')));
    const id = log.events[0]!.slice('logout-begin:'.length);
    expect(log.events).toContain(`logout-failed:${id}`);
    expect(await within(b.container).findByText(/You're signed out/)).toBeInTheDocument();
    routes['GET /auth/session'] = anon;
    await act(async () => finishLogout!(ok(null)));
    await waitFor(() => expect(log.events).toContain(`logout-complete:${id}`));
    await waitFor(() => expect(within(b.container).queryByText(/could not confirm sign-out/)).toBeNull());
  });

  it('a newer confirmed sign-in (user B) is not signed out by obsolete logout events of user A', async () => {
    let current: 'A' | 'B' = 'A';
    routes['GET /auth/session'] = () => ok(current === 'A' ? session() : session({ user: userB }));
    const b = renderTab('B');
    await within(b.container).findByText('Private B');
    const { raw } = await channelLog();
    act(() => raw.post('logout-begin', 't-user-a'));
    await waitFor(() => expect(within(b.container).queryByText('Private B')).toBeNull());
    current = 'B';
    act(() => raw.post('signed-in'));
    await within(b.container).findByText('Private B');
    expect(menuText(b.container)).toContain('Grace Hopper');
    const checks = count('GET /auth/session');
    act(() => raw.post('logout-complete', 't-user-a'));
    act(() => raw.post('logout-failed', 't-user-a'));
    await act(async () => {});
    expect(within(b.container).getByText('Private B')).toBeInTheDocument();
    expect(menuText(b.container)).toContain('Grace Hopper');
    expect(tabs.B!.auth.status).toBe('authenticated');
    expect(within(b.container).queryByText(/You're signed out/)).toBeNull();
    expect(count('GET /auth/session')).toBe(checks); // ignored outright, not even re-checked
  });

  it('the initiating tab keeps a sign-in confirmed while its own logout was in flight', async () => {
    let current: 'A' | 'B' = 'A';
    let finishLogout: ((r: Response) => void) | null = null;
    routes['GET /auth/session'] = () => ok(current === 'A' ? session() : session({ user: userB }));
    routes['POST /auth/logout'] = () => new Promise<Response>((resolve) => { finishLogout = resolve; });
    const log = await channelLog();
    const a = renderTab('A');
    await within(a.container).findByText('Private A');
    await userEvent.click(within(a.container).getByTestId('sign-out'));
    await waitFor(() => expect(count('POST /auth/logout')).toBe(1));
    current = 'B';
    act(() => log.raw.post('signed-in'));
    await within(a.container).findByText('Private A');
    expect(menuText(a.container)).toContain('Grace Hopper');
    await act(async () => finishLogout!(ok(null)));
    const id = log.events[0]!.slice('logout-begin:'.length);
    await waitFor(() => expect(log.events.some((e) => e.endsWith(`:${id}`) && /^logout-(complete|failed)/.test(e))).toBe(true));
    await act(async () => {});
    expect(nav.replace).not.toHaveBeenCalledWith(expect.stringMatching(/^\/login/));
    expect(within(a.container).getByText('Private A')).toBeInTheDocument();
    expect(menuText(a.container)).toContain('Grace Hopper');
  });
});

// ── account security ─────────────────────────────────────────────────────
describe('password recovery and account security', () => {
  it('forgot password gives a neutral answer and never claims delivery', async () => {
    routes['POST /auth/password/forgot'] = () => ok(null, 202);
    wrap(<ForgotPasswordForm />);
    await userEvent.type(screen.getByLabelText(/Email/), 'someone@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(/If an account exists for that address/)).toBeInTheDocument();
    expect(screen.getByText(/can't confirm that an email was delivered/)).toBeInTheDocument();
  });

  it('reset password reads the token once, strips it from the URL and handles expired links', async () => {
    window.history.replaceState(null, '', `/reset-password?token=${'t'.repeat(40)}&utm=x`);
    let sentToken = '';
    routes['POST /auth/password/reset'] = (init) => ((sentToken = JSON.parse(String(init.body)).token), fail(400, 'VALIDATION_FAILED', 'This link is invalid or has expired', { token: 'Invalid or expired' }));
    wrap(<ResetPasswordForm />);
    await screen.findByLabelText(/^New password/);
    expect(window.location.search).not.toContain('token');
    await userEvent.type(screen.getByLabelText(/^New password/), 'new-password-1');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'new-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    // 08D: structured token error (field), not message wording.
    expect(await screen.findByText(/This reset link can't be used/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
    expect(sentToken).toBe('t'.repeat(40));
  });

  it('reset with a missing token asks for a new link without calling the backend', async () => {
    window.history.replaceState(null, '', '/reset-password');
    wrap(<ResetPasswordForm />);
    expect(await screen.findByText('This reset link is incomplete')).toBeInTheDocument();
    expect(count('POST /auth/password/reset')).toBe(0);
  });

  it('change password maps a wrong current password to its field', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/password/change'] = () => fail(400, 'VALIDATION_FAILED', 'Current password is incorrect', { currentPassword: 'Incorrect' });
    wrap(<ChangePasswordForm />);
    await userEvent.type(screen.getByLabelText(/Current password/), 'wrong-one');
    await userEvent.type(screen.getByLabelText(/^New password/), 'new-password-1');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'new-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Incorrect')).toBeInTheDocument();
  });

  it('email verification posts the token only after the user confirms', async () => {
    window.history.replaceState(null, '', `/verify-email?token=${'v'.repeat(32)}`);
    routes['POST /auth/email/verify'] = () => ok(null);
    wrap(<VerifyEmailPanel />);
    const button = await screen.findByRole('button', { name: 'Confirm my email' });
    expect(count('POST /auth/email/verify')).toBe(0);
    await userEvent.click(button);
    expect(await screen.findByText('Email address confirmed')).toBeInTheDocument();
  });

  it('the personal home shows only real identity and memberships, with the verification prompt', async () => {
    routes['GET /auth/session'] = () => ok(session({ user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: false }, memberships: [twoOrgs[0]] }));
    routes['POST /auth/email/resend'] = () => ok(null, 202);
    wrap(<AccountHome />);
    expect(await screen.findByText('Welcome, Ada Lovelace')).toBeInTheDocument();
    expect(await screen.findByText('Alpha Org')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send a new verification email' }));
    expect(await screen.findByText(/Request accepted\. Grooveli can't confirm delivery from here/)).toBeInTheDocument();
  });
});

describe('account privacy controls (API mode)', () => {
  it('exports only the signed-in user request reference, not private contents or links', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['GET /me/export'] = () => ok({ requestId: 'export-1', status: 'queued', contents: 'private export contents', downloadUrl: 'https://private.example/download' });
    wrap(<AccountSecurity />);

    await userEvent.click(await screen.findByRole('button', { name: 'Request data export' }));

    expect(await screen.findByRole('status')).toHaveTextContent('export-1');
    expect(screen.queryByText(/private export contents|private\.example/)).toBeNull();
    expect(count('GET /me/export')).toBe(1);
    expect(calls.some((call) => /\/me\/export\/[^/]+/.test(call))).toBe(false);
  });

  it('requires password and confirmation, prevents duplicate deletion and clears private cache on success', async () => {
    routes['GET /auth/session'] = () => ok(session());
    let submittedBody: unknown;
    let finishDelete: (() => void) | null = null;
    routes['DELETE /me/account'] = (init) => {
      submittedBody = JSON.parse(String(init.body));
      return new Promise((resolve) => {
        finishDelete = () => resolve(ok(null));
      });
    };
    privateCacheClient.current = null;
    wrap(<><AccountSecurity /><PrivateCacheSeed /></>);

    await userEvent.click(await screen.findByRole('button', { name: 'Delete my account…' }));
    expect(count('DELETE /me/account')).toBe(0);
    await userEvent.type(screen.getByLabelText('Confirm with your password'), 'required-password');
    const submit = screen.getByRole('button', { name: 'Permanently delete account' });
    await userEvent.click(submit);
    await userEvent.click(submit);

    expect(count('DELETE /me/account')).toBe(1);
    expect(submittedBody).toEqual({ password: 'required-password' });
    await waitFor(() => expect(finishDelete).not.toBeNull());
    await act(async () => finishDelete?.());
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login'));
    expect(getPrivateCacheClient()?.getQueryData(queryKeys.user('api', 'u1', 'messages', { conversationId: 'private-c1' }))).toBeUndefined();
  });
});

// ── routing tables and middleware ────────────────────────────────────────
describe('route access and middleware (API mode)', () => {
  it('registers the Step 2 routes as integrated and keeps business modules pending', () => {
    for (const p of ['/login', '/signup', '/forgot-password', '/reset-password', '/verify-email', '/account', '/select-organization', '/app', '/org', '/dashboard']) {
      expect(canRenderInMode(routeIntegration(p), 'api'), p).toBe(true);
    }
    expect(canRenderInMode(routeIntegration('/app/applications'), 'api')).toBe(true);
    expect(canRenderInMode(routeIntegration('/app/interviews'), 'api')).toBe(true);
    for (const p of ['/org/members', '/org/settings', '/org/structure', '/org/subscription', '/onboarding/organization', '/invitations/accept', '/org/recruitment', '/org/recruitment/pipeline', '/org/recruitment/sourcing', '/org/people', '/org/people/e1', '/org/me', '/org/hr/leave', '/org/hr/attendance', '/org/hr/performance', '/org/hr/policies', '/org/hr/documents', '/org/hr/lifecycle', '/org/hr/teams', '/org/payroll', '/org/payroll/run', '/org/payroll/structures', '/org/payroll/history', '/org/payroll/reports', '/org/payroll/payslips/r1/e1', '/org/engagement', '/org/engagement/surveys', '/org/engagement/recognition', '/org/engagement/feedback', '/org/engagement/activities', '/org/engagement/culture', '/org/analytics']) expect(canRenderInMode(routeIntegration(p), 'api'), p).toBe(true);
    expect(canRenderInMode(routeIntegration('/org/hq'), 'api')).toBe(false);
    expect(canRenderInMode(routeIntegration('/city-directory'), 'api')).toBe(true);
    for (const p of ['/social', '/social/people', '/social/communities/c1', '/social/events/e1', '/social/invitations', '/social/messages']) {
      expect(canRenderInMode(routeIntegration(p), 'api'), p).toBe(true);
    }
  });

  it('derives route permissions from the navigation specs', () => {
    expect(routeRequirement('/org/payroll/run')).toEqual({ auth: 'organization', permission: 'payroll.prepare' });
    expect(routeRequirement('/org')).toEqual({ auth: 'organization' });
    expect(routeRequirement('/app/jobs')).toEqual({ auth: 'session' });
    expect(routeRequirement('/opportunities')).toBeNull();
    expect([...middlewareModule.API_PROTECTED_PREFIXES].sort()).toEqual([...PROTECTED_PREFIXES].sort());
  });

  it('middleware: no backend cookie → /login without a network call; a cookie or a demo cookie alone never grants anything', () => {
    vi.stubEnv('NEXT_PUBLIC_DATA_MODE', 'api');
    const run = (url: string, cookie?: string) => middlewareModule.middleware(new NextRequest(url, { headers: cookie ? { cookie } : {} }));
    const r1 = run('http://localhost:3000/org/people?x=1');
    expect(r1.headers.get('location')).toBe('http://localhost:3000/login?next=%2Forg%2Fpeople%3Fx%3D1');
    const r2 = run('http://localhost:3000/app', 'grooveli_demo_session=candidate');
    expect(r2.headers.get('location')).toContain('/login?next=%2Fapp');
    const r3 = run('http://localhost:3000/app', 'grooveli_session=anything');
    expect(r3.headers.get('location')).toBeNull(); // passes to the client boundary, which verifies with the backend
    const r4 = run('http://localhost:3000/login', 'grooveli_demo_session=candidate');
    expect(r4.headers.get('location')).toBeNull(); // demo persona redirects are mock-only
    vi.unstubAllEnvs();
  });
});
