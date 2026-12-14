import type { Metadata } from 'next';
import { GamesHub } from '@/components/games/hub/games-hub';

export const metadata: Metadata = { title: 'Grooveli Games' };

/** The Games Hub: catalogue, Continue playing, invitations, history and the way back to the city. */
export default function GamesPage() {
  return <GamesHub />;
}
