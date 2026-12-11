'use client';

/**
 * Grooveli Games Arena frame for every /games route: the games navigation
 * (a sidebar on wide screens, one scrollable row above the page on narrow
 * ones; the same links either way) beside the page. It scopes the arena's
 * dark theme to the games experience only and renders the shared SVG paints
 * once.
 *
 * The Invitations count reuses the cached invitations query the Hub already
 * uses (API mode, signed in); it never polls in the background and simply
 * disappears if the list can't be loaded. No game, session or invitation is
 * created or changed here.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { GameId } from '@grooveli/frontend-domain/api';
import { ArenaDefs } from '@/components/games/arena/arena-defs';
import { ArenaIcon, GAME_ICON, type ArenaIconName } from '@/components/games/arena/arena-icons';
import { useCityHref } from '@/lib/city-link';
import { GAME_COPY, gamePath } from '@/lib/games/catalogue';
import { useGameInvitations } from '@/lib/games/hooks';

const GAME_ITEMS: readonly GameId[] = ['puzzle', 'chess', 'checkers', 'ludo', 'pool'];

function NavLink({ href, icon, label, current, extra }: { href: string; icon: ArenaIconName; label: string; current: boolean; extra?: ReactNode }) {
  return (
    <li>
      <Link href={href} className={`arena-nav-link${current ? ' is-current' : ''}`} aria-current={current ? 'page' : undefined}>
        <ArenaIcon name={icon} />
        <span className="arena-nav-label">{label}</span>
        {extra}
      </Link>
    </li>
  );
}

function InvitationCount() {
  const q = useGameInvitations();
  const n = q.isSuccess ? (q.data?.length ?? 0) : 0;
  if (!n) return null;
  return (
    <span className="arena-nav-count" data-testid="arena-invitation-count">
      {n}
      <span className="sr-only"> pending</span>
    </span>
  );
}

export function ArenaNav() {
  const pathname = usePathname() ?? '/games';
  const cityHref = useCityHref({ district: 'plaza' });
  const at = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  return (
    <nav className="arena-nav" aria-label="Games Arena">
      <p className="arena-nav-brand" aria-hidden="true">
        <ArenaIcon name="hub" />
        Games Arena
      </p>
      <ul className="arena-nav-list">
        <NavLink href="/games" icon="hub" label="Games Hub" current={pathname === '/games'} />
      </ul>
      <ul className="arena-nav-list">
        {GAME_ITEMS.map((id) => (
          <NavLink
            key={id}
            href={gamePath(id)}
            icon={GAME_ICON[id]}
            label={GAME_COPY[id].name}
            current={at(gamePath(id))}
            extra={id === 'pool' ? <span className="arena-nav-tag">Soon</span> : undefined}
          />
        ))}
      </ul>
      <ul className="arena-nav-list">
        <NavLink href="/games#continue-playing" icon="my-games" label="My Games" current={false} />
        <NavLink href="/games/invitations" icon="invitations" label="Invitations" current={at('/games/invitations')} extra={<InvitationCount />} />
        <NavLink href="/games/history" icon="history" label="Game History" current={at('/games/history')} />
      </ul>
      <ul className="arena-nav-list">
        <li>
          <a href={cityHref} className="arena-nav-link is-city">
            <ArenaIcon name="city" />
            <span className="arena-nav-label">Return to City</span>
          </a>
        </li>
      </ul>
    </nav>
  );
}

export function ArenaShell({ children }: { children: ReactNode }) {
  return (
    <div className="arena">
      <ArenaDefs />
      <ArenaNav />
      <div className="arena-main">{children}</div>
    </div>
  );
}
