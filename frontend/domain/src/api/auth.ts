/**
 * Authentication service (API mode). Talks to the documented auth operations
 * through the canonical client. The backend owns credentials and sessions:
 * the session lives in an httpOnly cookie the frontend never reads or stores.
 *
 * Rules (Step 2):
 * - Writes are never retried. Cold-start-sensitive writes call ensureReady()
 *   first and run with the 'auth' timeout profile.
 * - A successful login/signup response is not proof of a usable session: the
 *   session is always confirmed through GET /auth/session.
 * - A write whose outcome is unknown (timeout / lost connection) is resolved
 *   with a bounded session check, never by sending it again.
 * - Organisation switching validates the target against the session's own
 *   memberships, then confirms the authoritative session afterwards.
 */
import type { ApiClient } from './client';
import { ApiError, isApiError, safeMessage } from './errors';
import { adaptSession, resolveOrganizationContext, sessionFromError, type AuthenticatedSession, type SessionState } from './session';
import type { ApiSchemas, CallOptions } from './types';

type Call = Pick<CallOptions, 'signal'>;

export interface LoginInput {
  email: string;
  password: string;
}

export type AccountType = ApiSchemas['SignupRequest']['accountType'];

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  accountType: AccountType;
}

export interface LogoutResult {
  /** The server revoked the session and a follow-up session check returned signed-out. */
  serverConfirmed: boolean;
  /** Present when the server could not be reached or did not confirm. */
  error?: ApiError;
}

export interface AuthService {
  /** Current authoritative session (401 → anonymous). Transient failures reject. */
  getSession(opts?: Call): Promise<SessionState>;
  login(input: LoginInput, opts?: Call): Promise<AuthenticatedSession>;
  signup(input: SignupInput, opts?: Call): Promise<AuthenticatedSession>;
  /** Never throws: local sign-out always proceeds; the result says whether the server confirmed it. */
  logout(opts?: Call): Promise<LogoutResult>;
  /** Selects an organisation the user belongs to (or null for the candidate view) and confirms the session. */
  switchOrganization(current: AuthenticatedSession, organizationId: string | null, opts?: Call): Promise<AuthenticatedSession>;
  forgotPassword(email: string, opts?: Call): Promise<void>;
  resetPassword(token: string, password: string, opts?: Call): Promise<void>;
  changePassword(currentPassword: string, newPassword: string, opts?: Call): Promise<void>;
  verifyEmail(token: string, opts?: Call): Promise<void>;
  resendVerification(opts?: Call): Promise<void>;
}

// ── Input rules (mirror the documented request schemas) ──────────────────
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): string | null {
  const v = email.trim();
  if (!v) return 'Enter your email address.';
  if (v.length > 254 || !EMAIL.test(v)) return 'Enter a valid email address.';
  return null;
}

/** New-password rule from the API (10–128 characters). The backend also rejects known-breached passwords. */
export function validateNewPassword(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  return null;
}

/** The backend's email normalisation (trim + lower case), used to compare a confirmed session with what was submitted. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * A signup whose confirmed session belongs to a different account than the one
 * submitted: either the signup did not complete, or this browser kept an
 * existing session. The existing session is left as it is; the signup is not
 * sent again.
 */
export class SignupIdentityMismatchError extends ApiError {}

/** Tokens from emailed links (16–256 characters). */
export function isPlausibleToken(token: string | null | undefined): token is string {
  return !!token && token.length >= 16 && token.length <= 256 && /^[\w.~-]+$/.test(token);
}

// ── Implementation ───────────────────────────────────────────────────────
const SESSION_OP = 'GET /auth/session';

function sessionNotKept(): ApiError {
  return new ApiError({
    category: 'unexpected-response',
    operation: SESSION_OP,
    message: 'You were signed in, but this browser did not keep the session. Make sure cookies are allowed for this site, then try again.',
  });
}

function unconfirmed(operation: string): ApiError {
  return new ApiError({
    category: 'timeout',
    operation,
    message: 'We could not confirm whether this completed because the connection was interrupted. Check your connection and sign in again; do not create a second account.',
  });
}

function signupMismatch(operation: string): ApiError {
  return new SignupIdentityMismatchError({
    category: 'unexpected-response',
    operation,
    message:
      'We could not confirm that your new account was created. This browser is still signed in to a different account, which has not been changed. Do not create another account: sign out, then sign in with the email address you registered.',
  });
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ApiError({ category: 'aborted', message: safeMessage('aborted'), operation: SESSION_OP }));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new ApiError({ category: 'aborted', message: safeMessage('aborted'), operation: SESSION_OP }));
      },
      { once: true },
    );
  });
}

export function createAuthService(client: ApiClient, opts: { confirmAttempts?: number; confirmDelayMs?: number } = {}): AuthService {
  const confirmAttempts = opts.confirmAttempts ?? 2;
  const confirmDelayMs = opts.confirmDelayMs ?? 1000;

  async function getSession(call: Call = {}): Promise<SessionState> {
    try {
      return adaptSession(await client.get('/auth/session', { signal: call.signal }));
    } catch (e) {
      return sessionFromError(e);
    }
  }

  /** Bounded session check after an uncertain write: at most `confirmAttempts` reads, never a write. */
  async function confirmSession(call: Call): Promise<SessionState | null> {
    for (let attempt = 0; attempt < confirmAttempts; attempt += 1) {
      try {
        return await getSession(call);
      } catch (e) {
        if (!isApiError(e) || !e.retryable || attempt === confirmAttempts - 1) return null;
        await delay(confirmDelayMs, call.signal);
      }
    }
    return null;
  }

  /**
   * Shared login/signup tail: authoritative confirmation, outcome-unknown recovery.
   * `expectedEmail` (signup): the confirmed session must belong to the submitted
   * address; any other signed-in account is never accepted as the new one.
   */
  async function establish(operation: string, write: () => Promise<unknown>, call: Call, expectedEmail?: string): Promise<AuthenticatedSession> {
    const accept = (s: AuthenticatedSession): AuthenticatedSession => {
      if (expectedEmail !== undefined && normalizeEmail(s.user.email) !== normalizeEmail(expectedEmail)) throw signupMismatch(operation);
      return s;
    };
    await client.ensureReady({ signal: call.signal });
    try {
      await write();
    } catch (e) {
      if (isApiError(e) && e.outcomeUnknown) {
        const s = await confirmSession(call);
        if (s?.status === 'authenticated') return accept(s);
        throw unconfirmed(operation);
      }
      throw e;
    }
    const s = await confirmSession(call);
    if (!s) throw unconfirmed(operation);
    if (s.status !== 'authenticated') throw sessionNotKept();
    return accept(s);
  }

  return {
    getSession,

    login(input, call = {}) {
      const body = { email: input.email.trim(), password: input.password };
      return establish('POST /auth/login', () => client.post('/auth/login', { body, timeoutProfile: 'auth', signal: call.signal }), call);
    },

    signup(input, call = {}) {
      const body = { name: input.name.trim(), email: input.email.trim(), password: input.password, accountType: input.accountType };
      return establish('POST /auth/signup', () => client.post('/auth/signup', { body, timeoutProfile: 'auth', signal: call.signal }), call, body.email);
    },

    async logout(call = {}) {
      let error: ApiError | undefined;
      try {
        await client.post('/auth/logout', { timeoutProfile: 'auth', signal: call.signal });
      } catch (e) {
        // 401: the session had already ended server-side — that is a confirmed sign-out.
        if (!(isApiError(e) && e.category === 'unauthenticated')) error = isApiError(e) ? e : new ApiError({ category: 'network', message: safeMessage('network'), operation: 'POST /auth/logout', cause: e });
      }
      const s = await confirmSession(call);
      if (s?.status === 'anonymous') return { serverConfirmed: true };
      return {
        serverConfirmed: false,
        error:
          error ??
          new ApiError({ category: 'unexpected-response', operation: 'POST /auth/logout', message: 'The server did not confirm sign-out. Your session may still be active on this device.' }),
      };
    },

    async switchOrganization(current, organizationId, call = {}) {
      const operation = 'PUT /auth/session/active-organization';
      if (organizationId !== null && !current.memberships.some((m) => m.organizationId === organizationId)) {
        throw new ApiError({ category: 'forbidden', operation, message: 'You are not a member of that organisation.' });
      }
      await client.ensureReady({ signal: call.signal });
      try {
        await client.put('/auth/session/active-organization', { body: { organizationId }, timeoutProfile: 'auth', signal: call.signal });
      } catch (e) {
        if (!(isApiError(e) && e.outcomeUnknown)) throw e;
        // fall through to confirmation: the switch may have been applied
      }
      const s = await confirmSession(call);
      if (!s) throw unconfirmed(operation);
      if (s.status !== 'authenticated') throw new ApiError({ category: 'unauthenticated', operation: SESSION_OP, message: safeMessage('unauthenticated') });
      const ctx = resolveOrganizationContext(s);
      const applied = organizationId === null ? s.activeOrganizationId === null : ctx.kind === 'active' && ctx.membership.organizationId === organizationId;
      if (!applied) throw new ApiError({ category: 'unexpected-response', operation, message: 'The organisation could not be selected. Please try again.' });
      return s;
    },

    async forgotPassword(email, call = {}) {
      await client.ensureReady({ signal: call.signal });
      await client.post('/auth/password/forgot', { body: { email: email.trim() }, timeoutProfile: 'auth', signal: call.signal });
    },

    async resetPassword(token, password, call = {}) {
      await client.ensureReady({ signal: call.signal });
      await client.post('/auth/password/reset', { body: { token, password }, timeoutProfile: 'auth', signal: call.signal });
    },

    async changePassword(currentPassword, newPassword, call = {}) {
      await client.ensureReady({ signal: call.signal });
      await client.post('/auth/password/change', { body: { currentPassword, newPassword }, timeoutProfile: 'auth', signal: call.signal });
    },

    async verifyEmail(token, call = {}) {
      await client.ensureReady({ signal: call.signal });
      await client.post('/auth/email/verify', { body: { token }, timeoutProfile: 'auth', signal: call.signal });
    },

    async resendVerification(call = {}) {
      await client.ensureReady({ signal: call.signal });
      await client.post('/auth/email/resend', { timeoutProfile: 'auth', signal: call.signal });
    },
  };
}
