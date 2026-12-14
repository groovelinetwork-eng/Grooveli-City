import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { GameComingSoon } from '@/components/games/games-catalogue';
import { MoversEntry } from '@/components/games/movers/movers-entry';
import { MultiplayerEntry } from '@/components/games/multiplayer/multiplayer-entry';
import { GAME_COPY, gameIdFromSlug } from '@/lib/games/catalogue';

type Params = { params: Promise<{ gameSlug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const gameId = gameIdFromSlug((await params).gameSlug);
  return { title: gameId ? `${GAME_COPY[gameId].name} · Grooveli Games` : 'Grooveli Games' };
}

/** /games/{slug}: unknown slugs are a 404; known games without a web board say so. */
export default async function GamePage({ params }: Params) {
  const gameId = gameIdFromSlug((await params).gameSlug);
  if (!gameId) notFound();
  if (gameId === 'puzzle') return <MoversEntry />;
  if (gameId === 'chess' || gameId === 'checkers' || gameId === 'ludo') return <MultiplayerEntry gameId={gameId} />;
  return <GameComingSoon gameId={gameId} />;
}
