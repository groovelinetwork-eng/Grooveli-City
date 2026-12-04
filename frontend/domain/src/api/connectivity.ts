/**
 * Tracks in-flight requests so the UI can show a calm "server is waking up"
 * state during Render cold starts (~57–62 s observed) instead of a spinner
 * that looks broken, and can tell a slow server from a failed request.
 * Framework-agnostic: React reads it via useSyncExternalStore.
 * It never sends requests of its own (no keep-alive pings).
 */
import type { ApiErrorCategory } from './errors';
import { WARM_WINDOW_MS } from './timeouts';

export type ConnectivityStatus =
  /** Nothing in flight; no unresolved transport failure. */
  | 'idle'
  /** Requests in flight, within normal time. */
  | 'busy'
  /** A request exceeded the slow threshold while the backend was believed awake. */
  | 'slow'
  /** A request exceeded the slow threshold while the backend was cold: most likely a cold start. */
  | 'waking'
  /** The last transport-level attempt failed (network / timeout / gateway) and nothing has succeeded since. */
  | 'unreachable';

export interface ConnectivitySnapshot {
  status: ConnectivityStatus;
  pending: number;
  /** In-flight requests that exceeded the slow threshold. */
  slow: number;
  /** A real backend response was seen within WARM_WINDOW_MS. */
  warm: boolean;
  /** Category of the most recent transport-level failure since the last response. */
  lastFailure: ApiErrorCategory | null;
}

export interface RequestTracker {
  markSlow(): void;
  /** `responded`: the backend itself answered (any status except gateway 502/503/504). */
  end(outcome: 'success' | ApiErrorCategory, responded?: boolean): void;
}

export interface ConnectivityMonitor {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ConnectivitySnapshot;
  /** True when a backend response was seen within the warm window. */
  isWarm(now?: number): boolean;
  /** @internal used by the API client */
  begin(): RequestTracker;
}

const TRANSPORT_FAILURES: ReadonlySet<ApiErrorCategory> = new Set(['network', 'timeout', 'unavailable']);

export function createConnectivityMonitor(opts: { now?: () => number; warmWindowMs?: number } = {}): ConnectivityMonitor {
  const now = opts.now ?? (() => Date.now());
  const warmWindow = opts.warmWindowMs ?? WARM_WINDOW_MS;
  let pending = 0;
  let slow = 0;
  let lastResponseAt: number | null = null;
  let lastFailure: ApiErrorCategory | null = null;
  let snapshot: ConnectivitySnapshot = { status: 'idle', pending: 0, slow: 0, warm: false, lastFailure: null };
  const listeners = new Set<() => void>();
  const isWarm = (t = now()) => lastResponseAt !== null && t - lastResponseAt < warmWindow;

  const publish = () => {
    const warm = isWarm();
    const status: ConnectivityStatus = slow > 0 ? (warm ? 'slow' : 'waking') : pending > 0 ? 'busy' : lastFailure ? 'unreachable' : 'idle';
    const s = snapshot;
    if (s.status === status && s.pending === pending && s.slow === slow && s.warm === warm && s.lastFailure === lastFailure) return;
    snapshot = { status, pending, slow, warm, lastFailure };
    for (const l of listeners) l();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    isWarm,
    begin() {
      pending += 1;
      let isSlow = false;
      let done = false;
      publish();
      return {
        markSlow() {
          if (done || isSlow) return;
          isSlow = true;
          slow += 1;
          publish();
        },
        end(outcome, responded = outcome === 'success') {
          if (done) return;
          done = true;
          pending -= 1;
          if (isSlow) slow -= 1;
          if (responded) {
            lastResponseAt = now();
            lastFailure = null;
          } else if (TRANSPORT_FAILURES.has(outcome as ApiErrorCategory)) lastFailure = outcome as ApiErrorCategory;
          // aborted requests say nothing about reachability
          publish();
        },
      };
    },
  };
}
