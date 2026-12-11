import './games.css';
import { ArenaShell } from '@/components/games/arena/arena-shell';

/**
 * Every /games route (Hub, game pages, play, invitations, history) shares the
 * Grooveli Games Arena frame and its stylesheet. The rest of the site keeps
 * its own look and never loads the games styles.
 */
export default function GamesLayout({ children }: { children: React.ReactNode }) {
  return <ArenaShell>{children}</ArenaShell>;
}
