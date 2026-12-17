/**
 * Grooveli Games (API mode): typed session models, adapters, presentation
 * helpers, the games service and private query definitions.
 *
 * Contract facts this module relies on (backend at 6eafbcd, see
 * frontend/docs/GAMES_FOUNDATION_REPORT.md for exact source references):
 * - Game responses are NOT enveloped (generated BARE_RESPONSE_OPERATIONS);
 *   errors are. `POST /realtime/tickets` IS enveloped. The API client handles both.
 * - The server is the referee. The frontend never decides legality: it shows
 *   the moves the server lists (chess and draughts `legalMoves`, Ludo
 *   `movableTokens`) and sends the player's choice. No engine is duplicated here.
 * - `state` is absent while a matchmaking lobby waits, `{ timeControl }` while an
 *   invite-friend lobby waits, and the referee view once the game has started.
 * - The payload has no `mode`, `maxPlayers` or host field: practice is inferred
 *   (one player holds every seat, no clocks); puzzle practice and solo-challenge
 *   cannot be told apart. Player order is not guaranteed; seats are authoritative.
 * - Moves take `expectedSeq` (409 CONFLICT when the game moved on). Resign and
 *   draw do not. No write is ever retried automatically.
 */
import { z } from 'zod';
import type { ApiClient } from './client';
import { ApiError, contractViolation } from './errors';
import { queryKeys } from './query';
import type { ApiSchemas, CallOptions } from './types';

type Call = Pick<CallOptions, 'signal'>;
const W = { timeoutProfile: 'auth' as const };

// ── Games and their rules (mirrors backend/api/src/games/engines) ──────────
export type GameId = ApiSchemas['GameId'];
export const GAME_IDS = ['chess', 'checkers', 'ludo', 'pool', 'puzzle'] as const satisfies readonly GameId[];
/** Games with a server engine (backend engines/index.ts). Pool has none: it stays "Coming soon". */
export const PLAYABLE_GAME_IDS = ['chess', 'checkers', 'ludo', 'puzzle'] as const satisfies readonly GameId[];
export type PlayableGameId = (typeof PLAYABLE_GAME_IDS)[number];
export const isPlayableGameId = (id: unknown): id is PlayableGameId => typeof id === 'string' && (PLAYABLE_GAME_IDS as readonly string[]).includes(id);
export const isGameId = (id: unknown): id is GameId => typeof id === 'string' && (GAME_IDS as readonly string[]).includes(id);

export const GAME_NAMES: Record<GameId, string> = {
  chess: 'Chess',
  checkers: 'International Draughts',
  ludo: 'Ludo',
  pool: 'Pool',
  puzzle: 'Grooveli Movers',
};

export type GameMode = 'invite-friend' | 'matchmaking' | 'solo-challenge' | 'practice';
export interface TimeControl {
  initialSeconds: number;
  incrementSeconds: number;
}
export interface GameRules {
  seats: readonly string[];
  minPlayers: number;
  maxPlayers: number;
  drawsAllowed: boolean;
  /** Clock used by matchmaking and by invite-friend without a chosen time control; null = no clock. */
  defaultTimeControl: TimeControl | null;
  /** Modes the backend accepts and can actually play (no computer opponents exist: backend HAS_BOT is empty). */
  modes: readonly GameMode[];
}
export const GAME_RULES: Record<PlayableGameId, GameRules> = {
  chess: { seats: ['w', 'b'], minPlayers: 2, maxPlayers: 2, drawsAllowed: true, defaultTimeControl: { initialSeconds: 600, incrementSeconds: 0 }, modes: ['practice', 'matchmaking', 'invite-friend'] },
  checkers: { seats: ['w', 'b'], minPlayers: 2, maxPlayers: 2, drawsAllowed: true, defaultTimeControl: { initialSeconds: 600, incrementSeconds: 0 }, modes: ['practice', 'matchmaking', 'invite-friend'] },
  ludo: { seats: ['red', 'green', 'yellow', 'blue'], minPlayers: 2, maxPlayers: 4, drawsAllowed: false, defaultTimeControl: { initialSeconds: 300, incrementSeconds: 5 }, modes: ['practice', 'matchmaking', 'invite-friend'] },
  // Single-player: "solo-challenge" is the recorded run, "practice" the unrecorded one. Neither has a clock.
  puzzle: { seats: ['p'], minPlayers: 1, maxPlayers: 1, drawsAllowed: false, defaultTimeControl: null, modes: ['solo-challenge', 'practice'] },
};
export const availableModes = (gameId: PlayableGameId): readonly GameMode[] => GAME_RULES[gameId].modes;

/** Invite-friend time controls (backend SessionBody): 60–3600 s, increment 0–60 s, whole seconds. */
export const TIME_CONTROL_LIMITS = { initialSeconds: { min: 60, max: 3600 }, incrementSeconds: { min: 0, max: 60 } } as const;
export function validateTimeControl(tc: TimeControl): Partial<Record<keyof TimeControl, string>> | null {
  const errors: Partial<Record<keyof TimeControl, string>> = {};
  for (const key of ['initialSeconds', 'incrementSeconds'] as const) {
    const { min, max } = TIME_CONTROL_LIMITS[key];
    const v = tc[key];
    if (!Number.isInteger(v) || v < min || v > max) errors[key] = `Use a whole number from ${min} to ${max} seconds`;
  }
  return Object.keys(errors).length ? errors : null;
}

/** Ids accepted by the live channel (gateway: /^[\w-]{1,64}$/); the stricter of the backend's id rules. */
const ID = /^[\w-]{1,64}$/;
export const isValidGameId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
function requireId(value: string, name: string, operation: string): string {
  if (!isValidGameId(value)) throw new ApiError({ category: 'invalid-request', operation, message: `Invalid ${name}` });
  return value;
}

// ── Wire schemas (validated, unknown keys dropped) ─────────────────────────
const zId = z.string().regex(ID);
const zInt = z.number().int();
const zNat = zInt.nonnegative();
const zSeat = z.string().min(1).max(16);
const zOutcome = z.enum(['win', 'loss', 'draw', 'abandoned']);
const zStatus = z.enum(['waiting', 'active', 'finished', 'cancelled']);
const zTimeControl = z.object({ initialSeconds: zInt, incrementSeconds: zInt });

const zReferee = z.object({
  seats: z.record(zSeat, zId),
  toMove: z.array(zSeat),
  yourSeats: z.array(zSeat).optional(),
  out: z.record(zSeat, z.enum(['loss', 'abandoned'])).optional(),
  clocksMs: z.record(zSeat, z.number().nonnegative()).nullable(),
  incrementMs: zNat.optional(),
  drawOfferBy: zId.nullable(),
  seq: zNat,
  result: z.object({ outcomes: z.record(zId, zOutcome), reason: z.string().max(64) }).optional(),
});

const zChessSquare = z.string().regex(/^[a-h][1-8]$/);
const zPromotion = z.enum(['q', 'r', 'b', 'n']);
const zChessView = z.object({
  fen: z.string().min(1).max(100),
  turn: z.enum(['w', 'b']),
  check: z.boolean(),
  san: z.array(z.string().max(16)),
  lastMove: z.object({ from: zChessSquare, to: zChessSquare }).optional(),
  /** Absent on backends deployed before chess legal moves (ANSWERS.pdf: "(new)"). */
  legalMoves: z.array(z.object({ from: zChessSquare, to: zChessSquare, promotion: zPromotion.optional() })).optional(),
});

const zDraughtsSquare = zInt.min(1).max(50);
const zDraughtsPlayed = z.object({ from: zDraughtsSquare, to: zDraughtsSquare, takes: z.array(zDraughtsSquare).max(20) });
const zDraughtsView = z.object({
  fen: z.string().min(1).max(400),
  turn: z.enum(['w', 'b']),
  notation: z.array(z.string().max(16)),
  legalMoves: z.array(zDraughtsPlayed),
  lastMove: zDraughtsPlayed.optional(),
});

export const LUDO_COLOURS = ['red', 'green', 'yellow', 'blue'] as const;
export type LudoColour = (typeof LUDO_COLOURS)[number];
const zColour = z.enum(LUDO_COLOURS);
const zLudoPos = zInt.min(-1).max(56);
const zLudoView = z.object({
  colours: z.array(zColour).min(2).max(4),
  turn: zColour.nullable(),
  dice: zInt.min(1).max(6).nullable(),
  tokens: z.record(zColour, z.array(zLudoPos).length(4)),
  squares: z.record(zColour, z.array(zInt.min(0).max(51).nullable()).length(4)),
  movableTokens: z.array(zInt.min(0).max(3)),
  sixesInARow: zInt.min(0).max(3),
  outColours: z.array(zColour),
  last: z
    .object({
      seat: zColour,
      roll: zInt.min(1).max(6).optional(),
      token: zInt.min(0).max(3).optional(),
      from: zLudoPos.optional(),
      to: zLudoPos.optional(),
      captured: z.array(z.object({ seat: zColour, token: zInt.min(0).max(3) })).optional(),
      passed: z.string().max(32).optional(),
    })
    .nullable(),
  board: z.object({ loop: zInt, homeColumn: zInt, home: zInt, startSquares: z.record(zColour, zInt), safeSquares: z.array(zInt) }),
});

const zPuzzleView = z.object({
  level: zInt.min(1),
  levelCount: zInt.min(1),
  levelName: z.string().max(80),
  board: z.array(z.string().max(64)).max(64),
  mover: z.object({ x: zNat, y: zNat }).nullable(),
  steps: zNat,
  pushes: zNat,
  solved: z.array(z.object({ level: zInt.min(1), steps: zNat, pushes: zNat })),
});

const zPlayer = z.object({ playerId: zId, displayName: z.string().max(200) });
const zSessionBase = z.object({
  sessionId: zId,
  gameId: z.enum(GAME_IDS),
  status: zStatus,
  players: z.array(zPlayer).max(4),
  state: z.unknown().optional(),
});

// ── Domain models ──────────────────────────────────────────────────────────
export type GameSessionStatus = z.infer<typeof zStatus>;
export type GamePlayer = z.infer<typeof zPlayer>;
export type PlayerOutcome = z.infer<typeof zOutcome>;
export type ChessBoardView = z.infer<typeof zChessView>;
export type ChessSquare = string;
export type ChessPromotion = z.infer<typeof zPromotion>;
export type DraughtsPlayed = z.infer<typeof zDraughtsPlayed>;
export type DraughtsBoardView = z.infer<typeof zDraughtsView>;
export type LudoBoardView = z.infer<typeof zLudoView>;
export type PuzzleBoardView = z.infer<typeof zPuzzleView>;

/** How the session is played, as far as the payload tells (the backend sends no `mode`). */
export type SessionKind = 'multiplayer' | 'practice' | 'single-player';

/** The referee's view, common to every game. */
export interface PlayState {
  /** seat → playerId. In practice one player holds every seat. */
  seats: Record<string, string>;
  /** Seats allowed to act now (empty unless active). */
  toMove: string[];
  /** The viewer's seats, in engine seat order. */
  yourSeats: string[];
  /** Seats knocked out of a game that carries on (Ludo): seat → loss | abandoned. */
  out: Record<string, 'loss' | 'abandoned'>;
  /** seat → ms left when the response was built (live), or null without clocks (practice, puzzle). */
  clocksMs: Record<string, number> | null;
  incrementMs: number | null;
  /** playerId that offered a draw not yet answered. */
  drawOfferBy: string | null;
  /** Number of the last saved action; send it back as `expectedSeq`. */
  seq: number;
  /** Final result once finished: playerId → outcome. */
  result: { outcomes: Record<string, PlayerOutcome>; reason: string } | null;
  /** The viewer holds every seat in play (practice, or the single puzzle seat). */
  controlsEverySeat: boolean;
  /** Active and one of the seats to move is the viewer's. */
  myTurn: boolean;
}

interface SessionCommon<G extends GameId, B> {
  sessionId: string;
  gameId: G;
  status: GameSessionStatus;
  /** Order not guaranteed by the backend; use `play.seats` for who plays what. */
  players: GamePlayer[];
  kind: SessionKind;
  /** Null while waiting, and for games without an engine. */
  play: PlayState | null;
  board: B | null;
  /** Invite-friend lobby's chosen clock, until the game starts. */
  pendingTimeControl: TimeControl | null;
  /** Client time the response was adapted (for local clock countdown only; never sent). */
  receivedAt: number;
}
export type ChessSession = SessionCommon<'chess', ChessBoardView>;
export type DraughtsSession = SessionCommon<'checkers', DraughtsBoardView>;
export type LudoSession = SessionCommon<'ludo', LudoBoardView>;
export type PuzzleSession = SessionCommon<'puzzle', PuzzleBoardView>;
export type PoolSession = SessionCommon<'pool', null>;
export type GameSession = ChessSession | DraughtsSession | LudoSession | PuzzleSession | PoolSession;
export type GameSessionFor<G extends GameId> = Extract<GameSession, { gameId: G }>;

export interface GameInvitation {
  inviteId: string;
  sessionId: string;
  gameId: GameId;
  from: GamePlayer;
  players: number;
  maxPlayers: number;
  createdAt: string;
}
export type GameMoveKind = 'move' | 'resign' | 'offer-draw' | 'accept-draw' | 'decline-draw' | 'timeout' | 'abandon';
export interface GameMoveLogEntry {
  seq: number;
  kind: GameMoveKind;
  playerId: string;
  /** Game-specific record (see makeGameMove docs); display only. */
  data: Record<string, unknown> | null;
  at: string;
}
export interface GameResultSummary {
  sessionId: string;
  gameId: GameId;
  outcome: PlayerOutcome;
  finishedAt: string;
}
export interface LeaveResult {
  sessionId: string;
  /** `cancelled`: the host (or last player) closed the lobby for everyone. */
  status: 'left' | 'cancelled';
}
export interface RealtimeTicket {
  /** Single use, 60 s, for the channel it was requested for (games or presence). Never store or log it. */
  ticket: string;
  expiresAt: string;
}

// ── Adapters ───────────────────────────────────────────────────────────────
const VIEWS = { chess: zChessView, checkers: zDraughtsView, ludo: zLudoView, puzzle: zPuzzleView } as const;

function issue(e: z.ZodError): string {
  const i = e.issues[0];
  return i ? `${i.path.join('.') || 'value'}: ${i.message}` : 'invalid';
}

function adaptPlay(raw: z.infer<typeof zReferee>, status: GameSessionStatus): PlayState {
  const seatsInPlay = Object.keys(raw.seats).filter((s) => !raw.out?.[s]);
  const yourSeats = raw.yourSeats ?? [];
  return {
    seats: raw.seats,
    toMove: raw.toMove,
    yourSeats,
    out: raw.out ?? {},
    clocksMs: raw.clocksMs,
    incrementMs: raw.incrementMs ?? null,
    drawOfferBy: raw.drawOfferBy,
    seq: raw.seq,
    result: raw.result ?? null,
    controlsEverySeat: seatsInPlay.length > 0 && seatsInPlay.every((s) => yourSeats.includes(s)),
    myTurn: status === 'active' && raw.toMove.some((s) => yourSeats.includes(s)),
  };
}

export function adaptGameSession(dto: unknown, operation: string, now: number = Date.now()): GameSession {
  const base = zSessionBase.safeParse(dto);
  if (!base.success) throw contractViolation(operation, `Game session: ${issue(base.error)}`);
  const { sessionId, gameId, status, players, state } = base.data;
  const common = { sessionId, status, players, receivedAt: now };
  const waitingTc = zTimeControl.safeParse((state as { timeControl?: unknown } | undefined)?.timeControl);
  const pendingTimeControl = status === 'waiting' && waitingTc.success ? waitingTc.data : null;

  // Pool, lobbies and anything without a referee view.
  const hasView = gameId !== 'pool' && state !== undefined && state !== null && typeof state === 'object' && 'seq' in state;
  if (!hasView) {
    if ((status === 'active' || status === 'finished') && gameId !== 'pool') throw contractViolation(operation, `Game session: ${status} ${gameId} session has no state`);
    const kind: SessionKind = gameId === 'puzzle' ? 'single-player' : 'multiplayer';
    return { ...common, gameId, kind, play: null, board: null, pendingTimeControl } as GameSession;
  }
  const referee = zReferee.safeParse(state);
  if (!referee.success) throw contractViolation(operation, `Game state: ${issue(referee.error)}`);
  const view = VIEWS[gameId].safeParse(state);
  if (!view.success) throw contractViolation(operation, `${GAME_NAMES[gameId]} state: ${issue(view.error)}`);
  const play = adaptPlay(referee.data, status);
  const kind: SessionKind =
    gameId === 'puzzle' ? 'single-player' : play.controlsEverySeat && Object.keys(play.seats).length > 1 && play.clocksMs === null ? 'practice' : 'multiplayer';
  return { ...common, gameId, kind, play, board: view.data, pendingTimeControl: null } as GameSession;
}

function adaptSessionFor(dto: unknown, operation: string, sessionId: string): GameSession {
  const s = adaptGameSession(dto, operation);
  if (s.sessionId !== sessionId) throw contractViolation(operation, 'Response is for a different game session');
  return s;
}

const zInvitation = z.object({
  inviteId: zId,
  sessionId: zId,
  gameId: z.enum(GAME_IDS),
  from: zPlayer,
  players: zNat,
  maxPlayers: zNat,
  createdAt: z.string().max(40),
});
export function adaptGameInvitations(dto: unknown, operation = 'GET /games/invitations'): GameInvitation[] {
  const r = z.object({ invitations: z.array(zInvitation) }).safeParse(dto);
  if (!r.success) throw contractViolation(operation, `Invitations: ${issue(r.error)}`);
  return r.data.invitations;
}

export function adaptGameSessionList(dto: unknown, operation = 'GET /games/sessions'): GameSession[] {
  if (!dto || typeof dto !== 'object' || !Array.isArray((dto as { sessions?: unknown }).sessions)) throw contractViolation(operation, 'Sessions are missing');
  const now = Date.now();
  return (dto as { sessions: unknown[] }).sessions.map((s) => adaptGameSession(s, operation, now));
}

const zMoveLog = z.object({
  sessionId: zId,
  moves: z.array(
    z.object({
      seq: zInt.min(1),
      kind: z.enum(['move', 'resign', 'offer-draw', 'accept-draw', 'decline-draw', 'timeout', 'abandon']),
      playerId: zId,
      data: z.record(z.unknown()).nullable(),
      at: z.string().max(40),
    }),
  ),
});
const zResult = z.object({ sessionId: zId, gameId: z.enum(GAME_IDS), outcome: zOutcome, finishedAt: z.string().max(40) });
const zLeave = z.object({ sessionId: zId, status: z.enum(['left', 'cancelled']) });
const zDecline = z.object({ inviteId: zId, declined: z.literal(true) });
const zInvite = z.object({ inviteId: zId });
const zTicket = z.object({ ticket: z.string().min(16).max(256).regex(/^\S+$/), expiresAt: z.string().max(40) });

function parse<T>(schema: z.ZodType<T>, dto: unknown, operation: string, what: string): T {
  const r = schema.safeParse(dto);
  if (!r.success) throw contractViolation(operation, `${what}: ${issue(r.error)}`);
  return r.data;
}
export const adaptGameMoveLog = (dto: unknown, operation = 'GET /games/sessions/{sessionId}/moves'): GameMoveLogEntry[] =>
  parse(zMoveLog, dto, operation, 'Move log').moves.map((m) => ({ ...m, data: m.data ?? null }));
export const adaptGameResult = (dto: unknown, operation = 'GET /games/sessions/{sessionId}/result'): GameResultSummary => parse(zResult, dto, operation, 'Result');
export const adaptLeaveResult = (dto: unknown, operation = 'POST /games/sessions/{sessionId}/leave'): LeaveResult => parse(zLeave, dto, operation, 'Leave');
export const adaptRealtimeTicket = (dto: unknown, operation = 'POST /realtime/tickets'): RealtimeTicket => parse(zTicket, dto, operation, 'Ticket');

// ── Moves (shapes the backend's moveSchema accepts) ────────────────────────
export const ChessMoveInput = z.object({ from: zChessSquare, to: zChessSquare, promotion: zPromotion.optional() }).strict();
export const DraughtsMoveInput = z.object({ from: zDraughtsSquare, to: zDraughtsSquare, takes: z.array(zDraughtsSquare).max(20).optional() }).strict();
export const LudoMoveInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('roll') }).strict(),
  z.object({ action: z.literal('move'), token: zInt.min(0).max(3) }).strict(),
]);
export const PuzzleMoveInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('steps'), steps: z.string().regex(/^[UDLRudlr]{1,500}$/) }).strict(),
  z.object({ action: z.literal('undo'), count: zInt.min(1).max(500).optional() }).strict(),
  z.object({ action: z.literal('restart') }).strict(),
]);
export type ChessMove = z.infer<typeof ChessMoveInput>;
export type DraughtsMove = z.infer<typeof DraughtsMoveInput>;
export type LudoMove = z.infer<typeof LudoMoveInput>;
export type PuzzleMove = z.infer<typeof PuzzleMoveInput>;
export interface GameMoveMap {
  chess: ChessMove;
  checkers: DraughtsMove;
  ludo: LudoMove;
  puzzle: PuzzleMove;
}
export type GameMoveFor<G extends PlayableGameId> = GameMoveMap[G];
const MOVE_INPUTS: { [G in PlayableGameId]: z.ZodType<GameMoveMap[G]> } = { chess: ChessMoveInput, checkers: DraughtsMoveInput, ludo: LudoMoveInput, puzzle: PuzzleMoveInput };

// ── Presentation helpers (display only: legality is the server's) ─────────
export interface ChessPiece {
  colour: 'w' | 'b';
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
}
/** 64 squares from a8 to h1 (rank 8 first), or null for a malformed FEN. */
export function parseChessFen(fen: string): { square: ChessSquare; piece: ChessPiece | null }[] | null {
  const placement = fen.split(' ')[0] ?? '';
  const ranks = placement.split('/');
  if (ranks.length !== 8) return null;
  const out: { square: ChessSquare; piece: ChessPiece | null }[] = [];
  for (let r = 0; r < 8; r++) {
    let file = 0;
    for (const c of ranks[r]!) {
      if (/[1-8]/.test(c)) {
        for (let i = 0; i < Number(c); i++) out.push({ square: `${'abcdefgh'[file++]}${8 - r}`, piece: null });
      } else if (/[pnbrqkPNBRQK]/.test(c)) {
        out.push({ square: `${'abcdefgh'[file++]}${8 - r}`, piece: { colour: c === c.toUpperCase() ? 'w' : 'b', type: c.toLowerCase() as ChessPiece['type'] } });
      } else return null;
      if (file > 8) return null;
    }
    if (file !== 8) return null;
  }
  return out;
}
export const chessTargets = (board: ChessBoardView, from: ChessSquare): ChessSquare[] => [...new Set((board.legalMoves ?? []).filter((m) => m.from === from).map((m) => m.to))];
/** Promotion pieces the server lists for this move; empty when it is not a promotion. */
export const chessPromotionChoices = (board: ChessBoardView, from: ChessSquare, to: ChessSquare): ChessPromotion[] =>
  (board.legalMoves ?? []).flatMap((m) => (m.from === from && m.to === to && m.promotion ? [m.promotion] : []));

export interface DraughtsPiece {
  colour: 'w' | 'b';
  king: boolean;
}
/**
 * Draughts FEN as the backend sends it ("W:W31,32,K46:B1,K5", side to move first),
 * also accepting ranges ("W:W31-50:B1-20"). Returns square (1–50) → piece, or null.
 */
export function parseDraughtsFen(fen: string): { turn: 'w' | 'b'; pieces: Map<number, DraughtsPiece> } | null {
  const tokens = fen.replace(/\s+/g, '').replace(/\..*$/, '').split(':');
  const turn = tokens[0];
  if ((turn !== 'W' && turn !== 'B') || tokens.length !== 3) return null;
  const pieces = new Map<number, DraughtsPiece>();
  for (const side of tokens.slice(1)) {
    const colour = side[0] === 'W' ? 'w' : side[0] === 'B' ? 'b' : null;
    if (!colour) return null;
    const list = side.slice(1);
    if (!list) continue;
    for (const item of list.split(',')) {
      const m = /^(K?)(\d{1,2})(?:-(\d{1,2}))?$/.exec(item);
      if (!m) return null;
      const from = Number(m[2]);
      const to = m[3] ? Number(m[3]) : from;
      if (from < 1 || to > 50 || to < from) return null;
      for (let sq = from; sq <= to; sq++) {
        if (pieces.has(sq)) return null;
        pieces.set(sq, { colour, king: m[1] === 'K' });
      }
    }
  }
  return { turn: turn === 'W' ? 'w' : 'b', pieces };
}
/** Square 1–50 → row/column on the 10×10 board seen from white (square 1 top row, second column). */
export function draughtsSquareToCell(square: number): { row: number; col: number } {
  if (!Number.isInteger(square) || square < 1 || square > 50) throw new RangeError('Draughts squares are 1–50');
  const row = Math.floor((square - 1) / 5);
  const col = 2 * ((square - 1) % 5) + (row % 2 === 0 ? 1 : 0);
  return { row, col };
}
export const draughtsTargets = (board: DraughtsBoardView, from: number): number[] => [...new Set(board.legalMoves.filter((m) => m.from === from).map((m) => m.to))];
/** Capture routes from→to. More than one: the player must choose, and the move must send `takes`. */
export const draughtsRoutes = (board: DraughtsBoardView, from: number, to: number): DraughtsPlayed[] => board.legalMoves.filter((m) => m.from === from && m.to === to);
export const draughtsMustCapture = (board: DraughtsBoardView): boolean => board.legalMoves.some((m) => m.takes.length > 0);

export type LudoTokenPlace = { kind: 'yard' } | { kind: 'loop'; step: number } | { kind: 'home-column'; step: 1 | 2 | 3 | 4 | 5 } | { kind: 'home' };
/** Token position (-1 yard, 0–50 loop steps from its start, 51–55 home column, 56 home). Loop squares come from `squares`. */
export function ludoTokenPlace(position: number): LudoTokenPlace {
  if (position === -1) return { kind: 'yard' };
  if (position >= 0 && position <= 50) return { kind: 'loop', step: position };
  if (position >= 51 && position <= 55) return { kind: 'home-column', step: (position - 50) as 1 | 2 | 3 | 4 | 5 };
  if (position === 56) return { kind: 'home' };
  throw new RangeError('Ludo positions are -1 to 56');
}

export interface PuzzleCell {
  wall: boolean;
  goal: boolean;
  crate: boolean;
  mover: boolean;
}
/** Puzzle rows ("#", " ", ".", "$", "*", "@", "+") → cell grid padded to the widest row, or null. */
export function parsePuzzleBoard(rows: readonly string[]): PuzzleCell[][] | null {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const grid: PuzzleCell[][] = [];
  for (const row of rows) {
    const cells: PuzzleCell[] = [];
    for (const c of row.padEnd(width, ' ')) {
      if (!'# .$*@+'.includes(c)) return null;
      cells.push({ wall: c === '#', goal: '.*+'.includes(c), crate: '$*'.includes(c), mover: '@+'.includes(c) });
    }
    grid.push(cells);
  }
  return grid;
}

/** The viewer's actions as the rules allow them now (the server still decides). */
export function gameActions(session: GameSession, viewerId: string) {
  const play = session.play;
  const active = session.status === 'active' && !!play;
  const rules = isPlayableGameId(session.gameId) ? GAME_RULES[session.gameId] : null;
  const drawable = active && !!rules?.drawsAllowed && session.kind === 'multiplayer';
  return {
    move: active && play!.myTurn,
    resign: active,
    offerDraw: drawable && play!.drawOfferBy === null,
    answerDraw: drawable && play!.drawOfferBy !== null && play!.drawOfferBy !== viewerId,
    leave: session.status === 'waiting',
    /** Ludo lobbies can start with 2–3 players (invite-friend: host only; the payload has no host field, so the server decides). */
    start: session.status === 'waiting' && session.gameId === 'ludo' && session.players.length >= GAME_RULES.ludo.minPlayers,
  };
}

// ── Availability (backend-controlled; the frontend never enables a game) ───
export type GameAvailability =
  | { kind: 'checking' }
  | { kind: 'available' }
  /** Turned off by the platform (coming soon or maintenance), with the platform's optional message. */
  | { kind: 'disabled'; reason: 'coming-soon' | 'maintenance'; message?: string }
  /** The catalogue lists no such game, or the backend reports a state this frontend doesn't know. */
  | { kind: 'unsupported' }
  | { kind: 'sign-in-required' }
  | { kind: 'service-unavailable' }
  /** Mock data mode: playable games need the live Grooveli Games service. */
  | { kind: 'mock-mode' };

export interface GameAvailabilityInput {
  gameId: GameId;
  dataMode: 'mock' | 'api';
  catalogue: { status: 'pending' } | { status: 'error' } | { status: 'success'; games: readonly { id: string; availability: string; message?: string }[] };
  /** null while the session is still being resolved. */
  signedIn: boolean | null;
}

/**
 * One rule for every games surface. Order: pool and other engine-less games are
 * always "Coming soon"; mock mode never pretends to play; then the platform's
 * catalogue decides; finally a signed-in account is needed to play.
 */
export function resolveGameAvailability(input: GameAvailabilityInput): GameAvailability {
  if (!isPlayableGameId(input.gameId)) return { kind: 'disabled', reason: 'coming-soon' };
  if (input.dataMode === 'mock') return { kind: 'mock-mode' };
  if (input.catalogue.status === 'pending') return { kind: 'checking' };
  if (input.catalogue.status === 'error') return { kind: 'service-unavailable' };
  const entry = input.catalogue.games.find((g) => g.id === input.gameId);
  if (!entry) return { kind: 'unsupported' };
  const message = entry.message?.trim() ? entry.message.trim().slice(0, 200) : undefined;
  if (entry.availability === 'coming-soon' || entry.availability === 'maintenance') return { kind: 'disabled', reason: entry.availability, ...(message ? { message } : {}) };
  if (entry.availability !== 'available') return { kind: 'unsupported' };
  if (input.signedIn === null) return { kind: 'checking' };
  return input.signedIn ? { kind: 'available' } : { kind: 'sign-in-required' };
}

/** Plain-language status for each availability (UI copy; no rewards, rankings or bots are implied). */
export const GAME_AVAILABILITY_COPY: Record<GameAvailability['kind'], string> = {
  checking: 'Checking availability…',
  available: 'Ready to play',
  disabled: 'Coming soon',
  unsupported: 'Not available',
  'sign-in-required': 'Sign in to play',
  'service-unavailable': 'Games are unavailable right now',
  'mock-mode': 'Playable games need the live Grooveli Games service',
};

// ── Notification links (untrusted input) ───────────────────────────────────
/**
 * Reads `/city?gameSession=<id>&invite=<id>` (backend invite notification href).
 * Ids are validated and returned for display only: the caller must show the
 * invitation from GET /games/invitations and wait for the player to accept.
 * Nothing is joined automatically.
 */
export function parseGameInviteLink(search: string | URLSearchParams): { sessionId: string; inviteId: string | null } | null {
  const params = typeof search === 'string' ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search) : search;
  const sessionId = params.get('gameSession');
  if (!isValidGameId(sessionId)) return null;
  const invite = params.get('invite');
  return { sessionId, inviteId: isValidGameId(invite) ? invite : null };
}

// ── Service ────────────────────────────────────────────────────────────────
export type CreateGameSessionRequest = { mode: 'invite-friend'; timeControl?: TimeControl } | { mode: 'practice' } | { mode: 'solo-challenge' };
export type DrawAction = 'offer' | 'accept' | 'decline';
export const ALL_SESSION_STATUSES: readonly GameSessionStatus[] = ['waiting', 'active', 'finished', 'cancelled'];

export interface GamesService {
  /** Your sessions, newest activity first (backend: at most 50). Default: waiting and active. */
  listMySessions(statuses?: readonly GameSessionStatus[], opts?: Call): Promise<GameSession[]>;
  getSession(sessionId: string, opts?: Call): Promise<GameSession>;
  listInvitations(opts?: Call): Promise<GameInvitation[]>;
  createSession(gameId: PlayableGameId, request: CreateGameSessionRequest, opts?: Call): Promise<GameSession>;
  matchmake(gameId: Exclude<PlayableGameId, 'puzzle'>, opts?: Call): Promise<GameSession>;
  invite(sessionId: string, connectionId: string, opts?: Call): Promise<{ inviteId: string }>;
  declineInvitation(inviteId: string, opts?: Call): Promise<void>;
  /** Accepting an invitation, or joining a matchmaking lobby. */
  join(sessionId: string, opts?: Call): Promise<GameSession>;
  leave(sessionId: string, opts?: Call): Promise<LeaveResult>;
  start(sessionId: string, opts?: Call): Promise<GameSession>;
  move<G extends PlayableGameId>(sessionId: string, gameId: G, move: GameMoveFor<G>, expectedSeq: number, opts?: Call): Promise<GameSession>;
  resign(sessionId: string, opts?: Call): Promise<GameSession>;
  draw(sessionId: string, action: DrawAction, opts?: Call): Promise<GameSession>;
  listMoves(sessionId: string, opts?: Call): Promise<GameMoveLogEntry[]>;
  getResult(sessionId: string, opts?: Call): Promise<GameResultSummary>;
  /** One single-use ticket for one WebSocket attempt. */
  createRealtimeTicket(opts?: Call): Promise<RealtimeTicket>;
}

export function createGamesService(client: ApiClient): GamesService {
  const sessionPath = (sessionId: string, op: string) => ({ path: { sessionId: requireId(sessionId, 'game session', op) } });
  return {
    async listMySessions(statuses = ['waiting', 'active'], opts = {}) {
      const op = 'GET /games/sessions';
      const list = [...new Set(statuses)].filter((s) => ALL_SESSION_STATUSES.includes(s));
      if (!list.length) throw new ApiError({ category: 'invalid-request', operation: op, message: 'Choose at least one status' });
      return adaptGameSessionList(await client.get('/games/sessions', { params: { query: { status: list.join(',') } }, signal: opts.signal }), op);
    },
    async getSession(sessionId, opts = {}) {
      const op = 'GET /games/sessions/{sessionId}';
      return adaptSessionFor(await client.get('/games/sessions/{sessionId}', { params: sessionPath(sessionId, op), signal: opts.signal }), op, sessionId);
    },
    async listInvitations(opts = {}) {
      return adaptGameInvitations(await client.get('/games/invitations', { signal: opts.signal }));
    },
    async createSession(gameId, request, opts = {}) {
      const op = 'POST /games/{gameId}/sessions';
      if (!isPlayableGameId(gameId) || !GAME_RULES[gameId].modes.includes(request.mode)) throw new ApiError({ category: 'invalid-request', operation: op, message: 'This game cannot be played in that mode' });
      if (request.mode === 'invite-friend' && request.timeControl && validateTimeControl(request.timeControl)) throw new ApiError({ category: 'invalid-request', operation: op, message: 'Invalid time control' });
      const body = request.mode === 'invite-friend' && request.timeControl ? { mode: request.mode, timeControl: request.timeControl } : { mode: request.mode };
      await client.ensureReady({ signal: opts.signal });
      const s = adaptGameSession(await client.post('/games/{gameId}/sessions', { params: { path: { gameId } }, body, ...W, signal: opts.signal }), op);
      if (s.gameId !== gameId) throw contractViolation(op, 'Response is for a different game');
      return s;
    },
    async matchmake(gameId, opts = {}) {
      const op = 'POST /games/{gameId}/matchmaking';
      if (!isPlayableGameId(gameId) || !GAME_RULES[gameId].modes.includes('matchmaking')) throw new ApiError({ category: 'invalid-request', operation: op, message: 'This game has no matchmaking' });
      await client.ensureReady({ signal: opts.signal });
      const s = adaptGameSession(await client.post('/games/{gameId}/matchmaking', { params: { path: { gameId } }, ...W, signal: opts.signal }), op);
      if (s.gameId !== gameId) throw contractViolation(op, 'Response is for a different game');
      return s;
    },
    async invite(sessionId, connectionId, opts = {}) {
      const op = 'POST /games/sessions/{sessionId}/invitations';
      requireId(connectionId, 'connection', op);
      return parse(zInvite, await client.post('/games/sessions/{sessionId}/invitations', { params: sessionPath(sessionId, op), body: { connectionId }, ...W, signal: opts.signal }), op, 'Invitation');
    },
    async declineInvitation(inviteId, opts = {}) {
      const op = 'POST /games/invitations/{inviteId}/decline';
      const r = parse(zDecline, await client.post('/games/invitations/{inviteId}/decline', { params: { path: { inviteId: requireId(inviteId, 'invitation', op) } }, ...W, signal: opts.signal }), op, 'Decline');
      if (r.inviteId !== inviteId) throw contractViolation(op, 'Response is for a different invitation');
    },
    async join(sessionId, opts = {}) {
      const op = 'POST /games/sessions/{sessionId}/join';
      await client.ensureReady({ signal: opts.signal });
      return adaptSessionFor(await client.post('/games/sessions/{sessionId}/join', { params: sessionPath(sessionId, op), ...W, signal: opts.signal }), op, sessionId);
    },
    async leave(sessionId, opts = {}) {
      const op = 'POST /games/sessions/{sessionId}/leave';
      const r = adaptLeaveResult(await client.post('/games/sessions/{sessionId}/leave', { params: sessionPath(sessionId, op), ...W, signal: opts.signal }), op);
      if (r.sessionId !== sessionId) throw contractViolation(op, 'Response is for a different game session');
      return r;
    },
    async start(sessionId, opts = {}) {
      const op = 'POST /games/sessions/{sessionId}/start';
      return adaptSessionFor(await client.post('/games/sessions/{sessionId}/start', { params: sessionPath(sessionId, op), ...W, signal: opts.signal }), op, sessionId);
    },
    async move(sessionId, gameId, move, expectedSeq, opts = {}) {
      const op = 'POST /games/sessions/{sessionId}/moves';
      const schema = isPlayableGameId(gameId) ? MOVE_INPUTS[gameId] : null;
      if (!schema || !schema.safeParse(move).success) throw new ApiError({ category: 'invalid-request', operation: op, message: 'Invalid move' });
      if (!Number.isInteger(expectedSeq) || expectedSeq < 0) throw new ApiError({ category: 'invalid-request', operation: op, message: 'A move needs the sequence number it was made on' });
      const s = adaptSessionFor(await client.post('/games/sessions/{sessionId}/moves', { params: sessionPath(sessionId, op), body: { move, expectedSeq }, ...W, signal: opts.signal }), op, sessionId);
      if (s.gameId !== gameId) throw contractViolation(op, 'Response is for a different game');
      return s;
    },
    async resign(sessionId, opts = {}) {
      const op = 'POST /games/sessions/{sessionId}/resign';
      return adaptSessionFor(await client.post('/games/sessions/{sessionId}/resign', { params: sessionPath(sessionId, op), ...W, signal: opts.signal }), op, sessionId);
    },
    async draw(sessionId, action, opts = {}) {
      const op = 'POST /games/sessions/{sessionId}/draw';
      if (!['offer', 'accept', 'decline'].includes(action)) throw new ApiError({ category: 'invalid-request', operation: op, message: 'Invalid draw action' });
      return adaptSessionFor(await client.post('/games/sessions/{sessionId}/draw', { params: sessionPath(sessionId, op), body: { action }, ...W, signal: opts.signal }), op, sessionId);
    },
    async listMoves(sessionId, opts = {}) {
      const op = 'GET /games/sessions/{sessionId}/moves';
      const dto = await client.get('/games/sessions/{sessionId}/moves', { params: sessionPath(sessionId, op), signal: opts.signal });
      if ((dto as { sessionId?: unknown })?.sessionId !== sessionId) throw contractViolation(op, 'Response is for a different game session');
      return adaptGameMoveLog(dto, op);
    },
    async getResult(sessionId, opts = {}) {
      const op = 'GET /games/sessions/{sessionId}/result';
      const r = adaptGameResult(await client.get('/games/sessions/{sessionId}/result', { params: sessionPath(sessionId, op), signal: opts.signal }), op);
      if (r.sessionId !== sessionId) throw contractViolation(op, 'Response is for a different game session');
      return r;
    },
    async createRealtimeTicket(opts = {}) {
      return adaptRealtimeTicket(await client.post('/realtime/tickets', { body: { channel: 'games' }, ...W, signal: opts.signal }));
    },
  };
}

// ── Private queries (user-scoped: cleared on logout and account switch) ────
export const gameQueryKeys = {
  session: (userId: string, sessionId: string) => queryKeys.user('api', userId, 'game-session', { sessionId }),
  sessions: (userId: string, statuses: readonly GameSessionStatus[] = ['waiting', 'active']) => queryKeys.user('api', userId, 'game-sessions', { statuses: [...statuses] }),
  /** Prefix covering every session list of the user (invalidate after create/join/leave). */
  sessionLists: (userId: string) => queryKeys.user('api', userId, 'game-sessions'),
  invitations: (userId: string) => queryKeys.user('api', userId, 'game-invitations'),
  moves: (userId: string, sessionId: string) => queryKeys.user('api', userId, 'game-moves', { sessionId }),
  result: (userId: string, sessionId: string) => queryKeys.user('api', userId, 'game-result', { sessionId }),
};

type Ctx = { signal: AbortSignal };
export const gameQueries = {
  session: (svc: GamesService, userId: string, sessionId: string) => ({
    queryKey: gameQueryKeys.session(userId, sessionId),
    queryFn: ({ signal }: Ctx) => svc.getSession(sessionId, { signal }),
    staleTime: 0,
  }),
  sessions: (svc: GamesService, userId: string, statuses: readonly GameSessionStatus[] = ['waiting', 'active']) => ({
    queryKey: gameQueryKeys.sessions(userId, statuses),
    queryFn: ({ signal }: Ctx) => svc.listMySessions(statuses, { signal }),
    staleTime: 10_000,
  }),
  invitations: (svc: GamesService, userId: string) => ({
    queryKey: gameQueryKeys.invitations(userId),
    queryFn: ({ signal }: Ctx) => svc.listInvitations({ signal }),
    staleTime: 10_000,
  }),
  moves: (svc: GamesService, userId: string, sessionId: string) => ({
    queryKey: gameQueryKeys.moves(userId, sessionId),
    queryFn: ({ signal }: Ctx) => svc.listMoves(sessionId, { signal }),
    staleTime: 0,
  }),
  result: (svc: GamesService, userId: string, sessionId: string) => ({
    queryKey: gameQueryKeys.result(userId, sessionId),
    queryFn: ({ signal }: Ctx) => svc.getResult(sessionId, { signal }),
    staleTime: Infinity,
  }),
};
