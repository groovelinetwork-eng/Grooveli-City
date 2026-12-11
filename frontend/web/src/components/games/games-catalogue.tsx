'use client';

/**
 * Grooveli Games catalogue cards (web). Every game is listed with the
 * platform's availability (GET /games via useGamesAvailability); only games
 * with a finished web board link to a game page. Nothing here enables a game
 * the platform has switched off, and Pool stays "Coming soon".
 */
import Link from 'next/link';
import { GAME_AVAILABILITY_COPY, GAME_IDS, type GameAvailability, type GameId } from '@grooveli/frontend-domain/api';
import { Badge, LinkButton } from '@/components/ui/primitives';
import { ArenaIcon } from '@/components/games/arena/arena-icons';
import { GameStateFrame } from '@/components/games/game-shell';
import { GameCardArt } from '@/components/games/hub/hub-art';
import { GAME_CATEGORY, GAME_COPY, gamePath, hasWebGameplay } from '@/lib/games/catalogue';
import { useGamesAvailability } from '@/lib/games/use-game-availability';

type Tone = 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'mock';

export function statusFor(id: GameId, a: GameAvailability): { label: string; tone: Tone } {
  if (id === 'pool') return { label: 'Coming soon', tone: 'default' };
  if (!hasWebGameplay(id)) return { label: 'Web board coming later', tone: 'default' };
  switch (a.kind) {
    case 'available':
      return { label: GAME_AVAILABILITY_COPY.available, tone: 'success' };
    case 'sign-in-required':
      return { label: GAME_AVAILABILITY_COPY['sign-in-required'], tone: 'primary' };
    case 'disabled':
      return { label: a.reason === 'maintenance' ? 'Maintenance' : 'Coming soon', tone: 'warning' };
    case 'mock-mode':
      return { label: 'Needs the live service', tone: 'mock' };
    case 'service-unavailable':
      return { label: 'Unavailable right now', tone: 'danger' };
    default:
      return { label: GAME_AVAILABILITY_COPY[a.kind], tone: 'default' };
  }
}

function CardAction({ id, a }: { id: GameId; a: GameAvailability }) {
  const name = GAME_COPY[id].name;
  if (!hasWebGameplay(id)) return null;
  if (a.kind === 'available')
    return (
      <LinkButton href={gamePath(id)} variant="primary" size="sm" block aria-label={`Play ${name}`} data-testid={`play-${id}`}>
        Play
        <span className="hub-card-arrow" aria-hidden="true">
          →
        </span>
      </LinkButton>
    );
  if (a.kind === 'sign-in-required')
    return (
      <LinkButton href={`/login?next=${encodeURIComponent(gamePath(id))}`} size="sm" block aria-label={`Sign in to play ${name}`}>
        Sign in
      </LinkButton>
    );
  return (
    <LinkButton href={gamePath(id)} size="sm" variant="ghost" block aria-label={`About ${name}`}>
      About
    </LinkButton>
  );
}

export function GamesCatalogue() {
  const { availability } = useGamesAvailability();
  return (
    <ul className="games-grid hub-cards" aria-label="Games">
      {GAME_IDS.map((id) => {
        const copy = GAME_COPY[id];
        const a = availability(id);
        const status = statusFor(id, a);
        const linked = hasWebGameplay(id);
        const message = a.kind === 'disabled' ? a.message : undefined;
        const badge = (
          <Badge tone={status.tone}>
            <span className="hub-card-dot" aria-hidden="true" />
            {status.label}
          </Badge>
        );
        return (
          <li key={id} className={`card games-card hub-card is-${id}${linked ? ' card-interactive' : ' is-soon'}${a.kind === 'available' && linked ? ' is-available' : ''}`} data-testid={`game-card-${id}`}>
            <GameCardArt gameId={id} />
            <div className="hub-card-body">
              <h3 className="games-card-title">{linked ? <Link href={gamePath(id)}>{copy.name}</Link> : copy.name}</h3>
              <p className="hub-card-meta small">
                <ArenaIcon name="friends" />
                <span>
                  {copy.players} · {GAME_CATEGORY[id]}
                </span>
              </p>
              {linked ? <div className="hub-card-status">{badge}</div> : null}
              <p className="small hub-card-tagline">{copy.tagline}</p>
              {message ? <p className="small muted">{message}</p> : null}
              <div className="hub-card-actions">{linked ? <CardAction id={id} a={a} /> : <div className="hub-card-soon">{badge}</div>}</div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Known games without a web board in this build (and Pool, which has no engine). */
export function GameComingSoon({ gameId }: { gameId: GameId }) {
  const copy = GAME_COPY[gameId];
  return (
    <GameStateFrame title={copy.name} gameId={gameId}>
      <p className="muted">{copy.tagline}</p>
      <div className="notice notice-info" role="note">
        <div>
          {gameId === 'pool'
            ? 'Pool is coming soon. There is nothing to play yet.'
            : `The ${copy.name} board for the Grooveli website is still being built, so this game can't be played here yet.`}{' '}
          <Link href="/games">See all games</Link>.
        </div>
      </div>
    </GameStateFrame>
  );
}
