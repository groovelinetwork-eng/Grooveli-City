import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { cityMeQuery, clearSessionScopedQueries, createAuthChannel, createQueryClientConfig, createSessionEpoch, logoutTiming, publicQueries } from '@grooveli/frontend-domain/api';
import { identityFromVisitor, type CityIdentity } from '../services/identity';
import { getCityServices } from '../services/api';

/**
 * Server-state provider for the city. Static geometry and assets never wait
 * on it: the scene renders immediately and dynamic data arrives separately.
 */
export function CityQueryProvider({ children, client }: { children: ReactNode; client?: QueryClient }) {
  const [qc] = useState(() => client ?? new QueryClient(createQueryClientConfig()));
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

/**
 * Public city world (`GET /city/world`). Used only by the API-mode app branch.
 */
export function useCityWorldQuery() {
  return useQuery(publicQueries.cityWorld(getCityServices()));
}

/** Games catalogue (`GET /games`, a documented non-enveloped response). */
export function useGamesCatalogueQuery() {
  return useQuery(publicQueries.games(getCityServices()));
}

/**
 * Visitor identity and private-cache invalidation for API mode.
 *
 * Mirrors the web provider's two-phase logout: `logout-begin` hides the
 * identity and clears private caches at once; the matching completion (or
 * failure, or the recovery timeout when no completion arrives) leaves the
 * visitor signed out on this device. After that, focus refetches cannot show
 * the old identity again; only a confirmed `signed-in` event does. A newer
 * sign-in makes earlier logout events obsolete. Public exploration (world,
 * directory, HQ) never depends on this state.
 */
export function useCityIdentity(): CityIdentity {
  const qc = useQueryClient();
  const service = useMemo(() => getCityServices(), []);
  const epoch = useMemo(createSessionEpoch, []);
  const [revalidating, setRevalidating] = useState(false);
  const [signedOutLocally, setSignedOutLocally] = useState(false);
  const revalidationSequence = useRef(0);
  const pendingLogout = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const logoutPhases = useRef(new Map<string, 'pending' | 'recovered' | 'obsolete'>());
  const query = useMemo(() => {
    const base = cityMeQuery(service);
    return { ...base, queryFn: epoch.guard(base.queryFn) };
  }, [epoch, service]);
  const me = useQuery({ ...query, refetchOnWindowFocus: true });
  useEffect(() => {
    const channel = createAuthChannel();
    const purge = async (sequence: number) => {
      await qc.cancelQueries({ predicate: (candidate) => candidate.queryKey[0] === 'grooveli' && ['session', 'user', 'org'].includes(String(candidate.queryKey[2])) });
      if (sequence !== revalidationSequence.current) return false;
      await clearSessionScopedQueries(qc);
      if (sequence !== revalidationSequence.current) return false;
      qc.removeQueries({ queryKey: query.queryKey, exact: true });
      return true;
    };
    const settle = () => {
      if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
      pendingLogout.current = null;
      const sequence = ++revalidationSequence.current;
      epoch.advance();
      setSignedOutLocally(true);
      setRevalidating(false);
      void clearSessionScopedQueries(qc).then(() => {
        if (sequence !== revalidationSequence.current) return;
        qc.setQueryData(query.queryKey, null);
      });
    };
    const revalidate = (signedIn: boolean, signOut: boolean) => {
      const sequence = ++revalidationSequence.current;
      epoch.advance();
      setRevalidating(true);
      if (signOut) setSignedOutLocally(true);
      void (async () => {
        if (!(await purge(sequence))) return;
        try {
          const visitor = await qc.fetchQuery({ ...query, queryFn: epoch.guard(query.queryFn), staleTime: 0, retry: false });
          if (sequence === revalidationSequence.current && signedIn && visitor) setSignedOutLocally(false);
        } catch {
          // Public exploration remains available; identity stays unavailable until a confirmed result.
        } finally {
          if (sequence === revalidationSequence.current) setRevalidating(false);
        }
      })();
    };
    const unsubscribe = channel.subscribe((event, transitionId) => {
      if (event === 'logout-begin') {
        if (!transitionId) return;
        if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
        logoutPhases.current.set(transitionId, 'pending');
        const timer = setTimeout(() => {
          if (pendingLogout.current?.id !== transitionId) return;
          logoutPhases.current.set(transitionId, 'recovered');
          settle();
        }, logoutTiming.recoveryMs);
        pendingLogout.current = { id: transitionId, timer };
        const sequence = ++revalidationSequence.current;
        epoch.advance();
        setSignedOutLocally(true);
        setRevalidating(true);
        void purge(sequence);
        return;
      }
      if (event === 'logout-complete' || event === 'logout-failed') {
        if (!transitionId) return;
        const phase = logoutPhases.current.get(transitionId);
        if (phase === 'obsolete') return;
        if (phase === 'pending' || phase === 'recovered') {
          if (event === 'logout-complete') logoutPhases.current.delete(transitionId);
          else logoutPhases.current.set(transitionId, 'recovered');
          settle();
          return;
        }
        if (!pendingLogout.current) revalidate(false, false); // begin not seen here: the backend decides
        return;
      }
      if (event === 'signed-in') {
        if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
        pendingLogout.current = null;
        for (const [id, phase] of logoutPhases.current) if (phase !== 'obsolete') logoutPhases.current.set(id, 'obsolete');
        revalidate(true, false);
        return;
      }
      if (pendingLogout.current) return; // the logout in progress covers these
      revalidate(false, event === 'signed-out' || event === 'session-expired');
    });
    return () => {
      if (pendingLogout.current) clearTimeout(pendingLogout.current.timer);
      unsubscribe();
      channel.close();
    };
  }, [epoch, qc, query]);
  return useMemo(
    () =>
      revalidating
        ? identityFromVisitor(undefined, 'pending')
        : signedOutLocally
        ? identityFromVisitor(null, 'success')
        : identityFromVisitor(me.data, me.status, me.error),
    [me.data, me.status, me.error, revalidating, signedOutLocally],
  );
}

/** Detail is loaded only for the selected or explicitly deep-linked organization. */
export function useCityHqQuery(organizationId: string | null) {
  const service = useMemo(() => getCityServices(), []);
  return useQuery({
    ...publicQueries.hq(service, organizationId ?? ''),
    enabled: Boolean(organizationId),
  });
}
