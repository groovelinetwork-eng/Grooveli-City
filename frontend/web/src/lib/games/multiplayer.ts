/**
 * Chess and International Draughts on the web: presentation helpers shared by
 * both boards. Nothing here decides legality, turns, clocks or results — the
 * Grooveli server does. These functions only turn the server's session into
 * words, orientation and display values.
 *
 * Seat ownership comes from `play.seats` and `play.yourSeats` only. The
 * session payload has no mode, host or seat-order field, so nothing is
 * inferred from the order of `players`.
 */
import type {
  ApiError,
  ChessBoardView,
  ChessPromotion,
  DraughtsBoardView,
  DraughtsPlayed,
  GameActionOutcome,
  GameSession,
  PlayerOutcome,
} from '@grooveli/frontend-domain/api';
import { parseChessFen, parseDraughtsFen } from '@grooveli/frontend-domain/api';

export type BoardGameId = 'chess' | 'checkers';
export type Side = 'w' | 'b';
export type BoardSession = Extract<GameSession, { gameId: BoardGameId }>;

export const SIDE_LABEL: Record<Side, string> = { w: 'White', b: 'Black' };
export const otherSide = (s: Side): Side => (s === 'w' ? 'b' : 'w');
export const isSide = (s: unknown): s is Side => s === 'w' || s === 'b';

/** Which sides the signed-in account plays in this session. */
export function viewerSides(session: BoardSession): Side[] {
  return (session.play?.yourSeats ?? []).filter(isSide);
}

/**
 * Side shown at the bottom of the board: your own side when you play one;
 * White when you play both (practice) or none. `flipped` turns it round.
 */
export function bottomSide(session: BoardSession, flipped = false): Side {
  const mine = viewerSides(session);
  const base: Side = mine.length === 1 ? mine[0]! : 'w';
  return flipped ? otherSide(base) : base;
}

/** The account holding a seat, by the server's seat map (never by player order). */
export function seatPlayer(session: BoardSession, side: Side): { playerId: string; name: string } | null {
  const playerId = session.play?.seats[side];
  if (!playerId) return null;
  const p = session.players.find((x) => x.playerId === playerId);
  return { playerId, name: p?.displayName?.trim() || 'Player' };
}

/** Side to move now (from the server's toMove), or null when nobody can move. */
export function sideToMove(session: BoardSession): Side | null {
  if (session.status !== 'active') return null;
  const s = session.play?.toMove.find(isSide);
  return s ?? null;
}

/** True when the viewer may act for `side` right now. */
export function viewerMoves(session: BoardSession, side: Side | null): boolean {
  return !!side && session.status === 'active' && !!session.play?.myTurn && viewerSides(session).includes(side);
}

export function turnText(session: BoardSession): string {
  const side = sideToMove(session);
  if (!side) return session.status === 'finished' ? 'Game over' : '';
  if (session.play?.controlsEverySeat) return `${SIDE_LABEL[side]} to move`;
  return viewerMoves(session, side) ? `Your move (${SIDE_LABEL[side]})` : `${seatPlayer(session, side)?.name ?? SIDE_LABEL[side]} to move (${SIDE_LABEL[side]})`;
}

// ── Clocks ────────────────────────────────────────────────────────────────
/** m:ss, rounded up so a clock reads 0:00 only when it has run out. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Time left on a seat's clock for display (any game with clocks). The server's `clocksMs` is the time
 * left when it built the response (the seat to move already charged); only
 * the seat to move keeps running locally, from when the response arrived.
 * Presentation only: the server alone decides when a flag falls.
 */
export function displayClockMs(session: GameSession, seat: string, now: number): number | null {
  const ms = session.play?.clocksMs?.[seat];
  if (ms === undefined || ms === null) return null;
  const running = session.status === 'active' && !!session.play?.toMove.includes(seat);
  return running ? Math.max(0, ms - Math.max(0, now - session.receivedAt)) : ms;
}

export const hasClocks = (session: GameSession) => !!session.play?.clocksMs && Object.keys(session.play.clocksMs).length > 0;

/** The increment as sent by the server (the payload carries no starting time). */
export function incrementText(session: GameSession): string | null {
  const p = session.play;
  if (!p?.clocksMs) return null;
  return p.incrementMs ? `+${Math.round(p.incrementMs / 1000)} s each move` : 'No increment';
}

// ── Results ───────────────────────────────────────────────────────────────
export interface MatchSummary {
  /** Short line: "You won", "Draw", "Black wins", "Practice ended". */
  headline: string;
  /** Why, in a sentence. */
  detail: string;
  tone: 'win' | 'loss' | 'draw' | 'neutral';
  winner: Side | null;
}

const DRAW_REASONS: Record<string, string> = {
  stalemate: 'Stalemate: the player to move had no legal move and was not in check.',
  'insufficient-material': 'Neither side has enough pieces left to win.',
  'threefold-repetition': 'The same position came up three times.',
  'fifty-move-rule': 'Fifty moves by each side went by without a capture or a pawn move.',
  'twenty-five-move-rule': 'Twenty-five moves by each side went by with only kings moving and no captures.',
  'sixteen-move-rule': 'The sixteen-move endgame limit was reached.',
  agreement: 'Both players agreed to a draw.',
  'timeout-vs-insufficient-material': 'A clock ran out, but the other side could not have won with the pieces left, so it is a draw.',
};

function reasonDetail(reason: string, loser: Side | null, gameId: BoardGameId): string {
  if (DRAW_REASONS[reason]) return DRAW_REASONS[reason]!;
  const who = loser ? SIDE_LABEL[loser] : 'A player';
  switch (reason) {
    case 'checkmate':
      return loser ? `${SIDE_LABEL[otherSide(loser)]} won by checkmate.` : 'The game ended in checkmate.';
    case 'no-moves':
      return `${who} had no legal move left${gameId === 'checkers' ? ' (no pieces, or every piece blocked)' : ''}.`;
    case 'timeout':
      return `${who} ran out of time.`;
    case 'resignation':
      return `${who} resigned.`;
    case 'resigned':
      return 'This practice game was ended before a result.';
    case 'abandoned':
      return `${who} left the game.`;
    default:
      return 'The game has finished.';
  }
}

/**
 * The final result as the server recorded it. Win and loss are only claimed
 * when the viewer played one side; an account holding both sides (practice)
 * is told which colour won, never "you won".
 */
export function summariseResult(session: BoardSession, viewerId: string): MatchSummary | null {
  const play = session.play;
  if (session.status !== 'finished' || !play?.result) return null;
  const { outcomes, reason } = play.result;
  const gameId = session.gameId;
  const turn = session.board?.turn ?? null;
  const sides: Side[] = ['w', 'b'];
  // Winner by seat: the seat whose account has a win (only meaningful when the seats are different accounts).
  const distinct = play.seats.w && play.seats.b && play.seats.w !== play.seats.b;
  let winner: Side | null = distinct ? (sides.find((s) => outcomes[play.seats[s]!] === 'win') ?? null) : null;
  let loser: Side | null = distinct ? (sides.find((s) => ['loss', 'abandoned'].includes(outcomes[play.seats[s]!] ?? '')) ?? null) : null;
  if (!distinct) {
    // One account on both sides: the seat outcomes collapse to a draw, so read the side from the position.
    if ((reason === 'checkmate' || reason === 'no-moves' || reason === 'timeout') && turn) {
      loser = turn;
      winner = otherSide(turn);
    }
  }
  const isDraw = !winner && reason in DRAW_REASONS;
  const detail = reasonDetail(reason, loser, gameId);
  if (session.kind === 'practice' || play.controlsEverySeat || !distinct) {
    if (reason === 'resigned') return { headline: 'Practice game ended', detail, tone: 'neutral', winner: null };
    return { headline: winner ? `${SIDE_LABEL[winner]} wins` : isDraw ? 'Draw' : 'Game over', detail, tone: winner ? 'neutral' : isDraw ? 'draw' : 'neutral', winner };
  }
  const mine: PlayerOutcome | undefined = outcomes[viewerId];
  switch (mine) {
    case 'win':
      return { headline: 'You won', detail: reason === 'abandoned' ? 'Your opponent left the game.' : detail, tone: 'win', winner };
    case 'loss':
      return { headline: 'You lost', detail, tone: 'loss', winner };
    case 'draw':
      return { headline: 'Draw', detail, tone: 'draw', winner: null };
    case 'abandoned':
      return { headline: 'You left this game', detail: 'The game was recorded as abandoned on your side.', tone: 'loss', winner };
    default:
      return { headline: winner ? `${SIDE_LABEL[winner]} wins` : isDraw ? 'Draw' : 'Game over', detail, tone: 'neutral', winner };
  }
}

// ── Action feedback ───────────────────────────────────────────────────────
export interface ActionFeedback {
  tone: 'info' | 'error';
  text: string;
}

/** Message for a failed or doubtful action. `what` names it: "Your move", "The draw offer". */
export function actionFeedback(out: GameActionOutcome<unknown>, what = 'Your move'): ActionFeedback | null {
  switch (out.status) {
    case 'applied':
    case 'busy':
    case 'aborted':
      return null;
    case 'conflict':
      return { tone: 'info', text: `The game moved on before ${what.toLowerCase()} arrived, so it was not played. The board now shows the current position.` };
    case 'uncertain':
      return { tone: 'error', text: `We couldn't confirm whether ${what.toLowerCase()} was saved. The board has been refreshed from Grooveli; check it before trying again.` };
    case 'rejected':
      return { tone: 'error', text: rejectionText(out.error, what) };
  }
}

function rejectionText(e: ApiError, what: string): string {
  switch (e.category) {
    case 'rate-limited':
      return 'Too many requests from your account. Wait a moment, then try again.';
    case 'unauthenticated':
      return 'Your session has ended. Sign in again to carry on with this game.';
    case 'forbidden':
    case 'not-found':
      return 'This game is not available to your account.';
    case 'validation':
      return `That move was not accepted: ${e.message}`;
    case 'invalid-state':
      return e.message || `${what} can't be made now.`;
    case 'network':
    case 'timeout':
      return `${what} could not be sent: there is no connection to Grooveli. Nothing was played.`;
    case 'unavailable':
    case 'server':
      return 'Grooveli Games is unavailable right now. Try again in a moment.';
    default:
      return e.message || `${what} was not accepted.`;
  }
}

// ── Chess ─────────────────────────────────────────────────────────────────
export const PROMOTION_LABEL: Record<ChessPromotion, string> = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
export const PROMOTION_ORDER: readonly ChessPromotion[] = ['q', 'r', 'b', 'n'];
export const CHESS_PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const;

// ── Captured pieces (display only, read from the server's position) ───────
const CHESS_START: Record<ChessPieceType, number> = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
const CHESS_CAPTURE_ORDER: readonly ChessPieceType[] = ['q', 'r', 'b', 'n', 'p'];
const CHESS_VALUE: Record<ChessPieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
/** Pieces each side starts International Draughts with (10 × 10 board). */
export const DRAUGHTS_START = 20;
type ChessPieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export interface CapturedPieces {
  /** Opponent pieces this side has taken, most valuable first (chess only). */
  pieces: { type: ChessPieceType; count: number }[];
  total: number;
  /** Chess material taken, in the usual 1/3/3/5/9 points (0 for draughts). */
  points: number;
}

/**
 * Pieces of the other colour missing from the board, i.e. taken by `side`.
 * Derived from the FEN and the standard starting set; a promoted piece
 * (more knights, bishops, rooks or queens than the start) is counted as a
 * pawn that is still on the board, not as a capture. Null for a FEN this
 * page can't read.
 */
export function chessCapturedBy(fen: string, side: Side): CapturedPieces | null {
  const squares = parseChessFen(fen);
  if (!squares) return null;
  const victim = otherSide(side);
  const count: Record<ChessPieceType, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  for (const s of squares) if (s.piece?.colour === victim) count[s.piece.type] += 1;
  const promoted = (['n', 'b', 'r', 'q'] as const).reduce((n, t) => n + Math.max(0, count[t] - CHESS_START[t]), 0);
  const missing = (t: ChessPieceType) => (t === 'p' ? Math.max(0, CHESS_START.p - count.p - promoted) : Math.max(0, CHESS_START[t] - count[t]));
  const pieces = CHESS_CAPTURE_ORDER.map((type) => ({ type, count: missing(type) })).filter((x) => x.count > 0);
  return { pieces, total: pieces.reduce((n, x) => n + x.count, 0), points: pieces.reduce((n, x) => n + x.count * CHESS_VALUE[x.type], 0) };
}

/** Draughts pieces of the other colour no longer on the board (taken by `side`). */
export function draughtsCapturedBy(fen: string, side: Side): CapturedPieces | null {
  const parsed = parseDraughtsFen(fen);
  if (!parsed) return null;
  const victim = otherSide(side);
  let left = 0;
  for (const p of parsed.pieces.values()) if (p.colour === victim) left += 1;
  return { pieces: [], total: Math.max(0, DRAUGHTS_START - left), points: 0 };
}

/** Captured pieces for a board session's side, or null without a readable position. */
export function capturedBy(session: BoardSession, side: Side): CapturedPieces | null {
  const fen = session.board?.fen;
  if (!fen) return null;
  return session.gameId === 'chess' ? chessCapturedBy(fen, side) : draughtsCapturedBy(fen, side);
}

/** Square of the king of `side` in a parsed position. */
export function kingSquare(squares: { square: string; piece: { colour: Side; type: string } | null }[], side: Side): string | null {
  return squares.find((s) => s.piece?.colour === side && s.piece.type === 'k')?.square ?? null;
}

/** Legal moves in a readable list (for the move list alternative). */
export function chessMoveOptions(board: ChessBoardView): { value: string; label: string; from: string; to: string; promotion?: ChessPromotion }[] {
  return (board.legalMoves ?? []).map((m) => ({
    value: `${m.from}${m.to}${m.promotion ?? ''}`,
    label: `${m.from} to ${m.to}${m.promotion ? `, promote to ${PROMOTION_LABEL[m.promotion].toLowerCase()}` : ''}`,
    ...m,
  }));
}

/**
 * Without server legal moves (older backend), a pawn reaching the last rank
 * still needs a promotion choice; the server checks the move either way.
 */
export function fallbackNeedsPromotion(piece: { colour: Side; type: string } | null | undefined, to: string): boolean {
  return !!piece && piece.type === 'p' && ((piece.colour === 'w' && to[1] === '8') || (piece.colour === 'b' && to[1] === '1'));
}

// ── Draughts ──────────────────────────────────────────────────────────────
const setKey = (takes: readonly number[]) => [...takes].sort((a, b) => a - b).join(',');

/**
 * Capture routes from → to as distinct choices. Two routes that take the same
 * pieces in a different order end the same way, so they are one choice.
 */
export function draughtsChoices(board: DraughtsBoardView, from: number, to: number): DraughtsPlayed[] {
  const seen = new Set<string>();
  return board.legalMoves.filter((m) => {
    if (m.from !== from || m.to !== to) return false;
    const k = setKey(m.takes);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The move to send for a chosen route: `takes` only when the player had to
 * choose between routes (the server matches it as a set).
 */
export function draughtsPayload(board: DraughtsBoardView, route: DraughtsPlayed): { from: number; to: number; takes?: number[] } {
  const routes = board.legalMoves.filter((m) => m.from === route.from && m.to === route.to);
  return routes.length > 1 ? { from: route.from, to: route.to, takes: [...route.takes] } : { from: route.from, to: route.to };
}

export const draughtsNotation = (m: DraughtsPlayed) => `${m.from}${m.takes.length ? 'x' : '-'}${m.to}`;

export function draughtsRouteLabel(m: DraughtsPlayed): string {
  if (!m.takes.length) return `${m.from} to ${m.to}`;
  return `${m.from} to ${m.to}, taking ${m.takes.length === 1 ? 'the piece on' : `${m.takes.length} pieces on`} ${m.takes.join(', ')}`;
}

/** Squares the side to move may move from. */
export const draughtsMovable = (board: DraughtsBoardView): Set<number> => new Set(board.legalMoves.map((m) => m.from));
