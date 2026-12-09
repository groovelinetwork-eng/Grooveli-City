import type { ZodType } from 'zod';

/**
 * The shape every game plugs into. The play service handles sessions,
 * turns, clocks, saving moves, resigning, draws and results; an engine only
 * knows its game's rules. Engines are pure: same state + move → same result,
 * with randomness (dice, seat order) passed in, never taken from globals.
 */

/** A seat at the table, e.g. "w"/"b" in chess, "red"/"green"… in Ludo. */
export type Seat = string;
export type SeatOutcome = 'win' | 'loss' | 'draw';

export interface EngineResult {
  outcomes: Record<Seat, SeatOutcome>;
  /** Machine-readable reason, e.g. "checkmate", "stalemate", "threefold-repetition". */
  reason: string;
}

export interface Applied<S> {
  state: S;
  /** What gets saved in the move log and sent to players (e.g. { from, to, san }). */
  record: Record<string, unknown>;
}

export interface GameEngine<S = unknown, M = unknown> {
  /** Seats in order; players fill them in seat order after a random shuffle. */
  readonly seats: readonly Seat[];
  /** Validates the raw move a client sends. */
  readonly moveSchema: ZodType<M>;
  /** Whether players may offer and accept draws. */
  readonly drawsAllowed: boolean;
  /** Seats used for a given number of players (e.g. Ludo with 2 players uses opposite colours). Defaults to `seats`. */
  seatsFor?(playerCount: number): readonly Seat[];
  /** Fewest players a game can start with (e.g. Ludo: 2). Defaults to the number of seats. */
  readonly minPlayers?: number;
  /** Starting position for the seats in play. */
  start(random: () => number, seats: readonly Seat[]): S;
  /** Seats allowed to act now (usually one). */
  toMove(state: S): Seat[];
  /** Applies a move for a seat. Throws IllegalMoveError when it isn't allowed. */
  apply(state: S, seat: Seat, move: M, random: () => number): Applied<S>;
  /** The result once the game has ended by its own rules, else null. */
  result(state: S): EngineResult | null;
  /** Result when `seat` runs out of time (e.g. chess: a draw if the opponent can't checkmate). */
  timeoutResult(state: S, seat: Seat): EngineResult;
  /** What players see. Must not reveal hidden information. */
  view(state: S): Record<string, unknown>;
  /**
   * For games of 3+ players: takes a seat out (resigned, timed out or left) while the
   * others play on. `result()` then decides whether the game is over. Without this,
   * a player leaving ends the game for everyone.
   */
  eliminate?(state: S, seat: Seat): S;
}

export class IllegalMoveError extends Error {}

/** Everyone except `loser` wins (used for resign, timeout and abandon in most games). */
export function othersWin(seats: readonly Seat[], loser: Seat, reason: string): EngineResult {
  return { outcomes: Object.fromEntries(seats.map((s) => [s, s === loser ? 'loss' : 'win'])), reason };
}

export function allDraw(seats: readonly Seat[], reason: string): EngineResult {
  return { outcomes: Object.fromEntries(seats.map((s) => [s, 'draw'])), reason };
}
