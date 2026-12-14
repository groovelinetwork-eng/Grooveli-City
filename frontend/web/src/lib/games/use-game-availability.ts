'use client';

/**
 * One availability answer per game for web pages: the platform catalogue
 * (GET /games) decides whether a game is on, then a signed-in account is
 * needed to play. Mock mode never pretends a game can be played.
 */
import { resolveGameAvailability, type GameAvailability, type GameAvailabilityInput, type GameId } from '@grooveli/frontend-domain/api';
import { useGamesCatalogue } from '@/lib/api/hooks';
import { useOptionalAuth } from '@/lib/auth/api-auth';
import { config } from '@/lib/config';

export function useGamesAvailability() {
  const catalogue = useGamesCatalogue();
  const auth = useOptionalAuth();
  const status = auth?.status;
  const signedIn = status === 'authenticated' ? true : status === 'anonymous' || status === 'expired' ? false : null;
  const input: GameAvailabilityInput['catalogue'] =
    catalogue.data ? { status: 'success', games: catalogue.data } : catalogue.isError ? { status: 'error' } : { status: 'pending' };
  const availability = (gameId: GameId): GameAvailability => resolveGameAvailability({ gameId, dataMode: config.dataMode, catalogue: input, signedIn });
  return {
    availability,
    /** The session check itself failed (network or server); availability waits for it. */
    authProblem: status === 'unavailable' || status === 'error',
    retryAuth: () => void auth?.refresh(),
    retryCatalogue: () => void catalogue.refetch(),
    catalogueFetching: catalogue.isFetching,
  };
}
