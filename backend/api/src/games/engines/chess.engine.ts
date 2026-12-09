import { Chess } from 'chess.js';
import { z } from 'zod';
import { allDraw, Applied, EngineResult, GameEngine, IllegalMoveError, othersWin, Seat } from './engine';

/** Chess, with the rules enforced by chess.js (BSD-2-Clause). Seats: "w" (white) and "b" (black). */
export interface ChessState {
  /** Every move so far in long algebraic notation (e.g. "e2e4", "e7e8q"). Replayed to rebuild the game, so repetition draws work. */
  moves: string[];
  fen: string;
  /** Standard algebraic notation for display, e.g. ["e4", "e5", "Nf3"]. */
  san: string[];
}

const square = z.string().regex(/^[a-h][1-8]$/, 'Use a square like e2');
export const ChessMove = z
  .object({ from: square, to: square, promotion: z.enum(['q', 'r', 'b', 'n']).optional() })
  .strict();
export type ChessMove = z.infer<typeof ChessMove>;

const SEATS = ['w', 'b'] as const;

function replay(state: ChessState): Chess {
  const chess = new Chess();
  for (const m of state.moves) chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  return chess;
}

/** Can this side still checkmate in principle? (Lone king, or king + one bishop/knight, cannot.) */
function canMate(chess: Chess, color: 'w' | 'b'): boolean {
  const pieces = chess.board().flat().filter((p) => p && p.color === color).map((p) => p!.type);
  const nonKing = pieces.filter((t) => t !== 'k');
  if (nonKing.length === 0) return false;
  if (nonKing.length === 1 && (nonKing[0] === 'b' || nonKing[0] === 'n')) return false;
  return true;
}

export const chessEngine: GameEngine<ChessState, ChessMove> = {
  seats: SEATS,
  moveSchema: ChessMove,
  drawsAllowed: true,

  start() {
    const chess = new Chess();
    return { moves: [], fen: chess.fen(), san: [] };
  },

  toMove(state) {
    return [state.fen.split(' ')[1] === 'b' ? 'b' : 'w'];
  },

  apply(state, seat, move): Applied<ChessState> {
    const chess = replay(state);
    if (chess.turn() !== seat) throw new IllegalMoveError('Not your turn');
    let made;
    try {
      made = chess.move({ from: move.from, to: move.to, promotion: move.promotion });
    } catch {
      throw new IllegalMoveError(`Illegal move ${move.from}-${move.to}`);
    }
    return {
      state: { moves: [...state.moves, made.lan], fen: chess.fen(), san: [...state.san, made.san] },
      record: { from: made.from, to: made.to, ...(made.promotion ? { promotion: made.promotion } : {}), san: made.san, lan: made.lan },
    };
  },

  result(state): EngineResult | null {
    const chess = replay(state);
    if (chess.isCheckmate()) return othersWin(SEATS, chess.turn(), 'checkmate');
    if (chess.isStalemate()) return allDraw(SEATS, 'stalemate');
    if (chess.isInsufficientMaterial()) return allDraw(SEATS, 'insufficient-material');
    if (chess.isThreefoldRepetition()) return allDraw(SEATS, 'threefold-repetition');
    if (chess.isDrawByFiftyMoves()) return allDraw(SEATS, 'fifty-move-rule');
    return null;
  },

  timeoutResult(state, seat: Seat) {
    // FIDE rule: running out of time is a loss, unless the opponent has no way to checkmate.
    const opponent = seat === 'w' ? 'b' : 'w';
    return canMate(replay(state), opponent) ? othersWin(SEATS, seat, 'timeout') : allDraw(SEATS, 'timeout-vs-insufficient-material');
  },

  view(state) {
    const chess = replay(state);
    const last = state.moves.at(-1);
    return {
      fen: state.fen,
      turn: chess.turn(),
      check: chess.isCheck(),
      san: state.san,
      /** Every legal move for the side to move (empty once the game is over), for move hints. */
      legalMoves: chess.isGameOver() ? [] : chess.moves({ verbose: true }).map((m) => ({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) })),
      ...(last ? { lastMove: { from: last.slice(0, 2), to: last.slice(2, 4) } } : {}),
    };
  },
};
