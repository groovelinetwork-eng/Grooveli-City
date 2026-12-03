/**
 * Coordinated timeout policy (browser client ↔ same-origin proxy ↔ hosting).
 *
 * Observed: Render free-tier cold start ≈ 57–62 s (62.2 s on 2026-11-28);
 * warm responses ≈ 0.5–2.5 s. Render spins an idle service down after ~15 min.
 *
 *   hosting function limit (route maxDuration)   60 s
 *   proxy upstream timeout                        55 s  (< hosting limit, so the proxy can answer 504 itself)
 *   browser 'coldStart' timeout                   60 s  (> proxy timeout, so the browser receives the proxy's
 *                                                        structured 504 rather than aborting first)
 *
 * A cold first request therefore ends in a retryable 504 at ~55 s while the
 * backend finishes waking; the query layer's retry then succeeds. Writes are
 * never retried: authentication and other writes call `client.ensureReady()`
 * first (one on-demand GET /health, no polling), then run with the shorter
 * 'auth' / 'read' budgets against a warm server.
 */
export interface TimeoutProfiles {
  /** Ordinary request against a warm backend. */
  read: number;
  /** Any request while the backend may be asleep (no response seen recently). */
  coldStart: number;
  /** Login, signup, password and session writes — after ensureReady(). */
  auth: number;
  /** File uploads and downloads. Bounded by the proxy timeout when proxied. */
  transfer: number;
}

export type TimeoutProfile = keyof TimeoutProfiles;

export const DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS = 55_000;
/** Vercel `maxDuration` for the proxy route; must exceed the upstream timeout. Allowed on every Vercel plan. */
export const PROXY_MAX_DURATION_S = 60;

export const DEFAULT_TIMEOUTS: TimeoutProfiles = {
  read: 20_000,
  coldStart: DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS + 5_000,
  auth: 30_000,
  transfer: DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS + 5_000,
};

/** How long after the last real response the backend is assumed awake (Render idles out at ~15 min). */
export const WARM_WINDOW_MS = 10 * 60_000;

/** Upper bound for ensureReady(): two cold-start attempts at most. No background polling. */
export const READINESS_MAX_WAIT_MS = 2 * DEFAULT_TIMEOUTS.coldStart;
