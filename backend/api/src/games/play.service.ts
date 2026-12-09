import { HttpStatus, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { GameSession, Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-exception.filter';
import { PrismaService } from '../prisma/prisma.service';
import { ENGINES, DEFAULT_TIME_CONTROL } from './engines';
import { EngineResult, GameEngine, IllegalMoveError, othersWin, Seat } from './engines/engine';
import type { GameId } from './games.service';

/** Player outcome as the result endpoint reports it. */
export type PlayerOutcome = 'win' | 'loss' | 'draw' | 'abandoned';

/** What GameSession.state holds once a game has an engine. */
export interface PlayState {
  engine: unknown;
  /** seat → playerId (in practice mode one player holds every seat). */
  seats: Record<Seat, string>;
  clock: { initialMs: number; incrementMs: number; remaining: Record<Seat, number>; turnStartedAt: string } | null;
  /** Player who offered a draw that hasn't been answered yet. */
  drawOfferBy: string | null;
  /** Number of the last saved action (GameMove.seq). */
  seq: number;
  /** Seats taken out of a game that carries on (3+ player games): seat → how that player's game ended. */
  out?: Record<Seat, 'loss' | 'abandoned'>;
}

export type GameAction =
  | { type: 'move'; move: unknown }
  | { type: 'resign' }
  | { type: 'offer-draw' }
  | { type: 'accept-draw' }
  | { type: 'decline-draw' };

export interface ActionEvent {
  sessionId: string;
  seq: number;
  kind: string;
  playerId: string;
  data: Record<string, unknown> | null;
}

type Tx = Prisma.TransactionClient;
type SessionRow = GameSession & { players: { userId: string }[] };
const SWEEP_MS = 5_000;

/** Cryptographically random float in [0, 1) for dice and seat order. */
export const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;

/**
 * Server-side referee for every game: turns, legal moves (via the game's
 * engine), clocks, resigning, draws, saving each action in order, and results.
 * Clients only ever ask to make a move; the server decides.
 */
@Injectable()
export class PlayService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Games');
  private readonly listeners = new Set<(e: ActionEvent) => void>();
  private sweeper?: NodeJS.Timeout;
  private sweeping: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  onModuleInit() {
    // Ends games whose current player ran out of time, even if nobody is connected.
    this.sweeper = setInterval(() => {
      if (this.sweeping) return; // the previous check is still running
      this.sweeping = this.sweep()
        .catch((e) => this.logger.error(`Clock sweep failed: ${(e as Error).message}`))
        .finally(() => (this.sweeping = null));
    }, SWEEP_MS);
    this.sweeper.unref();
  }

  async onApplicationShutdown() {
    if (this.sweeper) clearInterval(this.sweeper);
    await this.sweeping;
  }

  onAction(listener: (e: ActionEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: ActionEvent) {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch (err) {
        this.logger.error(`Listener failed: ${(err as Error).message}`);
      }
    }
  }

  engineFor(gameId: string): GameEngine<unknown, unknown> | undefined {
    return ENGINES[gameId as GameId];
  }

  // ── Starting ─────────────────────────────────────────────────────────────
  /** Initial state when a session becomes active, or null for games without an engine yet. */
  initState(gameId: string, playerIds: string[], practice: boolean, timeControl?: { initialSeconds: number; incrementSeconds: number }): PlayState | null {
    const engine = this.engineFor(gameId);
    if (!engine) return null;
    // Random seating (e.g. who plays white), using a secure shuffle.
    const order = [...playerIds];
    for (let i = order.length - 1; i > 0; i--) {
      const j = randomInt(0, i + 1);
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const seatList = practice || !engine.seatsFor ? engine.seats : engine.seatsFor(order.length);
    const seats = Object.fromEntries(seatList.map((seat, i) => [seat, practice ? order[0]! : order[i % order.length]!]));
    const tc = timeControl ?? DEFAULT_TIME_CONTROL[gameId as GameId];
    return {
      engine: engine.start(secureRandom, seatList),
      seats,
      clock: practice || !tc ? null : {
        initialMs: tc.initialSeconds * 1000,
        incrementMs: tc.incrementSeconds * 1000,
        remaining: Object.fromEntries(seatList.map((s) => [s, tc.initialSeconds * 1000])),
        turnStartedAt: new Date().toISOString(),
      },
      drawOfferBy: null,
      seq: 0,
    };
  }

  // ── What players see ─────────────────────────────────────────────────────
  view(session: Pick<GameSession, 'gameId' | 'state' | 'status' | 'result'>, viewerId?: string) {
    const engine = this.engineFor(session.gameId);
    const st = session.state as PlayState | null;
    if (!engine || !st || !('engine' in st)) return session.state ?? undefined;
    const now = Date.now();
    const toMove = session.status === 'active' ? engine.toMove(st.engine) : [];
    const clocks = st.clock
      ? Object.fromEntries(
          Object.entries(st.clock.remaining).map(([seat, ms]) => [
            seat,
            Math.max(0, toMove.includes(seat) ? ms - (now - Date.parse(st.clock!.turnStartedAt)) : ms),
          ]),
        )
      : null;
    return {
      ...engine.view(st.engine),
      seats: st.seats,
      toMove,
      // Seat order comes from the engine: Postgres JSONB doesn't keep object key order.
      ...(viewerId ? { yourSeats: engine.seats.filter((s) => st.seats[s] === viewerId) } : {}),
      ...(st.out && Object.keys(st.out).length ? { out: st.out } : {}),
      clocksMs: clocks,
      ...(st.clock ? { incrementMs: st.clock.incrementMs } : {}),
      drawOfferBy: st.drawOfferBy,
      seq: st.seq,
      ...(session.status === 'finished' && session.result ? { result: session.result } : {}),
    };
  }

  // ── Acting ───────────────────────────────────────────────────────────────
  /** Applies one action by a player. Returns the saved action, after which listeners are told. */
  async act(userId: string, sessionId: string, action: GameAction, expectedSeq?: number): Promise<ActionEvent> {
    const event = await this.prisma.$transaction(async (tx) => {
      const { session, st, engine } = await this.lockActive(tx, sessionId, userId);
      if (expectedSeq !== undefined && expectedSeq !== st.seq) {
        throw new ApiError(HttpStatus.CONFLICT, 'CONFLICT', `Out of date: the game is at action ${st.seq}. Reload and try again.`);
      }
      const mySeats = this.inPlay(engine, st).filter((s) => st.seats[s] === userId);
      if (!mySeats.length && session.mode !== 'practice') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', "You're out of this game");

      // A move after the mover's own time ran out ends the game on time instead.
      const expired = this.expiredSeat(engine, st);
      if (expired) {
        const { ev, finished } = await this.leave(tx, session, st, engine, expired, 'timeout');
        if (finished || st.seats[expired] === userId) {
          return { ev, error: new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', finished ? 'Time ran out: the game is over' : 'Your time ran out: you are out of this game') };
        }
        return { ev, error: new ApiError(HttpStatus.CONFLICT, 'CONFLICT', 'A player ran out of time and is out. Reload and try again.') };
      }

      switch (action.type) {
        case 'move': {
          const seat = engine.toMove(st.engine).find((s) => mySeats.includes(s));
          if (!seat) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', "It isn't your turn");
          const parsed = engine.moveSchema.safeParse(action.move);
          if (!parsed.success) {
            throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Invalid move', { move: parsed.error.issues[0]?.message ?? 'Invalid' });
          }
          let applied;
          try {
            applied = engine.apply(st.engine, seat, parsed.data, secureRandom);
          } catch (err) {
            if (err instanceof IllegalMoveError) throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', err.message, { move: 'Illegal move' });
            throw err;
          }
          const next: PlayState = { ...st, engine: applied.state, drawOfferBy: null };
          if (next.clock) {
            const now = Date.now();
            const used = now - Date.parse(next.clock.turnStartedAt);
            next.clock = {
              ...next.clock,
              remaining: { ...next.clock.remaining, [seat]: next.clock.remaining[seat]! - used + next.clock.incrementMs },
              turnStartedAt: new Date(now).toISOString(),
            };
          }
          const result = engine.result(next.engine);
          if (result) return { ev: await this.finish(tx, session, next, result, { kind: 'move', playerId: userId, data: { seat, ...applied.record } }) };
          return { ev: await this.save(tx, session, next, { kind: 'move', playerId: userId, data: { seat, ...applied.record } }) };
        }
        case 'resign': {
          if (session.mode === 'practice') return { ev: await this.finish(tx, session, st, { outcomes: {}, reason: 'resigned' }, { kind: 'resign', playerId: userId, data: null }) };
          return { ev: (await this.leave(tx, session, st, engine, mySeats[0]!, 'resign')).ev };
        }
        case 'offer-draw': {
          if (!engine.drawsAllowed || session.mode === 'practice') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', "Draws can't be offered in this game");
          if (st.drawOfferBy === userId) throw new ApiError(HttpStatus.CONFLICT, 'CONFLICT', 'You already offered a draw');
          if (st.drawOfferBy) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'Your opponent has offered a draw: accept or decline it');
          return { ev: await this.save(tx, session, { ...st, drawOfferBy: userId }, { kind: 'offer-draw', playerId: userId, data: null }) };
        }
        case 'accept-draw':
        case 'decline-draw': {
          if (!st.drawOfferBy || st.drawOfferBy === userId) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'There is no draw offer to answer');
          if (action.type === 'decline-draw') return { ev: await this.save(tx, session, { ...st, drawOfferBy: null }, { kind: 'decline-draw', playerId: userId, data: null }) };
          const draw: EngineResult = { outcomes: Object.fromEntries(this.inPlay(engine, st).map((s) => [s, 'draw'])), reason: 'agreement' };
          return { ev: await this.finish(tx, session, st, draw, { kind: 'accept-draw', playerId: userId, data: null }) };
        }
      }
    });
    this.emit(event.ev);
    if ('error' in event && event.error) throw event.error;
    return event.ev;
  }

  /** A player who left an active game for too long loses (others win). */
  async abandon(sessionId: string, playerId: string) {
    let ev: ActionEvent | null = null;
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockActive(tx, sessionId, playerId).catch(() => null);
      if (!locked) return;
      const { session, st, engine } = locked;
      const seat = this.inPlay(engine, st).find((s) => st.seats[s] === playerId);
      if (!seat || session.mode === 'practice') return;
      ev = (await this.leave(tx, session, st, engine, seat, 'abandon')).ev;
    });
    if (ev) this.emit(ev);
  }

  /** Ends every active game whose current player is out of time. */
  async sweep() {
    const active = await this.prisma.gameSession.findMany({
      where: { status: 'active', gameId: { in: Object.keys(ENGINES) }, mode: { not: 'practice' } },
      select: { id: true, gameId: true, state: true },
    });
    for (const s of active) {
      const engine = this.engineFor(s.gameId);
      const st = s.state as PlayState | null;
      if (!engine || !st?.clock || !this.expiredSeat(engine, st)) continue;
      let ev: ActionEvent | null = null;
      await this.prisma.$transaction(async (tx) => {
        const locked = await this.lockActive(tx, s.id).catch(() => null);
        if (!locked) return;
        const seat = this.expiredSeat(locked.engine, locked.st);
        if (!seat) return;
        ev = (await this.leave(tx, locked.session, locked.st, locked.engine, seat, 'timeout')).ev;
      });
      if (ev) this.emit(ev);
    }
  }

  async moves(sessionId: string) {
    const rows = await this.prisma.gameMove.findMany({ where: { sessionId }, orderBy: { seq: 'asc' } });
    return rows.map((m) => ({ seq: m.seq, kind: m.kind, playerId: m.playerId, data: m.data, at: m.at.toISOString() }));
  }

  // ── Internals ────────────────────────────────────────────────────────────
  /** Seats still playing (seat order from the engine). */
  private inPlay(engine: GameEngine<unknown, unknown>, st: PlayState): Seat[] {
    return engine.seats.filter((s) => s in st.seats && !st.out?.[s]);
  }

  /**
   * A player resigns, runs out of time or leaves. In 3+ player games whose engine
   * supports it, their seats are taken out and the rest play on; otherwise the
   * game ends now (a loss for them, the engine's timeout rule for timeouts).
   */
  private async leave(tx: Tx, session: SessionRow, st: PlayState, engine: GameEngine<unknown, unknown>, seat: Seat, kind: 'resign' | 'timeout' | 'abandon') {
    const playerId = st.seats[seat]!;
    const reason = kind === 'resign' ? 'resignation' : kind === 'timeout' ? 'timeout' : 'abandoned';
    const theirSeats = this.inPlay(engine, st).filter((s) => st.seats[s] === playerId);
    const othersLeft = new Set(this.inPlay(engine, st).filter((s) => st.seats[s] !== playerId).map((s) => st.seats[s]));
    const action = { kind, playerId, data: { seat } };
    const how = kind === 'abandon' ? ('abandoned' as const) : ('loss' as const);

    if (engine.eliminate && othersLeft.size >= 2) {
      let next = st.engine;
      for (const s of theirSeats) next = engine.eliminate(next, s);
      const nextSt: PlayState = {
        ...st,
        engine: next,
        drawOfferBy: null,
        out: { ...st.out, ...Object.fromEntries(theirSeats.map((s) => [s, how])) },
        ...(st.clock ? { clock: { ...st.clock, turnStartedAt: new Date().toISOString() } } : {}),
      };
      const result = engine.result(next);
      if (result) return { ev: await this.finish(tx, session, nextSt, result, action), finished: true };
      return { ev: await this.save(tx, session, nextSt, action), finished: false };
    }
    const result = kind === 'timeout' ? engine.timeoutResult(st.engine, seat) : othersWin(this.inPlay(engine, st), seat, reason);
    return { ev: await this.finish(tx, session, st, result, action, kind === 'abandon' ? playerId : undefined), finished: true };
  }

  private expiredSeat(engine: GameEngine<unknown, unknown>, st: PlayState): Seat | null {
    if (!st.clock) return null;
    const elapsed = Date.now() - Date.parse(st.clock.turnStartedAt);
    return engine.toMove(st.engine).find((seat) => st.clock!.remaining[seat]! - elapsed <= 0) ?? null;
  }

  private async lockActive(tx: Tx, sessionId: string, userId?: string) {
    await tx.$queryRaw`SELECT id FROM "GameSession" WHERE id = ${sessionId} FOR UPDATE`;
    const session = (await tx.gameSession.findUnique({ where: { id: sessionId }, include: { players: true } })) as SessionRow | null;
    if (!session || (userId && !session.players.some((p) => p.userId === userId))) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
    const engine = this.engineFor(session.gameId);
    const st = session.state as PlayState | null;
    if (!engine || !st) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', "This game can't be played yet");
    if (session.status !== 'active') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', session.status === 'finished' ? 'This game is over' : 'This game has not started');
    return { session, st, engine };
  }

  private async save(tx: Tx, session: SessionRow, st: PlayState, action: { kind: string; playerId: string; data: Record<string, unknown> | null }): Promise<ActionEvent> {
    const seq = st.seq + 1;
    await tx.gameMove.create({ data: { sessionId: session.id, seq, kind: action.kind, playerId: action.playerId, data: (action.data ?? Prisma.DbNull) as Prisma.InputJsonValue } });
    await tx.gameSession.update({ where: { id: session.id }, data: { state: { ...st, seq } as unknown as Prisma.InputJsonValue } });
    return { sessionId: session.id, seq, ...action };
  }

  /** Saves the final action and the result. Seat outcomes become per-player outcomes. */
  private async finish(
    tx: Tx,
    session: SessionRow,
    st: PlayState,
    result: EngineResult,
    action: { kind: string; playerId: string; data: Record<string, unknown> | null },
    abandonedBy?: string,
  ): Promise<ActionEvent> {
    const ev = await this.save(tx, session, { ...st, drawOfferBy: null }, action);
    const outcomes: Record<string, PlayerOutcome> = {};
    for (const { userId } of session.players) {
      if (abandonedBy === userId) {
        outcomes[userId] = 'abandoned';
        continue;
      }
      const seatsHeld = Object.entries(st.seats).filter(([, p]) => p === userId).map(([s]) => s);
      if (seatsHeld.length && seatsHeld.every((s) => st.out?.[s])) {
        outcomes[userId] = st.out![seatsHeld[0]!]!;
        continue;
      }
      // A player holding several seats with different outcomes (practice) counts as a draw.
      const mine = [...new Set(seatsHeld.filter((s) => !st.out?.[s]).map((s) => result.outcomes[s]).filter(Boolean))];
      outcomes[userId] = mine.length === 1 ? mine[0]! : 'draw';
    }
    await tx.gameSession.update({
      where: { id: session.id },
      data: { status: 'finished', finishedAt: new Date(), result: { outcomes, reason: result.reason } as Prisma.InputJsonValue },
    });
    await this.audit.record({ action: 'game.finished', targetType: 'game_session', targetId: session.id, actorId: action.playerId, details: { gameId: session.gameId, reason: result.reason } }, tx);
    return ev;
  }
}
