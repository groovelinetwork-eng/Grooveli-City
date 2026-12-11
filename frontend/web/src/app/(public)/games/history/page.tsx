import type { Metadata } from 'next';
import { GameHistoryPage } from '@/components/games/hub/game-history';

export const metadata: Metadata = { title: 'Game history · Grooveli Games' };

export default function GameHistoryRoute() {
  return <GameHistoryPage />;
}
