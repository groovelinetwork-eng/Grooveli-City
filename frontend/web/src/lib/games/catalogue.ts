/**
 * Grooveli Games on the web: URL slugs, catalogue copy and which games have a
 * web gameplay screen in this build. Availability is never decided here: the
 * platform's GET /games catalogue decides (resolveGameAvailability).
 */
import { GAME_WEB_SLUGS } from '@grooveli/frontend-domain';
import { GAME_IDS, GAME_NAMES, type GameId } from '@grooveli/frontend-domain/api';

/** Public URL slug per game (/games/{slug}); shared with the city's links. */
export const GAME_SLUGS: Record<GameId, string> = GAME_WEB_SLUGS;

/** Game for a URL slug, or null for an unknown slug. */
export function gameIdFromSlug(slug: unknown): GameId | null {
  if (typeof slug !== 'string') return null;
  return GAME_IDS.find((id) => GAME_SLUGS[id] === slug) ?? null;
}

export const gamePath = (gameId: GameId) => `/games/${GAME_SLUGS[gameId]}`;
export const gamePlayPath = (gameId: GameId, sessionId: string) => `${gamePath(gameId)}/play/${encodeURIComponent(sessionId)}`;

/**
 * Games with a finished web gameplay screen. Others keep their catalogue card
 * but say their board is still being built, even when the platform has them on.
 */
export const WEB_PLAYABLE_GAMES: readonly GameId[] = ['puzzle', 'chess', 'checkers', 'ludo'];
export const hasWebGameplay = (id: GameId) => WEB_PLAYABLE_GAMES.includes(id);

export interface GameCopy {
  name: string;
  tagline: string;
  players: string;
}

export const GAME_COPY: Record<GameId, GameCopy> = {
  puzzle: { name: GAME_NAMES.puzzle, tagline: 'Push every crate onto a delivery spot across six warehouse levels.', players: 'Single player' },
  chess: { name: GAME_NAMES.chess, tagline: 'The classic strategy game, refereed by the Grooveli server.', players: '2 players' },
  checkers: { name: GAME_NAMES.checkers, tagline: 'Draughts on the 10×10 international board (not 8×8 American Checkers).', players: '2 players' },
  ludo: { name: GAME_NAMES.ludo, tagline: 'Race your four tokens home. The server rolls every die.', players: '2–4 players' },
  pool: { name: GAME_NAMES.pool, tagline: 'Pool is planned for a later release.', players: '2 players' },
};

/** Kind of game, for the Hub cards. */
export const GAME_CATEGORY: Record<GameId, string> = {
  puzzle: 'Puzzle',
  chess: 'Strategy',
  checkers: 'Strategy',
  ludo: 'Board race',
  pool: 'Table game',
};
