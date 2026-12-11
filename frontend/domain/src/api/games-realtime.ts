/**
 * Games live channel (backend/api/src/games/games.gateway.ts), receive-only.
 *
 * - Connects DIRECTLY to the configured backend origin (the same-origin proxy is
 *   a serverless HTTP handler and cannot carry WebSockets), at
 *   `{origin}/api/v1/realtime/games?sessionId=…&ticket=…`.
 * - The session cookie belongs to the frontend origin, so each attempt first gets
 *   a fresh single-use ticket (POST /realtime/tickets, channel "games", 60 s) through
 *   the proxy. Tickets are never stored, logged or reused.
 * - The backend checks the Origin header against its CORS_ORIGINS, so the frontend
 *   origin must be listed there.
 * - Moves are NEVER sent here: HTTP is the only mutation transport, so an action
 *   can't be applied twice through two channels. Only `{ type: "sync" }` is sent.
 * - Incoming `state`/`update` sessions are validated and handed to the caller,
 *   which merges them by `seq` (games-sync.ts). Sockets from older attempts are
 *   ignored. Reconnects are bounded with backoff.
 *
 * Abandonment: when a player's LAST socket to an active, non-practice game closes,
 * the backend starts a 60 s timer and then records the game as abandoned (a loss),
 * even if the player keeps playing over HTTP. Closing this channel on exit therefore
 * starts that timer; HTTP polling does not stop it. Players who never open the
 * channel are not subject to it.
 */
import { z } from 'zod';
import { ApiError, isApiError } from './errors';
import { adaptGameSession, isValidGameId, type GameSession, type RealtimeTicket } from './games';

export const GAMES_REALTIME_PATH = '/api/v1/realtime/games';
/** Backend: abandonGraceMs. */
export const GAMES_ABANDON_GRACE_MS = 60_000;
export const REALTIME_MAX_ATTEMPTS = 5;
const MAX_MESSAGE_CHARS = 256 * 1024;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export type RealtimeOrigin = { ok: true; origin: string } | { ok: false; reason: string };

/**
 * Validates NEXT_PUBLIC_GAMES_REALTIME_ORIGIN-style configuration: an origin only
 * (no path, query, fragment or credentials), `wss:` — `ws:` only for a local
 * backend outside production. Unset → null (live channel off; HTTP only).
 */
export function parseRealtimeOrigin(raw: string | undefined | null, opts: { production: boolean }): RealtimeOrigin | null {
  const value = raw?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: 'not a URL' };
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && local && !opts.production)) return { ok: false, reason: 'use wss:// (ws:// only for a local backend in development)' };
  if (url.username || url.password) return { ok: false, reason: 'no credentials allowed' };
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return { ok: false, reason: 'origin only: no path, query or fragment' };
  return { ok: true, origin: `${url.protocol}//${url.host}` };
}

/** Minimal WebSocket surface (browser WebSocket satisfies it); injectable for tests. */
export interface RealtimeSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type RealtimeSocketFactory = (url: string) => RealtimeSocket;
const OPEN = 1;

export type GameRealtimeStatus =
  | 'connecting'
  | 'open' // first `state` received
  | 'reconnecting'
  | 'closed' // closed by us
  | 'unavailable' // the ticket endpoint isn't deployed (404)
  | 'signed-out' // 401 from the ticket endpoint
  | 'failed'; // gave up after the bounded attempts; HTTP polling carries on

const zServerMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('state'), session: z.unknown() }),
  z.object({ type: z.literal('update'), session: z.unknown(), action: z.unknown().optional() }),
  z.object({ type: z.literal('connection'), playerId: z.string().regex(/^[\w-]{1,64}$/), connected: z.boolean() }),
  z.object({ type: z.literal('error'), code: z.string().max(64), message: z.string().max(500) }),
]);

export interface GameRealtimeOptions {
  sessionId: string;
  /** Result of parseRealtimeOrigin (ok). */
  origin: string;
  /** Fresh ticket for one attempt (GamesService.createRealtimeTicket). */
  getTicket: (signal: AbortSignal) => Promise<RealtimeTicket>;
  createSocket?: RealtimeSocketFactory;
  onSession: (session: GameSession, source: 'state' | 'update') => void;
  onConnection?: (event: { playerId: string; connected: boolean }) => void;
  onServerError?: (event: { code: string; message: string }) => void;
  onStatus?: (status: GameRealtimeStatus) => void;
  maxAttempts?: number;
  /** Delay before retry n (1-based). Default 1 s, 2 s, 4 s, 8 s … capped at 15 s. */
  backoffMs?: (attempt: number) => number;
}

export interface GameRealtimeConnection {
  readonly status: GameRealtimeStatus;
  /** Asks for a fresh `state` (only message ever sent). False when not open. */
  requestSync(): boolean;
  /** Closes for good: aborts a pending ticket, cancels retries, closes the socket (1000). */
  close(): void;
}

const defaultBackoff = (attempt: number) => Math.min(15_000, 1000 * 2 ** (attempt - 1));

export function connectGameRealtime(options: GameRealtimeOptions): GameRealtimeConnection {
  const { sessionId, origin } = options;
  if (!isValidGameId(sessionId)) throw new ApiError({ category: 'invalid-request', operation: 'WS /realtime/games', message: 'Invalid game session' });
  const createSocket: RealtimeSocketFactory = options.createSocket ?? ((url) => new WebSocket(url) as unknown as RealtimeSocket);
  const maxAttempts = options.maxAttempts ?? REALTIME_MAX_ATTEMPTS;
  const backoff = options.backoffMs ?? defaultBackoff;

  let status: GameRealtimeStatus = 'connecting';
  let generation = 0;
  let failures = 0;
  let attempts = 0;
  let closed = false;
  let socket: RealtimeSocket | null = null;
  let ticketAbort: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const setStatus = (next: GameRealtimeStatus) => {
    if (status === next) return;
    status = next;
    options.onStatus?.(next);
  };
  const stop = (final: GameRealtimeStatus) => {
    closed = true;
    generation += 1;
    ticketAbort?.abort();
    ticketAbort = null;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    const s = socket;
    socket = null;
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      try {
        s.close(1000, 'closed');
      } catch {
        /* already closing */
      }
    }
    setStatus(final);
  };
  const retry = (minDelayMs = 0) => {
    if (closed) return;
    failures += 1;
    if (failures >= maxAttempts) return stop('failed');
    setStatus('reconnecting');
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void attempt();
    }, Math.max(minDelayMs, backoff(failures)));
  };

  const handle = (raw: unknown) => {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_CHARS) return;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const msg = zServerMessage.safeParse(json);
    if (!msg.success) return;
    const m = msg.data;
    if (m.type === 'state' || m.type === 'update') {
      let session: GameSession;
      try {
        session = adaptGameSession(m.session, `WS ${m.type}`);
      } catch {
        return; // invalid payload: ignore, HTTP reconciliation still runs
      }
      if (session.sessionId !== sessionId) return;
      if (m.type === 'state') {
        failures = 0;
        setStatus('open');
      }
      options.onSession(session, m.type);
    } else if (m.type === 'connection') options.onConnection?.({ playerId: m.playerId, connected: m.connected });
    else options.onServerError?.({ code: m.code, message: m.message });
  };

  async function attempt() {
    if (closed) return;
    // Lifetime cap too: a channel that keeps opening and dropping must not reconnect forever.
    if (++attempts > maxAttempts * 4) return stop('failed');
    const mine = ++generation;
    setStatus(failures === 0 ? 'connecting' : 'reconnecting');
    ticketAbort = new AbortController();
    let url: string;
    try {
      const { ticket } = await options.getTicket(ticketAbort.signal);
      if (closed || mine !== generation) return;
      url = `${origin}${GAMES_REALTIME_PATH}?sessionId=${encodeURIComponent(sessionId)}&ticket=${encodeURIComponent(ticket)}`;
    } catch (e) {
      if (closed || mine !== generation) return;
      if (isApiError(e)) {
        if (e.category === 'unauthenticated') return stop('signed-out');
        if (e.category === 'not-found') return stop('unavailable');
        if (e.category === 'aborted') return;
        if (e.category === 'rate-limited') return retry(e.retryAfterMs ?? 0);
      }
      return retry();
    } finally {
      if (mine === generation) ticketAbort = null;
    }
    let ws: RealtimeSocket;
    try {
      ws = createSocket(url);
    } catch {
      return retry();
    }
    socket = ws;
    ws.onmessage = (ev) => {
      if (mine === generation && !closed) handle(ev.data);
    };
    ws.onclose = () => {
      if (mine !== generation || closed) return;
      socket = null;
      retry();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
    ws.onopen = () => {
      if (mine !== generation || closed) ws.close(1000, 'obsolete');
    };
  }

  void attempt();

  return {
    get status() {
      return status;
    },
    requestSync() {
      if (!socket || socket.readyState !== OPEN) return false;
      socket.send(JSON.stringify({ type: 'sync' }));
      return true;
    },
    close() {
      if (!closed) stop('closed');
    },
  };
}
