/**
 * Live player presence for the 3D city (backend/api/src/city/presence.service.ts).
 *
 * - Connects DIRECTLY to the configured backend origin (the same-origin proxy is
 *   an HTTP handler and cannot carry WebSockets) at
 *   `{origin}/api/v1/realtime/presence?ticket=…`.
 * - Each attempt first gets a fresh single-use ticket (POST /realtime/tickets,
 *   channel "presence", 60 s) through the proxy. Tickets are never stored,
 *   logged or reused. The backend checks the Origin against CORS_ORIGINS.
 * - Client → server: `{ type: "update", district, position: {x, z}, status }`,
 *   at most 2 per second (the server silently drops extras; this client sends
 *   at most one every 550 ms, keeping only the latest).
 * - Server → client: `snapshot` (everyone you may see), `presence` (one player
 *   appeared or moved), `leave`, `error`. Who sees whom is decided by the
 *   server (presenceVisibility and blocks); you are never in your own list.
 * - A second connection for the same account replaces the first (close 4000):
 *   this client then stops instead of fighting the other tab.
 * - Reconnects are bounded with backoff; every payload is validated.
 */
import { z } from 'zod';
import { avatarSchema, DEFAULT_AVATAR } from '../avatar';
import { DISTRICT_IDS } from '../fixtures/city';
import type { DistrictId, PresenceProjection } from '../types';
import type { ApiClient } from './client';
import { isApiError } from './errors';
import { adaptRealtimeTicket, type RealtimeTicket } from './games';
import type { RealtimeSocket, RealtimeSocketFactory } from './games-realtime';

export const PRESENCE_REALTIME_PATH = '/api/v1/realtime/presence';
/** Backend MIN_UPDATE_INTERVAL_MS is 500; a little slack so no update is dropped. */
export const PRESENCE_SEND_INTERVAL_MS = 550;
/** Resend an unchanged position this often, so a player standing still stays listed after server restarts. */
export const PRESENCE_KEEPALIVE_MS = 20_000;
export const PRESENCE_MAX_PLAYERS = 500;
const MAX_MESSAGE_CHARS = 512 * 1024;
const OPEN = 1;
/** Backend close code: the same account connected from another tab or device. */
export const PRESENCE_REPLACED_CODE = 4000;

export type PresenceStatus = 'exploring' | 'at-event' | 'in-building' | 'idle';
export interface PresenceUpdate {
  district: DistrictId;
  position: { x: number; z: number };
  status: PresenceStatus;
}

export type LivePresenceState =
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'closed' // closed by us
  | 'replaced' // the same account opened the city elsewhere
  | 'unavailable' // the ticket endpoint isn't deployed (404)
  | 'signed-out' // 401 from the ticket endpoint
  | 'failed'; // gave up after the bounded attempts

/** POST /realtime/tickets for the presence channel (through the same-origin proxy). */
export async function createPresenceTicket(client: ApiClient, signal?: AbortSignal): Promise<RealtimeTicket> {
  return adaptRealtimeTicket(await client.post('/realtime/tickets', { body: { channel: 'presence' }, timeoutProfile: 'auth', signal }));
}

const zPlayer = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  displayName: z.string().max(200),
  avatar: z.unknown(),
  district: z.string().max(40),
  position: z.object({ x: z.number().finite(), z: z.number().finite() }),
  status: z.string().max(20),
});
const zMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('snapshot'), players: z.array(z.unknown()).max(5_000) }),
  z.object({ type: z.literal('presence'), player: z.unknown() }),
  z.object({ type: z.literal('leave'), id: z.string().max(64) }),
  z.object({ type: z.literal('error'), message: z.string().max(500) }),
]);
const STATUSES: readonly PresenceStatus[] = ['exploring', 'at-event', 'in-building', 'idle'];

/** One server player as a city projection, or null when it isn't a valid one. Unknown avatars fall back to the default figure. */
export function adaptLivePlayer(raw: unknown): PresenceProjection | null {
  const r = zPlayer.safeParse(raw);
  if (!r.success) return null;
  const p = r.data;
  const avatar = avatarSchema.safeParse(p.avatar);
  const district = (DISTRICT_IDS as string[]).includes(p.district) ? (p.district as DistrictId) : 'plaza';
  return {
    id: p.id,
    displayName: p.displayName.trim().slice(0, 80) || 'Grooveli member',
    avatar: avatar.success ? avatar.data : DEFAULT_AVATAR,
    district,
    position: { x: Math.max(-10_000, Math.min(10_000, p.position.x)), z: Math.max(-10_000, Math.min(10_000, p.position.z)) },
    status: (STATUSES as readonly string[]).includes(p.status) ? (p.status as PresenceStatus) : 'exploring',
    source: 'live',
  };
}

export interface LivePresenceOptions {
  /** Result of parseRealtimeOrigin (ok). */
  origin: string;
  getTicket: (signal: AbortSignal) => Promise<RealtimeTicket>;
  createSocket?: RealtimeSocketFactory;
  /** Everyone currently visible (never includes you). Called after every change. */
  onPeople: (people: PresenceProjection[]) => void;
  onState?: (state: LivePresenceState) => void;
  maxAttempts?: number;
  backoffMs?: (attempt: number) => number;
  now?: () => number;
}

export interface LivePresenceConnection {
  readonly state: LivePresenceState;
  /** Where you are now. Sent at most every 550 ms (latest wins); unchanged positions only as a keepalive. */
  update(next: PresenceUpdate): void;
  close(): void;
}

const defaultBackoff = (attempt: number) => Math.min(15_000, 1000 * 2 ** (attempt - 1));
const same = (a: PresenceUpdate | null, b: PresenceUpdate) =>
  !!a && a.district === b.district && a.status === b.status && Math.abs(a.position.x - b.position.x) < 0.05 && Math.abs(a.position.z - b.position.z) < 0.05;

export function connectLivePresence(options: LivePresenceOptions): LivePresenceConnection {
  const { origin } = options;
  const createSocket: RealtimeSocketFactory = options.createSocket ?? ((url) => new WebSocket(url) as unknown as RealtimeSocket);
  const maxAttempts = options.maxAttempts ?? 6;
  const backoff = options.backoffMs ?? defaultBackoff;
  const now = options.now ?? (() => Date.now());

  let state: LivePresenceState = 'connecting';
  let generation = 0;
  let failures = 0;
  let attempts = 0;
  let closed = false;
  let socket: RealtimeSocket | null = null;
  let ticketAbort: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let sendTimer: ReturnType<typeof setTimeout> | null = null;
  let latest: PresenceUpdate | null = null;
  let sent: PresenceUpdate | null = null;
  let sentAt = -Infinity;
  const people = new Map<string, PresenceProjection>();

  const setState = (next: LivePresenceState) => {
    if (state === next) return;
    state = next;
    options.onState?.(next);
  };
  const publish = () => options.onPeople([...people.values()]);
  const clearPeople = () => {
    if (!people.size) return;
    people.clear();
    publish();
  };
  const dropSocket = () => {
    const s = socket;
    socket = null;
    if (!s) return;
    s.onopen = s.onmessage = s.onclose = s.onerror = null;
    try {
      s.close(1000, 'closed');
    } catch {
      /* already closing */
    }
  };
  const stop = (final: LivePresenceState) => {
    closed = true;
    generation += 1;
    ticketAbort?.abort();
    ticketAbort = null;
    if (retryTimer) clearTimeout(retryTimer);
    if (sendTimer) clearTimeout(sendTimer);
    retryTimer = sendTimer = null;
    dropSocket();
    clearPeople();
    setState(final);
  };
  const retry = (minDelayMs = 0) => {
    if (closed) return;
    failures += 1;
    if (failures >= maxAttempts) return stop('failed');
    setState('reconnecting');
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void attempt();
    }, Math.max(minDelayMs, backoff(failures)));
  };

  const flush = () => {
    sendTimer = null;
    if (!latest || !socket || socket.readyState !== OPEN) return;
    const wait = sentAt + PRESENCE_SEND_INTERVAL_MS - now();
    if (wait > 0) {
      sendTimer = setTimeout(flush, wait);
      return;
    }
    if (same(sent, latest) && now() - sentAt < PRESENCE_KEEPALIVE_MS) return;
    socket.send(JSON.stringify({ type: 'update', district: latest.district, position: { x: round(latest.position.x), z: round(latest.position.z) }, status: latest.status }));
    sent = latest;
    sentAt = now();
  };

  const handle = (raw: unknown) => {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_CHARS) return;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const msg = zMessage.safeParse(json);
    if (!msg.success) return;
    const m = msg.data;
    if (m.type === 'snapshot') {
      people.clear();
      for (const raw of m.players) {
        const p = adaptLivePlayer(raw);
        if (p && people.size < PRESENCE_MAX_PLAYERS) people.set(p.id, p);
      }
      failures = 0;
      setState('open');
      publish();
    } else if (m.type === 'presence') {
      const p = adaptLivePlayer(m.player);
      if (!p || (!people.has(p.id) && people.size >= PRESENCE_MAX_PLAYERS)) return;
      people.set(p.id, p);
      publish();
    } else if (m.type === 'leave') {
      if (people.delete(m.id)) publish();
    }
    // `error` ("Invalid message"): nothing to do; the next update is a fresh one.
  };

  async function attempt() {
    if (closed) return;
    if (++attempts > maxAttempts * 4) return stop('failed');
    const mine = ++generation;
    setState(failures === 0 ? 'connecting' : 'reconnecting');
    ticketAbort = new AbortController();
    let url: string;
    try {
      const { ticket } = await options.getTicket(ticketAbort.signal);
      if (closed || mine !== generation) return;
      url = `${origin}${PRESENCE_REALTIME_PATH}?ticket=${encodeURIComponent(ticket)}`;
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
    ws.onopen = () => {
      if (mine !== generation || closed) return void ws.close(1000, 'obsolete');
      sent = null; // a new connection starts with no position on the server
      sentAt = -Infinity;
      flush();
    };
    ws.onmessage = (ev) => {
      if (mine === generation && !closed) handle(ev.data);
    };
    ws.onclose = (ev) => {
      if (mine !== generation || closed) return;
      socket = null;
      clearPeople();
      if ((ev as { code?: number } | null)?.code === PRESENCE_REPLACED_CODE) return stop('replaced');
      retry();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  void attempt();

  return {
    get state() {
      return state;
    },
    update(next) {
      if (closed) return;
      latest = { district: next.district, position: { x: next.position.x, z: next.position.z }, status: next.status };
      if (!sendTimer) flush();
    },
    close() {
      if (!closed) stop('closed');
    },
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
