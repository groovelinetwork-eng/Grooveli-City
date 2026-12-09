import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { SESSION_COOKIE, SessionService } from '../auth/session.service';
import { parseCookies } from '../city/presence.service';
import { ApiError } from '../common/api-exception.filter';
import { env } from '../config/env';
import { API_PREFIX } from '../openapi/document';
import { GamesService } from './games.service';
import { ActionEvent, PlayService } from './play.service';

export const GAMES_WS_PATH = `/${API_PREFIX}/realtime/games`;
/** Messages per second a connection may send; extra ones are dropped. */
const MAX_MESSAGES_PER_SECOND = 10;

const ClientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('move'), move: z.unknown(), expectedSeq: z.number().int().min(0).optional() }).strict(),
  z.object({ type: z.literal('resign') }).strict(),
  z.object({ type: z.literal('offer-draw') }).strict(),
  z.object({ type: z.literal('accept-draw') }).strict(),
  z.object({ type: z.literal('decline-draw') }).strict(),
  z.object({ type: z.literal('sync') }).strict(),
]);

/**
 * Live channel for one game: wss://<host>/api/v1/realtime/games?sessionId=<id>
 *
 * Sign-in uses the session cookie; the Origin must be an allowed web origin; only
 * the session's players may connect.
 *
 * Client → server: { type: "move", move, expectedSeq? } | { type: "resign" } | { type: "offer-draw" }
 *                  | { type: "accept-draw" } | { type: "decline-draw" } | { type: "sync" }
 * Server → client: { type: "state", session } on connect and on "sync"
 *                  { type: "update", action, session } after every accepted action (to every player)
 *                  { type: "connection", playerId, connected } when the other player drops or returns
 *                  { type: "error", code, message } when an action is refused (only to the sender)
 *
 * A player who disconnects from an active game and doesn't return within the
 * grace period loses ("abandoned"). State is in memory on this instance.
 */
@Injectable()
export class GamesGateway implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('GamesLive');
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  /** sessionId → userId → that user's open sockets */
  private readonly rooms = new Map<string, Map<string, Set<WebSocket>>>();
  private readonly abandonTimers = new Map<string, NodeJS.Timeout>();
  private server?: Server;
  private unsubscribe?: () => void;
  /** How long a disconnected player has to come back. Tests shorten it. */
  abandonGraceMs = 60_000;
  private readonly onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => void this.upgrade(req, socket, head);

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly sessions: SessionService,
    private readonly games: GamesService,
    private readonly play: PlayService,
  ) {}

  onApplicationBootstrap() {
    this.server = this.adapterHost.httpAdapter.getHttpServer() as Server;
    this.server.on('upgrade', this.onUpgrade);
    this.unsubscribe = this.play.onAction((e) => void this.broadcast(e));
  }

  onApplicationShutdown() {
    this.server?.off('upgrade', this.onUpgrade);
    this.unsubscribe?.();
    for (const t of this.abandonTimers.values()) clearTimeout(t);
    // terminate(), not close(): shutdown mustn't wait for each client to answer the close handshake.
    for (const room of this.rooms.values()) for (const set of room.values()) for (const ws of set) ws.terminate();
    this.wss.close();
  }

  private reject(socket: Duplex, status: number, message: string) {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    try {
      const url = new URL(req.url ?? '', 'http://x');
      if (url.pathname !== GAMES_WS_PATH) return; // another handler owns other paths
      const origin = req.headers.origin;
      const host = req.headers.host;
      const sameOrigin = (() => { try { return !!origin && !!host && new URL(origin).host === host; } catch { return false; } })();
      if (origin && !env().corsOrigins.includes(origin) && !sameOrigin) return this.reject(socket, 403, 'Forbidden');
      // A one-time ticket (from POST /realtime/tickets, for browsers behind the API proxy) or the session cookie.
      const ticket = url.searchParams.get('ticket');
      const user = ticket ? await this.sessions.userForTicket(ticket, 'games') : await this.sessions.userForToken(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
      if (!user) return this.reject(socket, 401, 'Unauthorized');
      const sessionId = url.searchParams.get('sessionId') ?? '';
      if (!/^[\w-]{1,64}$/.test(sessionId) || !(await this.games.isPlayer(sessionId, user.id))) return this.reject(socket, 404, 'Not Found');
      this.wss.handleUpgrade(req, socket, head, (ws) => void this.connect(sessionId, user.id, ws));
    } catch (err) {
      this.logger.error(`Upgrade failed: ${(err as Error).message}`);
      this.reject(socket, 500, 'Internal Server Error');
    }
  }

  /** Messages for sockets that haven't had their first "state" yet; sent right after it, so "state" always comes first. */
  private readonly pending = new WeakMap<WebSocket, object[]>();

  private send(ws: WebSocket, msg: object) {
    const queued = this.pending.get(ws);
    if (queued) return void queued.push(msg);
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  private toOthers(sessionId: string, userId: string, msg: object) {
    for (const [uid, set] of this.rooms.get(sessionId) ?? []) if (uid !== userId) for (const ws of set) this.send(ws, msg);
  }

  private async connect(sessionId: string, userId: string, ws: WebSocket) {
    const room = this.rooms.get(sessionId) ?? new Map<string, Set<WebSocket>>();
    this.rooms.set(sessionId, room);
    const mine = room.get(userId) ?? new Set<WebSocket>();
    const wasAway = mine.size === 0;
    this.pending.set(ws, []);
    mine.add(ws);
    room.set(userId, mine);

    const timerKey = `${sessionId}:${userId}`;
    clearTimeout(this.abandonTimers.get(timerKey));
    this.abandonTimers.delete(timerKey);
    if (wasAway) this.toOthers(sessionId, userId, { type: 'connection', playerId: userId, connected: true });

    let windowStart = Date.now();
    let count = 0;
    // Handle this connection's messages one at a time, in the order sent, so quick moves can't race.
    let queue: Promise<void> = Promise.resolve();
    ws.on('message', (raw) => {
      const now = Date.now();
      if (now - windowStart > 1000) { windowStart = now; count = 0; }
      if (++count > MAX_MESSAGES_PER_SECOND) return;
      const text = raw.toString();
      queue = queue.then(() => this.onMessage(sessionId, userId, ws, text)).catch(() => undefined);
    });
    ws.on('close', () => this.disconnect(sessionId, userId, ws));
    ws.on('error', () => this.disconnect(sessionId, userId, ws));
    try {
      const session = await this.games.viewFor(sessionId, userId);
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'state', session }));
    } finally {
      const queued = this.pending.get(ws) ?? [];
      this.pending.delete(ws);
      for (const msg of queued) this.send(ws, msg);
    }
  }

  private disconnect(sessionId: string, userId: string, ws: WebSocket) {
    const room = this.rooms.get(sessionId);
    const mine = room?.get(userId);
    if (!room || !mine?.delete(ws) || mine.size) return;
    room.delete(userId);
    if (!room.size) this.rooms.delete(sessionId);
    this.toOthers(sessionId, userId, { type: 'connection', playerId: userId, connected: false });
    const key = `${sessionId}:${userId}`;
    this.abandonTimers.set(key, setTimeout(() => {
      this.abandonTimers.delete(key);
      if (this.rooms.get(sessionId)?.get(userId)?.size) return; // came back
      void this.play.abandon(sessionId, userId).catch((e) => this.logger.error(`Abandon failed: ${(e as Error).message}`));
    }, this.abandonGraceMs));
  }

  private async onMessage(sessionId: string, userId: string, ws: WebSocket, raw: string) {
    let msg: z.infer<typeof ClientMessage>;
    try {
      msg = ClientMessage.parse(JSON.parse(raw));
    } catch {
      return this.send(ws, { type: 'error', code: 'VALIDATION_FAILED', message: 'Invalid message' });
    }
    try {
      if (msg.type === 'sync') return this.send(ws, { type: 'state', session: await this.games.viewFor(sessionId, userId) });
      // Accepted actions reach every player through broadcast().
      await this.play.act(userId, sessionId, msg.type === 'move' ? { type: 'move', move: msg.move } : { type: msg.type }, msg.type === 'move' ? msg.expectedSeq : undefined);
    } catch (err) {
      if (err instanceof ApiError) return this.send(ws, { type: 'error', code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) });
      this.logger.error(`Action failed: ${(err as Error).message}`);
      this.send(ws, { type: 'error', code: 'INTERNAL', message: 'Something went wrong' });
    }
  }

  private async broadcast(e: ActionEvent) {
    const room = this.rooms.get(e.sessionId);
    if (!room) return;
    const action = { seq: e.seq, kind: e.kind, playerId: e.playerId, data: e.data };
    for (const [userId, set] of room) {
      const session = await this.games.viewFor(e.sessionId, userId).catch(() => null);
      if (!session) continue;
      for (const ws of set) this.send(ws, { type: 'update', action, session });
    }
  }
}
