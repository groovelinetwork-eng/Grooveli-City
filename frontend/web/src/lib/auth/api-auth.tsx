'use client';

/**
 * API-mode authentication for the web app.
 *
 * Source of truth: the backend session (`GET /auth/session`, httpOnly cookie).
 * Nothing about credentials or the session is stored in Zustand or browser
 * storage; the session lives only in the TanStack Query cache, keyed by mode.
 *
 * The provider:
 * - reconciles caches whenever the identity changes (user, organisation),
 *   advancing a session epoch so late responses cannot repopulate caches;
 * - re-validates the session after any 401 from a private request, and on
 *   window focus / other-tab auth events (never by polling);
 * - distinguishes loading, authenticated, anonymous, expired, unavailable and
 *   verification failure — a network failure is never treated as signed out.
 *
 * Logout is two-phase across tabs (`logout-begin`, then `logout-complete` or
 * `logout-failed` with the same transition id). Every tab hides private identity
 * and clears private caches at `logout-begin`. Once a sign-out is intended, no
 * backend answer (focus refetch, 401 re-check, late response) restores the old
 * identity; only a confirmed sign-in does. A newer sign-in makes earlier logout
 * events obsolete, so they cannot sign the newer user out locally.
 *
 * `email-verified` is advisory (08D): a tab showing a confirmed sign-in re-reads
 * the session from the backend; it never purges caches, clears sign-out intent or
 * interrupts a logout, and a signed-out tab ignores it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createAuthChannel,
  clearSessionScopedQueries,
  createSessionEpoch,
  ApiError,
  isApiError,
  logoutTiming,
  newLogoutTransitionId,
  queryKeys,
  reconcileSessionCache,
  sessionIdentity,
  STALE_TIME,
  type AuthChannel,
  type AuthEventType,
  type AuthenticatedSession,
  type LoginInput,
  type LogoutResult,
  type SessionEpoch,
  type SessionState,
  type SignupInput,
} from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { getAuthService, connectivity } from '@/lib/api/runtime';
import { apiErrorBus } from './auth-events';

export type AuthStatus =
  /** First check in progress (no answer yet). */
  | 'loading'
  /** An authentication event requires backend revalidation; private content is hidden. */
  | 'revalidating'
  /** Confirmed signed in. */
  | 'authenticated'
  /** Confirmed signed out, or signed out on this device by the user's own choice. */
  | 'anonymous'
  /** Was signed in during this visit; the backend now says signed out. */
  | 'expired'
  /** The backend could not be reached / timed out — the session is unknown, not signed out. */
  | 'unavailable'
  /** The session check failed in an unexpected way. */
  | 'error';

/** Logout outcome; `superseded` means a newer sign-in happened while it was in flight. */
export type LogoutOutcome = LogoutResult & { superseded?: boolean };

export interface AuthContextValue {
  status: AuthStatus;
  session: AuthenticatedSession | null;
  error: ApiError | null;
  /** Local sign-out intent: suppress generic protected-route redirects and use the explicit signed-out experience. */
  signOutIntent: boolean;
  /** A logout started in this tab is still in flight. */
  logoutPending: boolean;
  /** The check is taking long (cold start). */
  slow: boolean;
  refresh(): Promise<void>;
  /**
   * Re-reads the session without cancelling a check already in flight (it joins it).
   * Used after email verification; never changes sign-out intent or logout state.
   */
  syncSession(): Promise<void>;
  epoch: SessionEpoch;
  /** Applies a session confirmed by an auth operation (login, switch). */
  applySession(session: SessionState): Promise<void>;
  /** Local sign-out: cancels and removes private data. Used by logout and by password reset. */
  clearLocalSession(): Promise<void>;
  /** Immediately gates private content while logout/session revalidation is pending. */
  beginLocalSignOut(): void;
  /** Single-flight two-phase logout: concurrent calls share one backend request. */
  logout(): Promise<LogoutOutcome>;
  channel: AuthChannel;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const SESSION_KEY = queryKeys.session('api');
const PRIVATE_SCOPES = ['session', 'user', 'org'];
const unconfirmedLogout = () =>
  new ApiError({ category: 'unexpected-response', operation: 'POST /auth/logout', message: 'We could not confirm sign-out with the server. You are signed out on this device; sign in again to continue.' });
type LogoutPhase = 'pending' | 'recovered' | 'obsolete';

export function ApiAuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [epoch] = useState(createSessionEpoch);
  const [channel] = useState(createAuthChannel);
  const [slow, setSlow] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [revalidationError, setRevalidationError] = useState<ApiError | null>(null);
  const [signOutIntent, setSignOutIntentState] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const revalidationSequence = useRef(0);
  const signOutIntentRef = useRef(false);
  /** Another tab's logout this tab is waiting for, with its recovery timer. */
  const pendingLogout = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** Logout transitions this tab has seen, and whether a newer sign-in made them obsolete. */
  const logoutPhases = useRef(new Map<string, LogoutPhase>());
  /** This tab's own logout (single flight). */
  const logoutFlight = useRef<{ id: string; promise: Promise<LogoutOutcome> } | null>(null);
  /** Advanced by every confirmed sign-in; lets an in-flight logout notice it was superseded. */
  const signInGeneration = useRef(0);
  const wasAuthenticated = useRef(false);
  const explicitSignOut = useRef(false);
  const lastIdentity = useRef<ReturnType<typeof sessionIdentity> | null>(null);
  /** The receiving tab's sync for `email-verified`; events arriving meanwhile share it. */
  const advisorySync = useRef<Promise<void> | null>(null);

  const setSignOutIntent = useCallback((value: boolean) => {
    signOutIntentRef.current = value;
    setSignOutIntentState(value);
  }, []);

  const query = useQuery({
    queryKey: SESSION_KEY,
    queryFn: epoch.guard(({ signal }: { signal: AbortSignal }) => getAuthService().getSession({ signal })),
    staleTime: STALE_TIME.session,
    refetchOnWindowFocus: true,
  });

  // Identity transitions → epoch + cache reconciliation (user change clears everything private).
  const data = query.data;
  useEffect(() => {
    if (!data) return;
    const next = sessionIdentity(data);
    const prev = lastIdentity.current;
    lastIdentity.current = next;
    if (prev && (prev.userId !== next.userId || prev.activeOrganizationId !== next.activeOrganizationId)) {
      epoch.advance();
      void reconcileSessionCache(qc, prev, next).then(() => {
        // reconcile removes the session scope too; put the confirmed session back.
        qc.setQueryData(SESSION_KEY, data);
      });
    }
    // An authenticated answer after a sign-out intent is not shown (see `value`), so it must not mark the visit as signed in either.
    if (data.status === 'authenticated' && !signOutIntentRef.current) {
      wasAuthenticated.current = true;
      explicitSignOut.current = false;
    }
  }, [data, epoch, qc]);

  /** Cancels in-flight private requests and removes private caches (unless superseded). */
  const purgePrivate = useCallback(
    async (sequence: number) => {
      await qc.cancelQueries({ predicate: (candidate) => candidate.queryKey[0] === 'grooveli' && PRIVATE_SCOPES.includes(String(candidate.queryKey[2])) });
      if (sequence !== revalidationSequence.current) return false;
      await clearSessionScopedQueries(qc);
      if (sequence !== revalidationSequence.current) return false;
      qc.removeQueries({ queryKey: SESSION_KEY, exact: true });
      return true;
    },
    [qc],
  );

  /**
   * Re-reads the session after a change (email verification). A read already in
   * flight may have started before the change, so it is awaited (never cancelled:
   * it may belong to a revalidation) and a fresh read follows (Assignment 09, FE-903).
   * Late answers from an older identity are still discarded by the epoch guard.
   */
  const syncSession = useCallback(async () => {
    const refetch = () => qc.refetchQueries({ queryKey: SESSION_KEY, exact: true }, { cancelRefetch: false });
    if (qc.getQueryState(SESSION_KEY)?.fetchStatus === 'fetching') await refetch();
    await refetch();
  }, [qc]);

  /** Hides private content, clears private caches and asks the backend; the answer decides. */
  const revalidate = useCallback(
    (reason: AuthEventType | 'private-401' | 'unknown-logout') => {
      const sequence = ++revalidationSequence.current;
      epoch.advance();
      setRevalidating(true);
      setRevalidationError(null);
      lastIdentity.current = null;
      if (reason === 'signed-out' || reason === 'session-expired') {
        explicitSignOut.current = true;
        wasAuthenticated.current = false;
        setSignOutIntent(true);
      }
      void (async () => {
        if (!(await purgePrivate(sequence))) return;
        try {
          const confirmed = await qc.fetchQuery({
            queryKey: SESSION_KEY,
            queryFn: epoch.guard(({ signal }: { signal: AbortSignal }) => getAuthService().getSession({ signal })),
            staleTime: 0,
            retry: false,
          });
          if (sequence !== revalidationSequence.current) return;
          if (reason === 'signed-in' && confirmed.status === 'authenticated') {
            signInGeneration.current += 1;
            explicitSignOut.current = false;
            wasAuthenticated.current = true;
            lastIdentity.current = sessionIdentity(confirmed);
            setSignOutIntent(false);
          }
        } catch (error) {
          if (sequence !== revalidationSequence.current) return;
          setRevalidationError(isApiError(error) ? error : null);
        } finally {
          if (sequence === revalidationSequence.current) setRevalidating(false);
        }
      })();
    },
    [epoch, purgePrivate, qc, setSignOutIntent],
  );

  /** Ends a logout this tab was waiting for: signed out on this device, confirmed or not. */
  const settleLogout = useCallback(
    (confirmed: boolean) => {
      if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
      pendingLogout.current = null;
      const sequence = ++revalidationSequence.current;
      epoch.advance();
      setRevalidating(false);
      setRevalidationError(confirmed ? null : unconfirmedLogout());
      setSignOutIntent(true);
      explicitSignOut.current = true;
      wasAuthenticated.current = false;
      lastIdentity.current = { userId: null, activeOrganizationId: null };
      void clearSessionScopedQueries(qc).then(() => {
        if (sequence !== revalidationSequence.current) return;
        qc.setQueryData(SESSION_KEY, { status: 'anonymous' } satisfies SessionState);
      });
    },
    [epoch, qc, setSignOutIntent],
  );

  /** A confirmed sign-in makes every logout this tab is tracking obsolete. */
  const supersedeLogouts = useCallback(() => {
    if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
    pendingLogout.current = null;
    for (const [id, phase] of logoutPhases.current) if (phase !== 'obsolete') logoutPhases.current.set(id, 'obsolete');
  }, []);

  // A 401 from any private request: re-check the session (the backend decides).
  useEffect(
    () =>
      apiErrorBus.subscribe((error, key) => {
        if (!isApiError(error) || error.category !== 'unauthenticated') return;
        if (key && key[2] === 'session' && key.length === 3) return; // the session check itself
        // During or after a sign-out the private data is already gone; a re-check must not reopen it.
        if (pendingLogout.current || logoutFlight.current || signOutIntentRef.current) return;
        revalidate('private-401');
      }),
    [revalidate],
  );

  // Back/forward cache: a page restored from memory still holds the old session in its cache.
  // Reload so the boundary re-checks with the backend before anything private is shown again.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Other tabs (and the city under this origin) announce sign-in/out/switch.
  useEffect(
    () =>
      channel.subscribe((event, transitionId) => {
        if (event === 'email-verified') {
          // A stale or late event must not reopen a signed-out tab or disturb a logout/account switch.
          if (pendingLogout.current || logoutFlight.current || signOutIntentRef.current) return;
          if (qc.getQueryData<SessionState>(SESSION_KEY)?.status !== 'authenticated') return;
          // Its fresh read starts after this event arrived, so concurrent events share it (no duplicate reads).
          if (advisorySync.current) return;
          advisorySync.current = syncSession().finally(() => {
            advisorySync.current = null;
          });
          return;
        }
        if (event === 'logout-begin') {
          if (!transitionId || logoutFlight.current?.id === transitionId) return;
          if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
          logoutPhases.current.set(transitionId, 'pending');
          // Missing completion (initiating tab closed or crashed): stop waiting, stay signed out locally.
          const timer = setTimeout(() => {
            if (pendingLogout.current?.id !== transitionId) return;
            logoutPhases.current.set(transitionId, 'recovered');
            settleLogout(false);
          }, logoutTiming.recoveryMs);
          pendingLogout.current = { id: transitionId, timer };
          const sequence = ++revalidationSequence.current;
          epoch.advance();
          setRevalidating(true);
          setRevalidationError(null);
          setSignOutIntent(true);
          explicitSignOut.current = true;
          wasAuthenticated.current = false;
          lastIdentity.current = null;
          void purgePrivate(sequence);
          return;
        }
        if (event === 'logout-complete' || event === 'logout-failed') {
          if (!transitionId) return;
          const phase = logoutPhases.current.get(transitionId);
          if (phase === 'obsolete') return; // a newer sign-in happened after this logout began
          if (phase === 'pending' || phase === 'recovered') {
            // An unconfirmed end stays matchable: a later real completion of the same logout still applies.
            if (event === 'logout-complete') logoutPhases.current.delete(transitionId);
            else logoutPhases.current.set(transitionId, 'recovered');
            settleLogout(event === 'logout-complete');
            return;
          }
          // Begin never seen here (tab opened mid-logout): ask the backend without forcing a sign-out.
          if (!pendingLogout.current && !logoutFlight.current) revalidate('unknown-logout');
          return;
        }
        if (event === 'signed-in') {
          supersedeLogouts();
          revalidate('signed-in');
          return;
        }
        // A logout in progress already covers sign-out, expiry and organisation changes.
        if (pendingLogout.current || logoutFlight.current) return;
        revalidate(event);
      }, { advisory: true }),
    [channel, epoch, purgePrivate, qc, revalidate, settleLogout, setSignOutIntent, supersedeLogouts, syncSession],
  );
  useEffect(
    () => () => {
      if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
      channel.close();
    },
    [channel],
  );

  // Slow first check (cold start) indicator.
  useEffect(
    () =>
      connectivity.subscribe(() => {
        const s = connectivity.getSnapshot().status;
        setSlow(s === 'waking' || s === 'slow');
      }),
    [],
  );

  const applySession = useCallback(
    async (session: SessionState) => {
      const prev = lastIdentity.current;
      const next = sessionIdentity(session);
      if (prev && (prev.userId !== next.userId || prev.activeOrganizationId !== next.activeOrganizationId)) {
        epoch.advance();
        await reconcileSessionCache(qc, prev, next);
      }
      lastIdentity.current = next;
      if (session.status === 'authenticated') {
        signInGeneration.current += 1;
        supersedeLogouts();
        wasAuthenticated.current = true;
        explicitSignOut.current = false;
        setRevalidating(false);
        setRevalidationError(null);
        setSignOutIntent(false);
      }
      qc.setQueryData(SESSION_KEY, session);
    },
    [epoch, qc, setSignOutIntent, supersedeLogouts],
  );

  const clearLocalSession = useCallback(async () => {
    explicitSignOut.current = true;
    wasAuthenticated.current = false;
    setSignOutIntent(true);
    epoch.advance();
    revalidationSequence.current += 1;
    setRevalidating(false);
    setRevalidationError(null);
    const prev = lastIdentity.current ?? { userId: '__unknown__', activeOrganizationId: null };
    lastIdentity.current = { userId: null, activeOrganizationId: null };
    qc.setQueryData(SESSION_KEY, { status: 'anonymous' } satisfies SessionState);
    await reconcileSessionCache(qc, prev, { userId: null, activeOrganizationId: null });
    qc.removeQueries({ queryKey: SESSION_KEY, exact: true });
    qc.setQueryData(SESSION_KEY, { status: 'anonymous' } satisfies SessionState);
  }, [epoch, qc, setSignOutIntent]);

  const beginLocalSignOut = useCallback(() => {
    explicitSignOut.current = true;
    wasAuthenticated.current = false;
    epoch.advance();
    const sequence = ++revalidationSequence.current;
    setRevalidating(true);
    setRevalidationError(null);
    setSignOutIntent(true);
    lastIdentity.current = null;
    void purgePrivate(sequence);
  }, [epoch, purgePrivate, setSignOutIntent]);

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: SESSION_KEY, exact: true });
  }, [qc]);


  const logout = useCallback((): Promise<LogoutOutcome> => {
    if (logoutFlight.current) return logoutFlight.current.promise;
    const id = newLogoutTransitionId();
    const generation = signInGeneration.current;
    beginLocalSignOut();
    setLogoutPending(true);
    // Announced before the backend request starts, so other tabs hide private data immediately.
    channel.post('logout-begin', id);
    // Leaving mid-logout: other tabs stop waiting and stay signed out locally.
    const onPageHide = () => channel.post('logout-failed', id);
    window.addEventListener('pagehide', onPageHide);
    const promise = (async (): Promise<LogoutOutcome> => {
      let result: LogoutResult;
      try {
        result = await getAuthService().logout();
      } catch (error) {
        result = { serverConfirmed: false, error: isApiError(error) ? error : unconfirmedLogout() };
      } finally {
        window.removeEventListener('pagehide', onPageHide);
      }
      if (signInGeneration.current !== generation) {
        // A newer sign-in was confirmed meanwhile: do not clear it locally; the backend decides.
        channel.post(result.serverConfirmed ? 'logout-complete' : 'logout-failed', id);
        void refresh();
        return { ...result, superseded: true };
      }
      await clearLocalSession();
      if (!result.serverConfirmed) setRevalidationError(result.error ?? unconfirmedLogout());
      channel.post(result.serverConfirmed ? 'logout-complete' : 'logout-failed', id);
      return result;
    })().finally(() => {
      logoutFlight.current = null;
      setLogoutPending(false);
    });
    logoutFlight.current = { id, promise };
    return promise;
  }, [beginLocalSignOut, channel, clearLocalSession, refresh]);

  const value = useMemo<AuthContextValue>(() => {
    let status: AuthStatus;
    const error = isApiError(query.error) ? query.error : null;
    if (revalidating) status = 'revalidating';
    // After a sign-out intent only a confirmed sign-in shows an identity again (focus refetches, 401 re-checks and late answers do not).
    else if (signOutIntent) status = 'anonymous';
    else if (revalidationError) status = isApiError(revalidationError) && ['network', 'timeout', 'unavailable', 'rate-limited', 'server'].includes(revalidationError.category) ? 'unavailable' : 'error';
    else if (query.data?.status === 'authenticated') status = 'authenticated';
    else if (query.data?.status === 'anonymous') status = wasAuthenticated.current && !explicitSignOut.current ? 'expired' : 'anonymous';
    else if (query.status === 'error') status = error && ['network', 'timeout', 'unavailable', 'rate-limited', 'server'].includes(error.category) ? 'unavailable' : 'error';
    else status = 'loading';
    // A refetch that failed after a confirmed answer keeps the last confirmed state (no flash, no false sign-out).
    return {
      status,
      session: revalidating || signOutIntent || revalidationError ? null : query.data?.status === 'authenticated' ? query.data : null,
      error: revalidationError ?? error,
      slow,
      signOutIntent,
      logoutPending,
      refresh,
      syncSession,
      epoch,
      applySession,
      clearLocalSession,
      beginLocalSignOut,
      logout,
      channel,
    };
  }, [query.data, query.status, query.error, slow, signOutIntent, logoutPending, refresh, syncSession, epoch, applySession, clearLocalSession, beginLocalSignOut, logout, channel, revalidating, revalidationError]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Authoritative auth state (API mode). Throws if used outside ApiAuthProvider. */
export function useAuth(): AuthContextValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth must be used inside ApiAuthProvider (API mode).');
  return v;
}

/** Same as useAuth but null in mock mode / outside the provider. */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  if (config.dataMode !== 'api') return <>{children}</>;
  return <ApiAuthProvider>{children}</ApiAuthProvider>;
}

// ── Mutations (never retried; duplicate submissions blocked by isPending) ──
export function useLogin() {
  const auth = useAuth();
  return useMutation({
    mutationKey: ['grooveli', 'api', 'auth', 'login'],
    mutationFn: (input: LoginInput) => getAuthService().login(input),
    onSuccess: async (session) => {
      await auth.applySession(session);
      auth.channel.post('signed-in');
    },
  });
}

export function useSignup() {
  const auth = useAuth();
  return useMutation({
    mutationKey: ['grooveli', 'api', 'auth', 'signup'],
    mutationFn: (input: SignupInput) => getAuthService().signup(input),
    onSuccess: async (session) => {
      await auth.applySession(session);
      auth.channel.post('signed-in');
    },
  });
}

/**
 * Logout: hides private data in every tab first, ends the server session,
 * clears local private data whatever the outcome, and reports whether the
 * server confirmed it. Single flight is enforced by the provider (mutation
 * keys do not deduplicate), so concurrent calls make one backend request.
 */
export function useLogout() {
  const auth = useAuth();
  const router = useRouter();
  return useMutation({
    mutationKey: ['grooveli', 'api', 'auth', 'logout'],
    mutationFn: async () => {
      const result = await auth.logout();
      if (!result.superseded) router.replace(`/login?signedOut=${result.serverConfirmed ? '1' : 'unconfirmed'}`);
      return result;
    },
  });
}

export function useSwitchOrganization() {
  const auth = useAuth();
  return useMutation({
    mutationKey: ['grooveli', 'api', 'auth', 'switch-organization'],
    mutationFn: async (organizationId: string | null) => {
      if (!auth.session) throw new Error('Not signed in');
      return getAuthService().switchOrganization(auth.session, organizationId);
    },
    onSuccess: async (session) => {
      await auth.applySession(session);
      auth.channel.post('organization-changed');
    },
    onError: (e) => {
      // Membership may have changed server-side (e.g. revoked): re-check.
      if (isApiError(e) && (e.category === 'forbidden' || e.category === 'unauthenticated')) void auth.refresh();
    },
  });
}

export function useForgotPassword() {
  return useMutation({ mutationFn: (email: string) => getAuthService().forgotPassword(email) });
}

export function useResetPassword() {
  const auth = useOptionalAuth();
  return useMutation({
    mutationFn: ({ token, password }: { token: string; password: string }) => getAuthService().resetPassword(token, password),
    // The backend revokes every session for the user: drop anything local.
    onSuccess: async () => {
      await auth?.clearLocalSession();
      auth?.channel.post('signed-out');
    },
  });
}

export function useChangePassword() {
  return useMutation({ mutationFn: ({ currentPassword, newPassword }: { currentPassword: string; newPassword: string }) => getAuthService().changePassword(currentPassword, newPassword) });
}

/**
 * Confirms an emailed verification link. The endpoint does not say which account
 * the link belonged to, so this tab re-reads its own session (awaited, so the
 * result screen shows the backend's answer) and tells other same-origin tabs to
 * do the same. Nothing identifying is broadcast.
 */
export function useVerifyEmail() {
  const auth = useOptionalAuth();
  return useMutation({
    mutationKey: ['grooveli', 'api', 'auth', 'verify-email'],
    mutationFn: (token: string) => getAuthService().verifyEmail(token),
    onSuccess: async () => {
      auth?.channel.post('email-verified');
      await auth?.syncSession();
    },
  });
}

export function useResendVerification() {
  return useMutation({ mutationKey: ['grooveli', 'api', 'auth', 'resend-verification'], mutationFn: () => getAuthService().resendVerification() });
}
