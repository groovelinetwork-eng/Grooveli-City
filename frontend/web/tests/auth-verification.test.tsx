/**
 * Assignment 08D: email verification and one-time link hardening in API mode,
 * against a fake backend (no network, no credentials, no real email).
 * Finding IDs refer to the 08C audit (frontend/docs/integration/AUTH_VERIFICATION_HARDENING.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect, type ReactNode } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@grooveli/frontend-domain/api';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
const nav = { pathname: '/', search: new URLSearchParams(), replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
  useRouter: () => ({ replace: nav.replace, push: nav.push, refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider, useAuth, useSwitchOrganization } = await import('@/lib/auth/api-auth');
const { ApiSignupForm, ResetPasswordForm, VerifyEmailPanel } = await import('@/components/auth/auth-forms');
const { AccountHome, AccountSecurity } = await import('@/components/auth/account-views');
const { EmailVerificationNotice, EmailVerificationStatus } = await import('@/components/auth/email-verification');
const { emailVerificationState, isUnusableLinkError } = await import('@/lib/auth/verification');
const { takeTokenFromUrl } = await import('@/lib/auth/one-time-token');
const { waitText } = await import('@/lib/auth/messages');
const CandidateOnboardingPage = (await import('@/app/onboarding/candidate/page')).default;
const OrganizationOnboardingPage = (await import('@/app/onboarding/organization/page')).default;

// ── fake backend ─────────────────────────────────────────────────────────
type Handler = (init: RequestInit) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: string[] = [];
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string, message: string, fields?: Record<string, string>, headers?: Record<string, string>) =>
  json({ success: false, message, error: { code, ...(fields ? { fields } : {}) } }, status, headers);
const anon = () => fail(401, 'UNAUTHENTICATED', 'Please sign in');
const user = (over: Record<string, unknown> = {}) => ({ id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: false, ...over });
const session = (u: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({ user: user(u), memberships: [], activeOrganizationId: null, onboardingComplete: false, ...over });
const unknownStatus = () => {
  const s = session();
  delete (s.user as { emailVerified?: boolean }).emailVerified;
  return s;
};
const LINK_ERROR = (detail: string) => fail(400, 'VALIDATION_FAILED', detail, { token: detail });

beforeEach(() => {
  routes = { 'GET /health': () => ok({ status: 'ok' }), 'GET /auth/session': anon };
  calls.length = 0;
  nav.replace.mockReset();
  nav.search = new URLSearchParams();
  window.history.replaceState(null, '', '/');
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
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const providers = (ui: ReactNode) => (
  <QueryProvider>
    <AuthProvider>{ui}</AuthProvider>
  </QueryProvider>
);
const wrap = (ui: ReactNode) => render(providers(ui));
const strict = (ui: ReactNode) => render(<StrictMode>{providers(ui)}</StrictMode>);
const count = (key: string) => calls.filter((c) => c === key).length;
const TOKEN = 'v'.repeat(43);
/** Statements that claim an email was sent or delivered (the backend can't confirm either). */
const DELIVERY_CLAIM = /\b(we|grooveli) (have |has )?sent\b|\bwas sent to you\b|\bhas been sent\b|\bwas delivered\b|\bhas been delivered\b|\bcheck the email we sent\b/i;

/** In-memory same-origin BroadcastChannel (jsdom has none): delivers to every other instance. */
class TestBroadcastChannel {
  static channels = new Set<TestBroadcastChannel>();
  listeners = new Set<(event: MessageEvent) => void>();
  constructor(public name: string) {
    TestBroadcastChannel.channels.add(this);
  }
  postMessage(data: unknown) {
    for (const channel of TestBroadcastChannel.channels) if (channel !== this) for (const listener of channel.listeners) listener({ data } as MessageEvent);
  }
  addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.add(listener as (event: MessageEvent) => void);
  }
  removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.delete(listener as (event: MessageEvent) => void);
  }
  close() {
    TestBroadcastChannel.channels.delete(this);
  }
}

// ── FE-07: one-time token lifecycle ─────────────────────────────────────
describe('one-time link tokens (FE-07)', () => {
  it('verification keeps the token through Strict Mode effect replay', async () => {
    window.history.replaceState(null, '', `/verify-email?token=${TOKEN}`);
    strict(<VerifyEmailPanel />);
    expect(await screen.findByRole('button', { name: 'Confirm my email' })).toBeInTheDocument();
    expect(window.location.search).not.toContain('token');
  });

  it('password reset keeps the token through Strict Mode effect replay', async () => {
    window.history.replaceState(null, '', `/reset-password?token=${'r'.repeat(43)}`);
    strict(<ResetPasswordForm />);
    expect(await screen.findByLabelText(/^New password/)).toBeInTheDocument();
    expect(window.location.search).not.toContain('token');
  });

  it('removes only the token, keeping other parameters and the fragment', async () => {
    window.history.replaceState(null, '', `/verify-email?utm=mail&token=${TOKEN}&lang=en#top`);
    strict(<VerifyEmailPanel />);
    await screen.findByRole('button', { name: 'Confirm my email' });
    expect(window.location.pathname).toBe('/verify-email');
    expect(window.location.search).toBe('?utm=mail&lang=en');
    expect(window.location.hash).toBe('#top');
    expect(takeTokenFromUrl('https://x.test/a?b=1')).toEqual({ token: null, cleaned: null });
  });

  it('never sends the token on load and never stores it in browser storage', async () => {
    window.history.replaceState(null, '', `/verify-email?token=${TOKEN}`);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    strict(<VerifyEmailPanel />);
    await screen.findByRole('button', { name: 'Confirm my email' });
    await new Promise((r) => setTimeout(r, 50));
    expect(count('POST /auth/email/verify')).toBe(0);
    expect(setItem.mock.calls.flat().join(' ')).not.toContain(TOKEN);
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(TOKEN);
    setItem.mockRestore();
  });

  it('a missing or malformed token shows the recovery screen; signed-out visitors are sent to sign in first', async () => {
    window.history.replaceState(null, '', '/verify-email?token=short');
    wrap(<VerifyEmailPanel />);
    expect(await screen.findByText('This verification link is incomplete')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Sign in to request a new link' })).toHaveAttribute('href', '/login?next=%2Faccount');
    expect(count('POST /auth/email/verify')).toBe(0);
  });

  it('a missing reset token asks for a new link without calling the backend', async () => {
    window.history.replaceState(null, '', '/reset-password');
    strict(<ResetPasswordForm />);
    expect(await screen.findByText('This reset link is incomplete')).toBeInTheDocument();
    expect(count('POST /auth/password/reset')).toBe(0);
  });
});

// ── FE-08: structured reset errors ──────────────────────────────────────
describe('password reset errors are read from structure, not wording (FE-08)', () => {
  const submitReset = async () => {
    await userEvent.type(await screen.findByLabelText(/^New password/), 'new-password-1');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'new-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
  };

  it.each([
    ['expired, any wording', 'Lien invalide ou expiré'],
    ['already used', 'Already used'],
  ])('a token field error (%s) offers a new link', async (_label, detail) => {
    window.history.replaceState(null, '', `/reset-password?token=${'r'.repeat(43)}`);
    routes['POST /auth/password/reset'] = () => LINK_ERROR(detail);
    wrap(<ResetPasswordForm />);
    await submitReset();
    expect(await screen.findByText(/This reset link can't be used/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  it('a rejected password is a field error, not a link problem', async () => {
    window.history.replaceState(null, '', `/reset-password?token=${'r'.repeat(43)}`);
    routes['POST /auth/password/reset'] = () => fail(400, 'VALIDATION_FAILED', 'Choose a different password', { password: 'This password has appeared in a data breach' });
    wrap(<ResetPasswordForm />);
    await submitReset();
    expect(await screen.findByText('This password has appeared in a data breach')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Request a new link' })).toBeNull();
    expect(screen.queryByText(/reset link can't be used/)).toBeNull();
  });

  it('only a validation error carrying a token field is a link problem', async () => {
    const { ApiError } = await import('@grooveli/frontend-domain/api');
    const op = 'POST /auth/password/reset';
    expect(isUnusableLinkError(new ApiError({ category: 'validation', message: 'x', operation: op }))).toBe(false);
    expect(isUnusableLinkError(new ApiError({ category: 'validation', message: 'x', operation: op, fields: { password: 'weak' } }))).toBe(false);
    expect(isUnusableLinkError(new ApiError({ category: 'rate-limited', message: 'x', operation: op, fields: { token: 'x' } }))).toBe(false);
    expect(isUnusableLinkError(new ApiError({ category: 'validation', message: 'any wording', operation: op, fields: { token: 'any wording' } }))).toBe(true);
    expect(isUnusableLinkError(new Error('Invalid or expired'))).toBe(false);
  });
});

// ── FE-06: three-state verification ──────────────────────────────────────
describe('verification state (FE-06)', () => {
  it('distinguishes verified, unverified and unknown', () => {
    const base = { status: 'authenticated' as const, memberships: [], activeOrganizationId: null, onboardingComplete: true };
    expect(emailVerificationState({ ...base, user: { id: 'u', displayName: 'A', email: 'a@x.test', emailVerified: true } })).toBe('verified');
    expect(emailVerificationState({ ...base, user: { id: 'u', displayName: 'A', email: 'a@x.test', emailVerified: false } })).toBe('unverified');
    expect(emailVerificationState({ ...base, user: { id: 'u', displayName: 'A', email: 'a@x.test' } })).toBe('unknown');
    expect(emailVerificationState(null)).toBe('unknown');
  });

  it('account security: verified shows no resend action', async () => {
    routes['GET /auth/session'] = () => ok(session({ emailVerified: true }));
    wrap(<AccountSecurity />);
    expect(await screen.findByText('Verified')).toBeInTheDocument();
    expect(screen.queryByTestId('resend-verification')).toBeNull();
  });

  it('account security: an unknown status is not shown as unverified', async () => {
    routes['GET /auth/session'] = () => ok(unknownStatus());
    wrap(<AccountSecurity />);
    expect(await screen.findByTestId('email-verification-unknown')).toBeInTheDocument();
    expect(screen.queryByText('Not verified')).toBeNull();
    expect(screen.queryByTestId('resend-verification')).toBeNull();
  });

  it('personal home: unknown status shows no verification prompt; unverified does', async () => {
    routes['GET /auth/session'] = () => ok(unknownStatus());
    const first = wrap(<AccountHome />);
    await screen.findByText('Welcome, Ada Lovelace');
    expect(screen.queryByTestId('email-verification-notice')).toBeNull();
    first.unmount();
    routes['GET /auth/session'] = () => ok(session());
    wrap(<AccountHome />);
    expect(await screen.findByTestId('email-verification-notice')).toHaveTextContent('ada@example.test');
  });
});

// ── FE-01 / FE-02: honest feedback and onboarding guidance ──────────────
describe('verification guidance (FE-01, FE-02)', () => {
  it('the notice names the account address, gives inbox/spam and 24-hour guidance and makes no delivery claim', async () => {
    routes['GET /auth/session'] = () => ok(session());
    wrap(<EmailVerificationNotice context="onboarding" />);
    const notice = await screen.findByTestId('email-verification-notice');
    expect(notice).toHaveTextContent('ada@example.test');
    expect(notice).toHaveTextContent(/spam or junk/);
    expect(notice).toHaveTextContent(/expire after 24 hours/);
    expect(notice).toHaveTextContent(/keep setting up/);
    expect(notice).toHaveTextContent(/Delivery can't be confirmed/);
    expect(notice.textContent).not.toMatch(DELIVERY_CLAIM);
  });

  it('candidate onboarding shows the notice for an unverified account without blocking setup', async () => {
    routes['GET /auth/session'] = () => ok(session());
    wrap(<CandidateOnboardingPage />);
    expect(await screen.findByTestId('email-verification-notice')).toHaveTextContent('ada@example.test');
  });

  it('organisation onboarding shows the notice and the setup wizard', async () => {
    routes['GET /auth/session'] = () => ok(session());
    wrap(<OrganizationOnboardingPage />);
    expect(await screen.findByTestId('email-verification-notice')).toHaveTextContent('ada@example.test');
    expect(screen.getByRole('heading', { name: 'Set up your organisation' })).toBeInTheDocument();
  });

  it('verified accounts see no onboarding notice', async () => {
    routes['GET /auth/session'] = () => ok(session({ emailVerified: true }));
    wrap(<OrganizationOnboardingPage />);
    await screen.findByRole('heading', { name: 'Set up your organisation' });
    await waitFor(() => expect(count('GET /auth/session')).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 100)); // the session answer has been applied
    expect(screen.queryByTestId('email-verification-notice')).toBeNull();
  });

  it('signup copy promises a request, not a delivery', async () => {
    wrap(<ApiSignupForm />);
    const intro = await screen.findByText(/Grooveli will email a link to confirm your address/);
    expect(intro.textContent).not.toMatch(DELIVERY_CLAIM);
  });
});

// ── FE-11: resend resilience ─────────────────────────────────────────────
describe('resend verification (FE-11)', () => {
  it('one request at a time; accepted requests give neutral feedback, then the action returns after the cooldown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const ue = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let release!: () => void;
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/email/resend'] = () => new Promise<Response>((r) => (release = () => r(ok(null, 202))));
    wrap(<EmailVerificationNotice context="dashboard" />);
    const button = await screen.findByTestId('resend-verification');
    await ue.click(button);
    await ue.click(button);
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Requesting…');
    await act(async () => release());
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(/Request accepted/);
    expect(status).toHaveTextContent(/can't confirm delivery/);
    expect(status.textContent).not.toMatch(DELIVERY_CLAIM);
    expect(count('POST /auth/email/resend')).toBe(1);
    expect(screen.getByTestId('resend-verification')).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await waitFor(() => expect(screen.getByTestId('resend-verification')).toBeEnabled());
    expect(screen.getByTestId('resend-verification')).toHaveTextContent('Send another verification email');
  });

  it('429 with Retry-After shows the backend wait and pauses the action', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/email/resend'] = () => fail(429, 'RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '120' });
    wrap(<EmailVerificationNotice context="dashboard" />);
    await userEvent.click(await screen.findByTestId('resend-verification'));
    expect(await screen.findByText(/Too many verification emails have been requested\. Please try again in about 2 minutes\./)).toBeInTheDocument();
    expect(screen.getByTestId('resend-verification')).toBeDisabled();
  });

  it('429 without Retry-After shows no invented wait time', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/email/resend'] = () => fail(429, 'RATE_LIMITED', 'Too many requests');
    wrap(<EmailVerificationNotice context="dashboard" />);
    await userEvent.click(await screen.findByTestId('resend-verification'));
    expect(await screen.findByText('Too many verification emails have been requested. Please wait a while before trying again.')).toBeInTheDocument();
    expect(waitText(null)).toBeNull();
    expect(waitText(30_000)).toBe('about a minute');
    expect(waitText(3_600_000)).toBe('about an hour');
  });

  it('a server failure is reported and the action stays available', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/email/resend'] = () => fail(500, 'INTERNAL', 'Something went wrong');
    wrap(<EmailVerificationNotice context="dashboard" />);
    await userEvent.click(await screen.findByTestId('resend-verification'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('resend-verification')).toBeEnabled();
  });

  it('a lost connection is uncertain and is not retried automatically', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/email/resend'] = () => Promise.reject(new TypeError('connection reset'));
    wrap(<EmailVerificationNotice context="dashboard" />);
    await userEvent.click(await screen.findByTestId('resend-verification'));
    expect(await screen.findByText(/couldn't confirm whether your request reached Grooveli/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(count('POST /auth/email/resend')).toBe(1);
  });
});

// ── FE-05: verification result and identity ─────────────────────────────
describe('verification result (FE-05)', () => {
  const open = async () => {
    window.history.replaceState(null, '', `/verify-email?token=${TOKEN}`);
    wrap(<VerifyEmailPanel />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm my email' }));
  };

  it('signed out: neutral success, then sign in to continue (no identity shown)', async () => {
    routes['POST /auth/email/verify'] = () => ok(null);
    await open();
    expect(await screen.findByText('Email address confirmed')).toBeInTheDocument();
    expect(screen.getByText(/the email address it was sent to is now confirmed/)).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.queryByText(/signed in as/)).toBeNull();
  });

  it('signed in: the refreshed session decides what is shown', async () => {
    let verified = false;
    routes['GET /auth/session'] = () => ok(session({ emailVerified: verified }));
    routes['POST /auth/email/verify'] = () => ((verified = true), ok(null));
    await open();
    expect(await screen.findByText(/signed in as ada@example.test, and this account shows as verified/)).toBeInTheDocument();
    expect(count('GET /auth/session')).toBeGreaterThanOrEqual(2);
  });

  it('an unrelated signed-in account is not reported as verified and is not switched', async () => {
    routes['GET /auth/session'] = () => ok(session({ id: 'u9', displayName: 'Bob', email: 'bob@example.test' }));
    routes['POST /auth/email/verify'] = () => ok(null); // the link belonged to some other account
    await open();
    expect(await screen.findByText(/signed in as bob@example.test, which still shows as not verified/)).toBeInTheDocument();
    expect(screen.queryByText(/shows as verified/)).toBeNull();
    expect(count('POST /auth/login') + count('POST /auth/logout') + count('PUT /auth/session/active-organization')).toBe(0);
  });

  it.each(['Invalid or expired', 'Already used'])('a link error (%s) is not reported as "already used" specifically', async (detail) => {
    routes['POST /auth/email/verify'] = () => LINK_ERROR(detail);
    await open();
    expect(await screen.findByText("This verification link can't be used")).toBeInTheDocument();
    expect(screen.getByText(/may be invalid or expired .*or it may already have been used/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in to request a new link' })).toBeInTheDocument();
  });

  it('an uncertain result explains it may have succeeded, offers a status check and never resends by itself', async () => {
    let verified = false;
    routes['GET /auth/session'] = () => ok(session({ emailVerified: verified }));
    routes['POST /auth/email/verify'] = () => ((verified = true), Promise.reject(new TypeError('connection reset')));
    await open();
    expect(await screen.findByText(/Your email may already be verified/)).toBeInTheDocument();
    const before = count('GET /auth/session');
    await userEvent.click(screen.getByRole('button', { name: 'Check my verification status' }));
    expect(await screen.findByText(/this account shows as verified/)).toBeInTheDocument();
    expect(count('GET /auth/session')).toBeGreaterThan(before);
    expect(count('POST /auth/email/verify')).toBe(1);
  });

  it('a rate-limited confirmation says so', async () => {
    routes['POST /auth/email/verify'] = () => fail(429, 'RATE_LIMITED', 'Too many requests');
    await open();
    expect(await screen.findByText(/Too many confirmation attempts/)).toBeInTheDocument();
  });
});

// ── FE-03: signup identity integrity ─────────────────────────────────────
describe('signup and an existing session (FE-03)', () => {
  const fillSignup = async (email: string) => {
    await userEvent.type(await screen.findByLabelText(/Your name/), 'New Person');
    await userEvent.type(screen.getByLabelText(/^Email/), email);
    await userEvent.type(screen.getByLabelText(/^Password/), 'long-enough-1');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'long-enough-1');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: /Continue to profile setup/ }));
  };

  it('an already signed-in visitor gets an account-aware page with sign-out, not the form', async () => {
    routes['GET /auth/session'] = () => ok(session({ emailVerified: true }, { onboardingComplete: true }));
    wrap(<ApiSignupForm />);
    expect(await screen.findByText("You're already signed in")).toBeInTheDocument();
    expect(screen.getByText(/Ada Lovelace/, { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByTestId('sign-out')).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    expect(count('POST /auth/signup')).toBe(0);
  });

  it('an uncertain signup that finds a different account is unresolved: no redirect, no second signup, sign-out offered', async () => {
    let otherTabSignedIn = false;
    routes['GET /auth/session'] = () => (otherTabSignedIn ? ok(session({ id: 'u9', displayName: 'Bob', email: 'bob@example.test' })) : anon());
    routes['POST /auth/signup'] = () => ((otherTabSignedIn = true), Promise.reject(new TypeError('connection reset')));
    wrap(<ApiSignupForm />);
    await fillSignup('new@example.test');
    expect(await screen.findByText(/still signed in to a different account/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByTestId('sign-out')).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(count('POST /auth/signup')).toBe(1);
    expect(count('POST /auth/logout')).toBe(0);
  });

  it('an uncertain signup that finds the new account continues to onboarding once', async () => {
    let created = false;
    routes['GET /auth/session'] = () => (created ? ok(session({ id: 'u2', displayName: 'New Person', email: 'new@example.test' })) : anon());
    routes['POST /auth/signup'] = () => ((created = true), Promise.reject(new TypeError('connection reset')));
    wrap(<ApiSignupForm />);
    await fillSignup('  New@Example.test ');
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/onboarding/candidate'), { timeout: 5000 });
    expect(count('POST /auth/signup')).toBe(1);
  });
});

// ── FE-04: cross-tab verification sync (provider level) ──────────────────
describe('cross-tab verification sync (FE-04)', () => {
  const client: { current: QueryClient | null } = { current: null };
  function Seed() {
    const qc = useQueryClient();
    useEffect(() => {
      client.current = qc;
      qc.setQueryData(queryKeys.user('api', 'u1', 'messages', { conversationId: 'c1' }), { text: 'private' });
    }, [qc]);
    return null;
  }
  const otherTab = async () => (await import('@grooveli/frontend-domain/api')).createAuthChannel();

  it('a signed-in tab re-reads its session once, keeps private caches and shows the backend state', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let verified = false;
    routes['GET /auth/session'] = () => ok(session({ emailVerified: verified }));
    const other = await otherTab();
    wrap(
      <>
        <AccountSecurity />
        <Seed />
      </>,
    );
    expect(await screen.findByText('Not verified')).toBeInTheDocument();
    const before = count('GET /auth/session');
    verified = true;
    act(() => {
      other.post('email-verified');
      other.post('email-verified'); // a duplicate joins the same check
    });
    expect(await screen.findByText('Verified')).toBeInTheDocument();
    expect(count('GET /auth/session') - before).toBe(1);
    expect(client.current?.getQueryData(queryKeys.user('api', 'u1', 'messages', { conversationId: 'c1' }))).toEqual({ text: 'private' });
    other.close();
  });

  it('a signed-out tab ignores the event (no session request, nothing restored)', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    routes['GET /auth/session'] = anon;
    const other = await otherTab();
    wrap(<EmailVerificationNotice context="dashboard" />);
    await waitFor(() => expect(count('GET /auth/session')).toBe(1));
    routes['GET /auth/session'] = () => ok(session());
    act(() => other.post('email-verified'));
    await new Promise((r) => setTimeout(r, 50));
    expect(count('GET /auth/session')).toBe(1);
    expect(screen.queryByTestId('email-verification-notice')).toBeNull();
    other.close();
  });

  it('a tab inside a logout ignores the event and stays signed out', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    routes['GET /auth/session'] = () => ok(session());
    const other = await otherTab();
    wrap(<EmailVerificationNotice context="dashboard" />);
    await screen.findByTestId('email-verification-notice');
    routes['GET /auth/session'] = () => new Promise<Response>(() => undefined); // revalidation held
    act(() => other.post('logout-begin', 'logout-1'));
    await waitFor(() => expect(screen.queryByTestId('email-verification-notice')).toBeNull());
    const before = count('GET /auth/session');
    act(() => other.post('email-verified'));
    await new Promise((r) => setTimeout(r, 50));
    expect(count('GET /auth/session')).toBe(before);
    expect(screen.queryByTestId('email-verification-notice')).toBeNull();
    other.close();
  });

  it('the verifying tab announces the change without any token or identity', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    routes['GET /auth/session'] = anon;
    routes['POST /auth/email/verify'] = () => ok(null);
    const seen: unknown[] = [];
    const recorder = new TestBroadcastChannel('grooveli-auth');
    recorder.addEventListener('message', (e: Event) => void seen.push((e as MessageEvent).data));
    window.history.replaceState(null, '', `/verify-email?token=${TOKEN}`);
    wrap(<VerifyEmailPanel />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm my email' }));
    await screen.findByText('Email address confirmed');
    expect(seen).toEqual([{ type: 'email-verified' }]);
    expect(JSON.stringify(seen)).not.toContain(TOKEN);
    recorder.close();
  });
});

// ── Assignment 09 closeout ───────────────────────────────────────────────
describe('Assignment 09: account-scoped and race-safe verification', () => {
  const otherTab = async () => (await import('@grooveli/frontend-domain/api')).createAuthChannel();
  const accountB = { id: 'u2', displayName: 'Bea Byte', email: 'bea@example.test' };
  /** Session reads answer with the state at request time; `holdNext` keeps the next read open until released. */
  function sessionRoute(current: () => unknown) {
    let hold = false;
    const held: (() => void)[] = [];
    routes['GET /auth/session'] = () => {
      const snapshot = current();
      const respond = () => (snapshot ? ok(snapshot) : anon());
      if (!hold) return respond();
      hold = false;
      return new Promise<Response>((r) => held.push(() => r(respond())));
    };
    return {
      holdNext: () => (hold = true),
      releaseAll: () => held.splice(0).forEach((f) => f()),
      pending: () => held.length,
    };
  }

  it('FE-901: a delayed resend answer for account A never shows in account B', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let who: Record<string, unknown> = {};
    sessionRoute(() => session(who));
    let releaseResend!: () => void;
    routes['POST /auth/email/resend'] = () => new Promise<Response>((r) => (releaseResend = () => r(ok(null, 202))));
    const other = await otherTab();
    wrap(<EmailVerificationNotice context="dashboard" />);
    await userEvent.click(await screen.findByTestId('resend-verification'));
    expect(screen.getByTestId('resend-verification')).toBeDisabled(); // A's request pending
    who = accountB; // the browser's session becomes B (another tab signed in)
    act(() => other.post('email-verified'));
    await waitFor(() => expect(screen.getByTestId('email-verification-notice')).toHaveTextContent('bea@example.test'));
    await act(async () => releaseResend());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Request accepted/)).toBeNull();
    expect(screen.getByTestId('resend-verification')).toBeEnabled();
    expect(screen.getByTestId('resend-verification')).toHaveTextContent('Send a new verification email');
    other.close();
  });

  it('FE-901: accepted feedback and cooldown for account A are cleared for account B', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let who: Record<string, unknown> = {};
    sessionRoute(() => session(who));
    routes['POST /auth/email/resend'] = () => ok(null, 202);
    const other = await otherTab();
    wrap(<EmailVerificationStatus />);
    await userEvent.click(await screen.findByTestId('resend-verification'));
    expect(await screen.findByText(/Request accepted/)).toBeInTheDocument();
    expect(screen.getByTestId('resend-verification')).toBeDisabled();
    who = accountB;
    act(() => other.post('email-verified'));
    await screen.findByText(/bea@example.test/);
    expect(screen.queryByText(/Request accepted/)).toBeNull();
    expect(screen.getByTestId('resend-verification')).toBeEnabled();
    other.close();
  });

  it('FE-902: rapid repeated clicks send one resend and one verification request', async () => {
    routes['GET /auth/session'] = () => ok(session());
    routes['POST /auth/email/resend'] = () => new Promise<Response>(() => undefined);
    routes['POST /auth/email/verify'] = () => new Promise<Response>(() => undefined);
    const first = wrap(<EmailVerificationNotice context="dashboard" />);
    const resend = await screen.findByTestId('resend-verification');
    fireEvent.click(resend);
    fireEvent.click(resend);
    fireEvent.click(resend);
    await waitFor(() => expect(count('POST /auth/email/resend')).toBe(1));
    first.unmount();
    window.history.replaceState(null, '', `/verify-email?token=${TOKEN}`);
    wrap(<VerifyEmailPanel />);
    const confirm = await screen.findByRole('button', { name: 'Confirm my email' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(count('POST /auth/email/verify')).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(count('POST /auth/email/resend')).toBe(1);
    expect(count('POST /auth/email/verify')).toBe(1);
  });

  it('FE-903: verification never adopts a session read that started before it completed', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let verified = false;
    const reads = sessionRoute(() => session({ emailVerified: verified }));
    routes['POST /auth/email/verify'] = () => ((verified = true), ok(null));
    const other = await otherTab();
    window.history.replaceState(null, '', `/verify-email?token=${TOKEN}`);
    wrap(<VerifyEmailPanel />);
    const confirm = await screen.findByRole('button', { name: 'Confirm my email' });
    await waitFor(() => expect(count('GET /auth/session')).toBe(1));
    reads.holdNext();
    act(() => other.post('email-verified')); // an unrelated read starts now and is slow
    await waitFor(() => expect(reads.pending()).toBe(1));
    await userEvent.click(confirm);
    await waitFor(() => expect(count('POST /auth/email/verify')).toBe(1));
    await act(async () => reads.releaseAll()); // the stale read answers "not verified"
    expect(await screen.findByText(/this account shows as verified/)).toBeInTheDocument();
    other.close();
  });

  it('FE-903: a session answer delayed past logout does not restore the identity', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let signedIn = true;
    const reads = sessionRoute(() => (signedIn ? session() : null));
    routes['POST /auth/logout'] = () => ((signedIn = false), ok(null));
    const other = await otherTab();
    function Probe() {
      const auth = useAuth();
      return (
        <>
          <p data-testid="probe">{`${auth.status}:${auth.session?.user.email ?? '-'}`}</p>
          <button type="button" onClick={() => void auth.logout()}>
            log out
          </button>
        </>
      );
    }
    wrap(<Probe />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('authenticated:ada@example.test'));
    reads.holdNext();
    act(() => other.post('email-verified')); // read started while still signed in
    await waitFor(() => expect(reads.pending()).toBe(1));
    await userEvent.click(screen.getByRole('button', { name: 'log out' }));
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('anonymous:-'));
    signedIn = true; // even if the late answer says "signed in"
    await act(async () => reads.releaseAll());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('probe')).toHaveTextContent('anonymous:-');
    other.close();
  });

  it('FE-903: a session answer delayed past an organisation switch does not overwrite it', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let active = 'org-a';
    const memberships = [
      { organizationId: 'org-a', roles: ['hr-manager'] },
      { organizationId: 'org-b', roles: ['org-admin'] },
    ];
    const reads = sessionRoute(() => session({ emailVerified: true }, { memberships, activeOrganizationId: active }));
    routes['PUT /auth/session/active-organization'] = (init) => ((active = (JSON.parse(String(init.body)) as { organizationId: string }).organizationId), ok(session({ emailVerified: true }, { memberships, activeOrganizationId: active })));
    const other = await otherTab();
    function Probe() {
      const auth = useAuth();
      const sw = useSwitchOrganization();
      return (
        <>
          <p data-testid="probe">{auth.session?.activeOrganizationId ?? '-'}</p>
          <button type="button" onClick={() => sw.mutate('org-b')}>
            switch
          </button>
        </>
      );
    }
    wrap(<Probe />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('org-a'));
    reads.holdNext();
    act(() => other.post('email-verified')); // read started under org-a
    await waitFor(() => expect(reads.pending()).toBe(1));
    await userEvent.click(screen.getByRole('button', { name: 'switch' }));
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('org-b'));
    const stale = session({ emailVerified: true }, { memberships, activeOrganizationId: 'org-a' });
    routes['GET /auth/session'] = () => ok(stale); // only the held read could still answer org-a
    await act(async () => reads.releaseAll());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('probe')).toHaveTextContent('org-b');
    other.close();
  });

  it('FE-904: after a failed signup, an account signed in elsewhere gets the signed-in page, not the form', async () => {
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let other: Record<string, unknown> | null = null;
    routes['GET /auth/session'] = () => (other ? ok(session(other)) : anon());
    routes['POST /auth/signup'] = () => fail(409, 'CONFLICT', 'We could not create an account with these details.');
    const channel = await otherTab();
    wrap(<ApiSignupForm />);
    await userEvent.type(await screen.findByLabelText(/Your name/), 'New Person');
    await userEvent.type(screen.getByLabelText(/^Email/), 'new@example.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'long-enough-1');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'long-enough-1');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: /Continue to profile setup/ }));
    expect(await screen.findByText(/could not create an account with these details/)).toBeInTheDocument();
    other = accountB; // another tab signs in
    act(() => channel.post('signed-in'));
    expect(await screen.findByText("You're already signed in")).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    expect(count('POST /auth/signup')).toBe(1);
    channel.close();
  });
});
