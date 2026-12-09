import type { GameId } from '../games.service';
import { chessEngine } from './chess.engine';
import { draughtsEngine } from './draughts.engine';
import { ludoEngine } from './ludo.engine';
import { puzzleEngine } from './puzzle.engine';
import type { GameEngine } from './engine';

/** Engines that exist so far. Games without one can't be played yet. */
export const ENGINES: Partial<Record<GameId, GameEngine<any, any>>> = { // eslint-disable-line @typescript-eslint/no-explicit-any
  chess: chessEngine,
  checkers: draughtsEngine,
  ludo: ludoEngine,
  puzzle: puzzleEngine,
};

/** Default clocks per game: initial seconds per player, plus seconds added after each move. */
export const DEFAULT_TIME_CONTROL: Partial<Record<GameId, { initialSeconds: number; incrementSeconds: number }>> = {
  chess: { initialSeconds: 600, incrementSeconds: 0 },
  checkers: { initialSeconds: 600, incrementSeconds: 0 },
  // Each roll and each move adds 5 s, so slow dice luck doesn't eat the clock.
  ludo: { initialSeconds: 300, incrementSeconds: 5 },
  // The puzzle has no clock.
};
