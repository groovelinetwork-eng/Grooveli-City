'use client';

/**
 * Shared gameplay frame for every web game: a banner (title, the game's
 * artwork and a live status), navigation back to the game page, the Hub and
 * the city, notices, the play area, a controls area, a game-specific info
 * panel, an announcer for assistive technology, and a slot for results. It
 * knows nothing about any game's rules.
 *
 * Layout: wide screens put the board beside a side column (controls above
 * info); narrow screens stack board → controls → info so touch controls sit
 * right under the board. The Games Arena sidebar is the layout's, not this
 * frame's.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { GameId } from '@grooveli/frontend-domain/api';
import { GameCover } from '@/components/games/arena/arena-art';
import { ArenaIcon, GAME_ICON } from '@/components/games/arena/arena-icons';
import { useCityHref } from '@/lib/city-link';

export interface GameShellProps {
  title: string;
  /** Which game, for the banner artwork and icon. */
  gameId?: GameId;
  /** Short line under the title (level name, mode…). */
  subtitle?: ReactNode;
  /** The game's own page (instructions and starting a game). */
  gameHref: string;
  /** Compact always-visible status (counters, session state). */
  statusBar?: ReactNode;
  /** Messages about the last action or the connection, shown above the board. */
  notices?: ReactNode;
  board: ReactNode;
  controls?: ReactNode;
  info?: ReactNode;
  /** Replaces board and controls when the game has a result to show. */
  result?: ReactNode;
  /** Polite live text (last move, level changes). */
  announcement?: string;
}

export function GameNav({ gameHref, gameLabel }: { gameHref?: string; gameLabel?: string }) {
  const cityHref = useCityHref();
  return (
    <nav aria-label="Games" className="game-nav small">
      <Link href="/games">All games</Link>
      {gameHref ? (
        <>
          <span aria-hidden="true">/</span>
          <Link href={gameHref}>{gameLabel ?? 'Game page'}</Link>
        </>
      ) : null}
      <span className="game-nav-spacer" />
      <a href={cityHref}>Back to the city</a>
    </nav>
  );
}

/**
 * The arena banner at the top of a game page: icon, title (the page's h1),
 * a subtitle and an optional status, over the game's cover art. The art is
 * decorative and faded behind the text, so it never competes with it.
 */
export function GameBanner({ gameId, title, subtitle, aside, size = 'regular' }: { gameId?: GameId; title: ReactNode; subtitle?: ReactNode; aside?: ReactNode; size?: 'regular' | 'compact' }) {
  return (
    <header className={`arena-banner is-${size}${gameId ? ` is-${gameId}` : ''}`}>
      {gameId ? (
        <div className="arena-banner-art" aria-hidden="true">
          <GameCover gameId={gameId} />
        </div>
      ) : null}
      <div className="arena-banner-text">
        {gameId ? (
          <span className="arena-banner-icon" aria-hidden="true">
            <ArenaIcon name={GAME_ICON[gameId]} />
          </span>
        ) : null}
        <div className="arena-banner-titles">
          <h1>{title}</h1>
          {subtitle ? <p className="arena-banner-sub">{subtitle}</p> : null}
        </div>
      </div>
      {aside ? <div className="arena-banner-aside game-status-bar">{aside}</div> : null}
    </header>
  );
}

export function GameShell({ title, gameId, subtitle, gameHref, statusBar, notices, board, controls, info, result, announcement }: GameShellProps) {
  return (
    <div className="container section game-page arena-game">
      <GameNav gameHref={gameHref} gameLabel={`About ${title}`} />
      <GameBanner gameId={gameId} title={title} subtitle={subtitle} aside={statusBar} />
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement ?? ''}
      </p>
      {notices ? <div className="game-notices">{notices}</div> : null}
      {result ? (
        <div className="game-result">{result}</div>
      ) : (
        <div className="game-shell">
          <section className="game-shell-board" aria-label="Game board">
            {board}
          </section>
          {controls ? (
            <section className="game-shell-controls" aria-label="Controls">
              {controls}
            </section>
          ) : null}
          {info ? (
            <aside className="game-shell-info" aria-label="Game information">
              {info}
            </aside>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Frame for states before there is a game to show (loading, errors, sign-in, waiting). */
export function GameStateFrame({ title, gameId, gameHref, children }: { title: string; gameId?: GameId; gameHref?: string; children: ReactNode }) {
  return (
    <div className="container section game-page arena-state">
      <GameNav gameHref={gameHref} gameLabel={`About ${title}`} />
      <GameBanner gameId={gameId} title={title} size="compact" />
      <div className="stack arena-state-body">{children}</div>
    </div>
  );
}
