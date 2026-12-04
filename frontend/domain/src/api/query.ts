/**
 * TanStack Query conventions shared by web and city.
 *
 * Query keys: ['grooveli', mode, scope, ...]
 *   public : ['grooveli', mode, 'public', resource, params?]
 *   session: ['grooveli', mode, 'session']
 *   user   : ['grooveli', mode, 'user', userId, resource, params?]
 *   org    : ['grooveli', mode, 'org', userId, organizationId, resource, params?]
 *
 * The mode segment keeps mock and API data apart; userId keeps one person's
 * data from another's; organizationId keeps workspaces apart even for the
 * same person. Cleanup helpers below remove whole scopes on logout, user
 * change, organisation change and mode change.
 */
import type { QueryClient, QueryClientConfig, QueryKey } from '@tanstack/query-core';
import { ApiError, MAX_AUTO_RETRY_AFTER_MS } from './errors';
import type { DataMode } from './mode';

export const QUERY_ROOT = 'grooveli';
export type QueryScopeName = 'public' | 'session' | 'user' | 'org';

/** Drops undefined / null / '' so equivalent params produce one cache entry. */
export function normaliseParams<T extends object>(params: T | undefined): Partial<T> | undefined {
  if (!params) return undefined;
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    (out as Record<string, unknown>)[k] = Array.isArray(v) ? [...v].sort() : v;
  }
  return Object.keys(out).length ? out : undefined;
}

const tail = (resource: string, params?: object) => {
  const p = normaliseParams(params);
  return p === undefined ? ([resource] as const) : ([resource, p] as const);
};

export const queryKeys = {
  /** Everything for one data mode. */
  mode: (mode: DataMode) => [QUERY_ROOT, mode] as const,
  scope: (mode: DataMode, scope: QueryScopeName) => [QUERY_ROOT, mode, scope] as const,
  public: (mode: DataMode, resource: string, params?: object) => [QUERY_ROOT, mode, 'public', ...tail(resource, params)] as const,
  session: (mode: DataMode) => [QUERY_ROOT, mode, 'session'] as const,
  /** Data personalised by the session cookie but not keyed by user id (e.g. GET /city/me). Cleared with the session. */
  sessionScoped: (mode: DataMode, resource: string) => [QUERY_ROOT, mode, 'session', resource] as const,
  user: (mode: DataMode, userId: string, resource: string, params?: object) => [QUERY_ROOT, mode, 'user', userId, ...tail(resource, params)] as const,
  org: (mode: DataMode, userId: string, organizationId: string, resource: string, params?: object) =>
    [QUERY_ROOT, mode, 'org', userId, organizationId, ...tail(resource, params)] as const,
};

export const MAX_QUERY_RETRIES = 2;

/**
 * Queries retry only transient failures of idempotent requests, at most twice.
 * Authentication, permission, plan, validation and contract errors never retry.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return error.idempotent && error.retryable && failureCount < MAX_QUERY_RETRIES;
}

/** Exponential backoff (1 s, 2 s, 4 s … capped at 8 s), or the server's Retry-After. */
export function retryDelay(attempt: number, error: unknown): number {
  if (error instanceof ApiError && error.retryAfterMs !== null) return Math.min(error.retryAfterMs, MAX_AUTO_RETRY_AFTER_MS);
  return Math.min(1000 * 2 ** attempt, 8000);
}

export const STALE_TIME = {
  /** Public catalogue data (jobs, organisations, city world). */
  public: 60_000,
  /** User and organisation data. */
  private: 30_000,
  session: 5 * 60_000,
} as const;

export function createQueryClientConfig(overrides: QueryClientConfig['defaultOptions'] = {}): QueryClientConfig {
  return {
    defaultOptions: {
      ...overrides,
      queries: {
        staleTime: STALE_TIME.private,
        gcTime: 5 * 60_000,
        retry: shouldRetryQuery,
        retryDelay,
        refetchOnWindowFocus: false,
        ...overrides.queries,
      },
      mutations: {
        // Never retry writes automatically: a timed-out POST may have succeeded.
        retry: false,
        ...overrides.mutations,
      },
    },
  };
}

const keyScope = (key: QueryKey): { mode?: unknown; scope?: unknown; userId?: unknown; organizationId?: unknown } =>
  key[0] === QUERY_ROOT ? { mode: key[1], scope: key[2], userId: key[2] === 'user' || key[2] === 'org' ? key[3] : undefined, organizationId: key[2] === 'org' ? key[4] : undefined } : {};

async function removeWhere(client: QueryClient, predicate: (key: QueryKey) => boolean): Promise<void> {
  const filters = { predicate: (q: { queryKey: QueryKey }) => predicate(q.queryKey) };
  await client.cancelQueries(filters);
  client.removeQueries(filters);
}

/** Logout or a different person signing in: drop session, user and org data (every mode). */
export async function clearSessionScopedQueries(client: QueryClient): Promise<void> {
  await removeWhere(client, (k) => {
    const s = keyScope(k).scope;
    return s === 'session' || s === 'user' || s === 'org';
  });
  client.getMutationCache().clear();
}

/** Organisation switch: drop data for organisations other than the new one (or all org data). */
export async function clearOrganizationQueries(client: QueryClient, keep?: { userId: string; organizationId: string }): Promise<void> {
  await removeWhere(client, (k) => {
    const s = keyScope(k);
    if (s.scope !== 'org') return false;
    return !keep || s.userId !== keep.userId || s.organizationId !== keep.organizationId;
  });
}

/** Data-mode change (e.g. a dev toggle): drop everything cached for the old mode. */
export async function clearModeQueries(client: QueryClient, mode: DataMode): Promise<void> {
  await removeWhere(client, (k) => keyScope(k).mode === mode);
}

export interface SessionIdentity {
  userId: string | null;
  activeOrganizationId: string | null;
}

export type SessionTransition = 'none' | 'user-changed' | 'organization-changed';

/** Classifies a session change; cache cleanup follows from it. */
export function classifySessionTransition(prev: SessionIdentity | null, next: SessionIdentity | null): SessionTransition {
  const pu = prev?.userId ?? null;
  const nu = next?.userId ?? null;
  if (pu !== nu) return 'user-changed';
  if ((prev?.activeOrganizationId ?? null) !== (next?.activeOrganizationId ?? null)) return 'organization-changed';
  return 'none';
}

/** Applies the cleanup a session change requires. Call it whenever the session query resolves. */
export async function reconcileSessionCache(client: QueryClient, prev: SessionIdentity | null, next: SessionIdentity | null): Promise<SessionTransition> {
  const t = classifySessionTransition(prev, next);
  if (t === 'user-changed') await clearSessionScopedQueries(client);
  else if (t === 'organization-changed') {
    const userId = next?.userId;
    const organizationId = next?.activeOrganizationId;
    await clearOrganizationQueries(client, userId && organizationId ? { userId, organizationId } : undefined);
  }
  return t;
}
