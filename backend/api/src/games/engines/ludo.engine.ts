import { z } from 'zod';
import { Applied, EngineResult, GameEngine, IllegalMoveError, Seat } from './engine';

/**
 * Ludo, our own rules engine (no third-party code). 2–4 players; the server rolls the dice.
 *
 * Board: a 52-square loop. Each colour enters at its own start square
 * (red 0, green 13, yellow 26, blue 39, clockwise), goes once round the loop
 * (squares 0–50 counted from its start), then up its own 5-square home column
 * to home (57th step).
 *
 * Rules:
 * - A turn is: roll, then move one token by the roll. If no token can move, the turn passes.
 * - A 6 is needed to bring a token out of the yard onto the start square.
 * - Home needs an exact roll.
 * - Landing on an opponent's token sends it back to its yard, except on safe squares
 *   (the four start squares and the four star squares), where tokens share.
 * - A 6, a capture or reaching home gives another roll. A third 6 in a row ends the turn.
 * - The first player to bring all four tokens home wins; everyone else loses.
 * - 2 players use opposite colours (red, yellow); 3 players use red, green, yellow.
 */

export const LUDO_COLOURS = ['red', 'green', 'yellow', 'blue'] as const;
export type Colour = (typeof LUDO_COLOURS)[number];
const START: Record<string, number> = { red: 0, green: 13, yellow: 26, blue: 39 };
/** Start squares plus star squares, as positions on the loop. */
export const SAFE_SQUARES = [0, 8, 13, 21, 26, 34, 39, 47];
export const YARD = -1;
const LAST_LOOP = 50; // last square of the loop before the home column
export const HOME = 56;

export interface LudoState {
  /** Colours in play, in turn order. */
  seats: Seat[];
  /** colour → its four tokens: -1 yard, 0–50 steps round the loop, 51–55 home column, 56 home. */
  tokens: Record<Seat, number[]>;
  /** Index into `seats` of whose turn it is. */
  turn: number;
  /** The roll waiting to be used, or null when the player must roll. */
  dice: number | null;
  /** 6s rolled in a row this turn. */
  sixes: number;
  /** Colours taken out (resigned, timed out, left). */
  out: Seat[];
  last: { seat: Seat; roll?: number; token?: number; from?: number; to?: number; captured?: { seat: Seat; token: number }[]; passed?: string } | null;
}

export const LudoMove = z.discriminatedUnion('action', [
  z.object({ action: z.literal('roll') }).strict(),
  z.object({ action: z.literal('move'), token: z.number().int().min(0).max(3) }).strict(),
]);
export type LudoMove = z.infer<typeof LudoMove>;

/** Loop square (0–51) of a token `pos` steps from `seat`'s start, or null when off the loop. */
export function squareOf(seat: Seat, pos: number): number | null {
  return pos >= 0 && pos <= LAST_LOOP ? (START[seat]! + pos) % 52 : null;
}

function canMove(pos: number, roll: number): boolean {
  if (pos === YARD) return roll === 6;
  return pos !== HOME && pos + roll <= HOME;
}

export function movableTokens(state: LudoState): number[] {
  if (state.dice === null) return [];
  const seat = state.seats[state.turn]!;
  return state.tokens[seat]!.flatMap((pos, i) => (canMove(pos, state.dice!) ? [i] : []));
}

function nextTurn(state: LudoState): number {
  for (let i = 1; i <= state.seats.length; i++) {
    const idx = (state.turn + i) % state.seats.length;
    if (!state.out.includes(state.seats[idx]!)) return idx;
  }
  return state.turn;
}

const allHome = (state: LudoState, seat: Seat) => state.tokens[seat]!.every((p) => p === HOME);

function ludoResult(state: LudoState): EngineResult | null {
  const winner = state.seats.find((s) => !state.out.includes(s) && allHome(state, s));
  const left = state.seats.filter((s) => !state.out.includes(s));
  const champion = winner ?? (left.length === 1 ? left[0] : undefined);
  if (!champion) return null;
  return {
    outcomes: Object.fromEntries(state.seats.map((s) => [s, s === champion ? 'win' : 'loss'])),
    reason: winner ? 'all-tokens-home' : 'last-player-standing',
  };
}

export const ludoEngine: GameEngine<LudoState, LudoMove> = {
  seats: LUDO_COLOURS,
  minPlayers: 2,
  moveSchema: LudoMove,
  drawsAllowed: false,

  seatsFor(n) {
    return n <= 2 ? ['red', 'yellow'] : n === 3 ? ['red', 'green', 'yellow'] : LUDO_COLOURS;
  },

  start(_random, seats) {
    return {
      seats: [...seats],
      tokens: Object.fromEntries(seats.map((s) => [s, [YARD, YARD, YARD, YARD]])),
      turn: 0,
      dice: null,
      sixes: 0,
      out: [],
      last: null,
    };
  },

  toMove(state) {
    return ludoResult(state) ? [] : [state.seats[state.turn]!];
  },

  apply(state, seat, move, random): Applied<LudoState> {
    if (state.seats[state.turn] !== seat) throw new IllegalMoveError('Not your turn');

    if (move.action === 'roll') {
      if (state.dice !== null) throw new IllegalMoveError('Move a token with your roll first');
      const roll = 1 + Math.floor(random() * 6);
      const sixes = roll === 6 ? state.sixes + 1 : 0;
      if (sixes === 3) {
        const next = { ...state, dice: null, sixes: 0, turn: nextTurn(state), last: { seat, roll, passed: 'three-sixes' } };
        return { state: next, record: { action: 'roll', roll, passed: 'three-sixes' } };
      }
      const rolled = { ...state, dice: roll, sixes };
      if (movableTokens(rolled).length === 0) {
        // No move: a 6 still earns another roll; otherwise the turn passes.
        const next = roll === 6
          ? { ...state, dice: null, sixes, last: { seat, roll, passed: 'no-move' } }
          : { ...state, dice: null, sixes: 0, turn: nextTurn(state), last: { seat, roll, passed: 'no-move' } };
        return { state: next, record: { action: 'roll', roll, passed: 'no-move' } };
      }
      return { state: { ...rolled, last: { seat, roll } }, record: { action: 'roll', roll } };
    }

    if (state.dice === null) throw new IllegalMoveError('Roll the dice first');
    const roll = state.dice;
    const from = state.tokens[seat]![move.token]!;
    if (!canMove(from, roll)) {
      throw new IllegalMoveError(from === YARD ? 'A token needs a 6 to leave the yard' : from === HOME ? 'That token is already home' : 'That move overshoots home: it needs an exact roll');
    }
    const to = from === YARD ? 0 : from + roll;
    const tokens = Object.fromEntries(Object.entries(state.tokens).map(([s, t]) => [s, [...t]]));
    tokens[seat]![move.token] = to;

    const captured: { seat: Seat; token: number }[] = [];
    const square = squareOf(seat, to);
    if (square !== null && !SAFE_SQUARES.includes(square)) {
      for (const other of state.seats) {
        if (other === seat || state.out.includes(other)) continue;
        tokens[other]!.forEach((pos, i) => {
          if (squareOf(other, pos) === square) {
            tokens[other]![i] = YARD;
            captured.push({ seat: other, token: i });
          }
        });
      }
    }

    const again = roll === 6 || captured.length > 0 || to === HOME;
    const next: LudoState = {
      ...state,
      tokens,
      dice: null,
      sixes: again ? state.sixes : 0,
      turn: again ? state.turn : nextTurn(state),
      last: { seat, roll, token: move.token, from, to, ...(captured.length ? { captured } : {}) },
    };
    if (allHome(next, seat)) next.turn = state.turn; // game over; keep the winner as last to move
    return { state: next, record: { action: 'move', roll, token: move.token, from, to, ...(captured.length ? { captured } : {}), ...(to === HOME ? { home: true } : {}) } };
  },

  result: ludoResult,

  timeoutResult(state, seat) {
    // Two players left: the other one wins.
    return { outcomes: Object.fromEntries(state.seats.map((s) => [s, s === seat || state.out.includes(s) ? 'loss' : 'win'])), reason: 'timeout' };
  },

  eliminate(state, seat) {
    if (state.out.includes(seat)) return state;
    const out = [...state.out, seat];
    const tokens = { ...state.tokens, [seat]: [YARD, YARD, YARD, YARD] };
    const wasTurn = state.seats[state.turn] === seat;
    const next = { ...state, out, tokens };
    return wasTurn ? { ...next, dice: null, sixes: 0, turn: nextTurn(next) } : next;
  },

  view(state) {
    return {
      colours: state.seats,
      turn: ludoResult(state) ? null : state.seats[state.turn],
      dice: state.dice,
      tokens: state.tokens,
      /** Loop square of every token on the loop (null when in the yard, home column or home), for drawing the board. */
      squares: Object.fromEntries(Object.entries(state.tokens).map(([s, t]) => [s, t.map((p) => squareOf(s, p))])),
      movableTokens: movableTokens(state),
      sixesInARow: state.sixes,
      outColours: state.out,
      last: state.last,
      board: { loop: 52, homeColumn: 5, home: HOME, startSquares: START, safeSquares: SAFE_SQUARES },
    };
  },
};
