/**
 * Line icons for the Grooveli Games Arena navigation and headers. Original
 * 24 × 24 stroke drawings (currentColor), decorative only: every use sits next
 * to a text label.
 */
import type { ReactNode } from 'react';
import type { GameId } from '@grooveli/frontend-domain/api';

export type ArenaIconName = 'hub' | 'movers' | 'chess' | 'draughts' | 'ludo' | 'pool' | 'my-games' | 'invitations' | 'history' | 'city' | 'friends' | 'play';

const PATHS: Record<ArenaIconName, ReactNode> = {
  hub: (
    <>
      <path d="M6.5 8h11a3.5 3.5 0 0 1 3.4 4.3l-1.1 4.6a2.4 2.4 0 0 1-4.1 1.1L13.6 16h-3.2l-2.1 2a2.4 2.4 0 0 1-4.1-1.1l-1.1-4.6A3.5 3.5 0 0 1 6.5 8Z" />
      <path d="M7.5 11v3M6 12.5h3M15.5 12h.01M17.5 13.5h.01" />
    </>
  ),
  movers: (
    <>
      <path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5Z" />
      <path d="M4 8.5 12 13l8-4.5M12 13v7M8 6.3l8 4.4" />
    </>
  ),
  chess: (
    <>
      <path d="M9 20h6M8 17h8l-1-2.5H9Z" />
      <path d="M10 14.5 9.6 10h4.8l-.4 4.5M9 10h6M12 4v4M10.5 5.5h3" />
    </>
  ),
  draughts: (
    <>
      <ellipse cx="12" cy="8" rx="7" ry="2.6" />
      <path d="M5 8v3c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V8M5 11v3c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6v-3M5 14v2.5c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V14" />
    </>
  ),
  ludo: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" strokeWidth="2.6" />
    </>
  ),
  pool: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.4" />
      <path d="M11.2 11.2h1.6M11.2 12.8h1.6" />
    </>
  ),
  'my-games': (
    <>
      <path d="m12 4 8 4-8 4-8-4Z" />
      <path d="m4 12 8 4 8-4M4 16l8 4 8-4" />
    </>
  ),
  invitations: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  history: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4.2l2.8 1.8" />
    </>
  ),
  city: (
    <>
      <path d="M3.5 20h17M5 20V9h5v11M10 20V5h6v15M16 20v-8h3.5v8" />
      <path d="M7 12h1M7 15h1M12.5 8h1M12.5 11h1M12.5 14h1" />
    </>
  ),
  friends: (
    <>
      <circle cx="9" cy="9" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 7.5v5M13.5 10h5" />
    </>
  ),
  play: <path d="M8 5.5v13l10-6.5Z" />,
};

/** Icon for each game, shared by the navigation and the game banners. */
export const GAME_ICON: Record<GameId, ArenaIconName> = { puzzle: 'movers', chess: 'chess', checkers: 'draughts', ludo: 'ludo', pool: 'pool' };

export function ArenaIcon({ name, className }: { name: ArenaIconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`arena-icon${className ? ` ${className}` : ''}`} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name]}
    </svg>
  );
}
