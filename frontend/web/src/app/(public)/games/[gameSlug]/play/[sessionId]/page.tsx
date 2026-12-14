import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isValidGameId } from '@grooveli/frontend-domain/api';
import { MoversGame } from '@/components/games/movers/movers-game';
import { MatchGame } from '@/components/games/multiplayer/match-game';
import { GAME_COPY, gameIdFromSlug } from '@/lib/games/catalogue';

type Params = { params: Promise<{ gameSlug: string; sessionId: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const gameId = gameIdFromSlug((await params).gameSlug);
  return { title: `${gameId ? GAME_COPY[gameId].name : 'Game'} · Grooveli Games`, robots: { index: false } };
}

/**
 * /games/{slug}/play/{sessionId}. Grooveli Movers, Chess, International
 * Draughts and Ludo have web boards in this build; any other game or a malformed
 * session id is a 404 (no request is made). Whether the session exists and
 * is yours is the backend's decision.
 */
export default async function PlayPage({ params }: Params) {
  const { gameSlug, sessionId } = await params;
  const gameId = gameIdFromSlug(gameSlug);
  if (!isValidGameId(sessionId)) notFound();
  if (gameId === 'puzzle') return <MoversGame sessionId={sessionId} />;
  if (gameId === 'chess' || gameId === 'checkers' || gameId === 'ludo') return <MatchGame gameId={gameId} sessionId={sessionId} />;
  notFound();
}
