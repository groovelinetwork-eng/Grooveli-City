import { z } from 'zod';
import { allDraw, Applied, EngineResult, GameEngine, IllegalMoveError, othersWin, Seat } from './engine';

/**
 * International draughts (10×10, FMJD rules), with the rules enforced by
 * draughts.js (MPL-2.0, vendored in ./vendor with its licence).
 *
 * Squares are numbered 1–50 (the standard board numbering): black starts on
 * 1–20, white on 31–50, and white moves first. Seats: "w" (white) and "b" (black).
 *
 * Enforced: captures are compulsory, the route taking the most pieces must be
 * played, men capture backwards, kings fly, a man that only passes through the
 * last row during a capture is not crowned.
 * Draws: lone king v lone king, threefold repetition, 25 king-only moves each
 * without a capture or man move, and the 16-move endgame rule.
 */

/* eslint-disable @typescript-eslint/no-require-imports */
interface LibMove { from: number; to: number; takes?: number[]; piece?: string; flags?: string }
interface DraughtsGame {
  moves(): LibMove[];
  move(m: { from: number; to: number; takes?: number[] }): LibMove | false;
  fen(): string;
  turn(): 'w' | 'b';
  gameOver(): boolean;
  insufficient_material(): boolean;
  in_threefold_repetition(): boolean;
  in_twenty_five_move_rule(): boolean;
  in_sixteen_move_rule(): boolean;
}
const { Draughts } = require('./vendor/draughts.js') as { Draughts: new (fen?: string) => DraughtsGame };
/* eslint-enable @typescript-eslint/no-require-imports */

export interface DraughtsPlayed {
  from: number;
  to: number;
  /** Squares of the pieces captured, in the order they were jumped. Empty for a quiet move. */
  takes: number[];
}

export interface DraughtsState {
  /** Every move so far. Replayed to rebuild the game, so repetition draws work. */
  moves: DraughtsPlayed[];
  /** Position in draughts FEN, e.g. "W:W31-50:B1-20". */
  fen: string;
  /** Standard notation for display, e.g. ["32-28", "19-23", "28x19"]. */
  notation: string[];
}

const square = z.number().int().min(1).max(50);
export const DraughtsMove = z
  .object({
    from: square,
    to: square,
    /** Only needed when two capture routes start and end on the same squares: the squares of the pieces to take. */
    takes: z.array(square).max(20).optional(),
  })
  .strict();
export type DraughtsMove = z.infer<typeof DraughtsMove>;

const SEATS = ['w', 'b'] as const;
const sameSet = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).join() === [...b].sort((x, y) => x - y).join();
const notate = (m: DraughtsPlayed) => `${m.from}${m.takes.length ? 'x' : '-'}${m.to}`;

function replay(state: DraughtsState): DraughtsGame {
  const game = new Draughts();
  for (const m of state.moves) {
    if (!game.move({ from: m.from, to: m.to, takes: m.takes })) throw new Error(`Stored draughts move ${notate(m)} no longer replays`);
  }
  return game;
}

function legalMoves(game: DraughtsGame): DraughtsPlayed[] {
  return game.moves().map((m) => ({ from: m.from, to: m.to, takes: m.takes ?? [] }));
}

export const draughtsEngine: GameEngine<DraughtsState, DraughtsMove> = {
  seats: SEATS,
  moveSchema: DraughtsMove,
  drawsAllowed: true,

  start() {
    return { moves: [], fen: new Draughts().fen(), notation: [] };
  },

  toMove(state) {
    return [state.fen.startsWith('B') ? 'b' : 'w'];
  },

  apply(state, seat, move): Applied<DraughtsState> {
    const game = replay(state);
    if (game.turn() !== seat) throw new IllegalMoveError('Not your turn');
    const legal = legalMoves(game);
    let candidates = legal.filter((m) => m.from === move.from && m.to === move.to);
    if (move.takes) candidates = candidates.filter((m) => sameSet(m.takes, move.takes!));
    if (candidates.length === 0) {
      const mustCapture = legal.some((m) => m.takes.length > 0);
      throw new IllegalMoveError(
        mustCapture ? `Illegal move ${move.from}-${move.to}: you must capture, taking as many pieces as possible` : `Illegal move ${move.from}-${move.to}`,
      );
    }
    if (candidates.length > 1) {
      throw new IllegalMoveError(`More than one capture route goes from ${move.from} to ${move.to}; say which pieces to take with "takes"`);
    }
    const chosen = candidates[0];
    if (!game.move({ from: chosen.from, to: chosen.to, takes: chosen.takes })) throw new IllegalMoveError(`Illegal move ${move.from}-${move.to}`);
    const notation = notate(chosen);
    return {
      state: { moves: [...state.moves, chosen], fen: game.fen(), notation: [...state.notation, notation] },
      record: { ...chosen, notation },
    };
  },

  result(state): EngineResult | null {
    const game = replay(state);
    // A player who has no pieces or cannot move loses.
    if (game.gameOver()) return othersWin(SEATS, game.turn(), 'no-moves');
    if (game.insufficient_material()) return allDraw(SEATS, 'insufficient-material');
    if (game.in_threefold_repetition()) return allDraw(SEATS, 'threefold-repetition');
    if (game.in_twenty_five_move_rule()) return allDraw(SEATS, 'twenty-five-move-rule');
    if (game.in_sixteen_move_rule()) return allDraw(SEATS, 'sixteen-move-rule');
    return null;
  },

  timeoutResult(_state, seat: Seat) {
    return othersWin(SEATS, seat, 'timeout');
  },

  view(state) {
    const game = replay(state);
    const last = state.moves.at(-1);
    return {
      fen: state.fen,
      turn: game.turn(),
      notation: state.notation,
      /** Every move the player to move may make now (captures are compulsory, so only those when one exists). */
      legalMoves: game.gameOver() ? [] : legalMoves(game),
      ...(last ? { lastMove: last } : {}),
    };
  },
};
