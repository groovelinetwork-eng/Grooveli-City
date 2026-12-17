/**
 * Games HTTP synchronisation: monotonic session merging, poll scheduling with
 * backoff, and a single-flight action runner. Framework-free (the web hooks wire
 * these into TanStack Query).
 *
 * Rate limits (backend/api/src/common/throttle.guard.ts + @nestjs/throttler 6.8):
 * signed-in requests are counted per user AND per endpoint, 120 per 60 s by
 * default, in one in-memory store. Polling one session every 2.5 s (1.2 s while
 * another player is to move) is 24–50 per minute on GET /games/sessions/{id};
 * every open tab of the same account adds its own, so three tabs on the same
 * game can reach the limit. The scheduler
 * therefore backs off on 429 (honouring Retry-After) and pauses hidden tabs.
 */
import { isApiError, type ApiError } from './errors';
import type { GameSession, GameSessionStatus } from './games';

// ── Monotonic merge ────────────────────────────────────────────────────────
const RANK: Record<GameSessionStatus, number> = { waiting: 0, active: 1, finished: 2, cancelled: 2 };

/**
 * The newer of two views of the same session. Status never goes backwards
 * (waiting → active → finished/cancelled) and, within a status, a lower `seq`
 * never replaces a higher one, so a slow poll can't undo a move the player has
 * already seen. Equal positions take the incoming view (fresher clocks).
 */
export function pickNewerSession<T extends GameSession>(current: T | undefined, incoming: T): T {
  if (!current || current.sessionId !== incoming.sessionId) return incoming;
  const rc = RANK[current.status];
  const ri = RANK[incoming.status];
  if (ri !== rc) return ri > rc ? incoming : current;
  const sc = current.play?.seq ?? -1;
  const si = incoming.play?.seq ?? -1;
  return si >= sc ? incoming : current;
}

/** True when `incoming` is older than `current` (a stale response to drop). */
export const isStaleSession = (current: GameSession | undefined, incoming: GameSession) => pickNewerSession(current, incoming) !== incoming;

// ── Polling ────────────────────────────────────────────────────────────────
/** Waiting and active multiplayer sessions refresh every 2.5 s (brief: 2–3 s). */
export const GAME_POLL_MS = 2_500;
/**
 * An active game in which another player is to move refreshes faster, so their
 * move shows about a second after it is made. 50 requests a minute per tab on
 * GET /games/sessions/{id}: two tabs on the same game stay under the 120/min limit.
 */
export const GAME_POLL_OPPONENT_MS = 1_200;
/** While the live channel is connected, HTTP polling only backs it up. */
export const GAME_POLL_WITH_REALTIME_MS = 15_000;
export const GAME_POLL_MAX_BACKOFF_MS = 30_000;

/** Whether a session needs polling at all: other players can change it, and it can still change. */
export function sessionNeedsPolling(session: GameSession | undefined): boolean {
  if (!session) return true; // first load is a fetch, not a poll; keep the query enabled
  return session.kind === 'multiplayer' && (session.status === 'waiting' || session.status === 'active');
}

export interface PollBackoff {
  /** Call after a successful poll. */
  success(): void;
  /** Call after a failed poll. Returns false when polling must stop (signed out, gone). */
  failure(error: unknown): boolean;
  /** Delay before the next poll given the base interval. */
  delay(baseMs: number): number;
  readonly failures: number;
  readonly stopped: boolean;
}

/**
 * Consecutive-failure backoff for one poller: base × 2^failures (capped at 30 s),
 * never sooner than the server's Retry-After. Stops for good on 401/403/404 and on
 * contract errors, which polling can't fix.
 */
export function createPollBackoff(): PollBackoff {
  let failures = 0;
  let retryAfterMs = 0;
  let stopped = false;
  return {
    success() {
      failures = 0;
      retryAfterMs = 0;
    },
    failure(error) {
      if (isApiError(error)) {
        if (error.category === 'aborted') return !stopped; // cancelled by us: not a failure
        if (['unauthenticated', 'forbidden', 'not-found', 'unexpected-response', 'invalid-request'].includes(error.category)) {
          stopped = true;
          return false;
        }
        retryAfterMs = error.retryAfterMs ?? 0;
      }
      failures += 1;
      return !stopped;
    },
    delay(baseMs) {
      if (failures === 0) return baseMs;
      return Math.min(GAME_POLL_MAX_BACKOFF_MS, Math.max(retryAfterMs, baseMs * 2 ** failures));
    },
    get failures() {
      return failures;
    },
    get stopped() {
      return stopped;
    },
  };
}

/** Next poll delay for a session query, or false to stop polling. */
export function gamePollInterval(session: GameSession | undefined, backoff: PollBackoff, realtimeConnected = false): number | false {
  if (backoff.stopped) return false;
  // No data yet: only a failed first load is retried here (with backoff); the load itself is a fetch.
  if (!session) return backoff.failures > 0 ? backoff.delay(GAME_POLL_MS) : false;
  if (!sessionNeedsPolling(session)) return false;
  if (realtimeConnected) return backoff.delay(GAME_POLL_WITH_REALTIME_MS);
  const waitingOnOthers = session.status === 'active' && session.play !== null && session.play !== undefined && !session.play.myTurn;
  return backoff.delay(waitingOnOthers ? GAME_POLL_OPPONENT_MS : GAME_POLL_MS);
}

// ── Actions ────────────────────────────────────────────────────────────────
export type GameActionOutcome<T> =
  /** The server applied it; `value` is its answer. */
  | { status: 'applied'; value: T }
  /** Another action of this runner is still in flight; nothing was sent. */
  | { status: 'busy' }
  /** The game moved on (409 CONFLICT, e.g. expectedSeq). State was refreshed; the player must look again. */
  | { status: 'conflict'; error: ApiError }
  /** No answer (timeout, connection lost, gateway timeout, unreadable success). It may have been applied. State was refreshed; it is NOT resent. */
  | { status: 'uncertain'; error: ApiError }
  /** Refused (illegal move, not your turn, game over, rate limited, …). State was refreshed when the refusal may reflect a change. */
  | { status: 'rejected'; error: ApiError }
  /** Cancelled, or the signed-in account changed while it was in flight. */
  | { status: 'aborted' };

/** A write the server may have applied even though it failed on our side. */
export function isUncertainGameWrite(e: ApiError): boolean {
  if (e.outcomeUnknown) return true;
  if (e.idempotent) return false;
  // 502/504 (proxy or gateway) and an unreadable 2xx: the backend may have committed.
  return (e.category === 'unavailable' && e.status !== 503) || e.category === 'unexpected-response' || (e.category === 'server' && e.status !== 500);
}

export interface GameActionRunnerOptions {
  /** Cancel in-flight polls so an older answer can't land after this action's result. */
  beforeSend?: () => Promise<void> | void;
  /** Refetch the authoritative state (never resends the action). Errors are swallowed. */
  reconcile: () => Promise<unknown>;
}

export interface GameActionRunner {
  readonly busy: boolean;
  run<T>(send: () => Promise<T>): Promise<GameActionOutcome<T>>;
}

/**
 * Single-flight runner: a second action while one is in flight returns `busy`
 * immediately (double clicks, key repeat), checked synchronously before any await.
 * Nothing is retried; every doubtful outcome ends in a refresh instead.
 */
export function createGameActionRunner(options: GameActionRunnerOptions): GameActionRunner {
  let inFlight = false;
  const reconcile = async () => {
    try {
      await options.reconcile();
    } catch {
      /* the next poll or a manual refresh will try again */
    }
  };
  return {
    get busy() {
      return inFlight;
    },
    async run<T>(send: () => Promise<T>): Promise<GameActionOutcome<T>> {
      if (inFlight) return { status: 'busy' };
      inFlight = true;
      try {
        await options.beforeSend?.();
        return { status: 'applied', value: await send() };
      } catch (e) {
        if (!isApiError(e)) {
          await reconcile();
          throw e;
        }
        if (e.category === 'aborted') return { status: 'aborted' };
        if (isUncertainGameWrite(e)) {
          await reconcile();
          return { status: 'uncertain', error: e };
        }
        if (e.category === 'conflict') {
          await reconcile();
          return { status: 'conflict', error: e };
        }
        // NOT_ALLOWED_IN_STATE (turn passed, game over, time ran out) and illegal moves: show the current position.
        if (e.category === 'invalid-state' || e.category === 'validation' || e.category === 'not-found') await reconcile();
        return { status: 'rejected', error: e };
      } finally {
        inFlight = false;
      }
    },
  };
}
