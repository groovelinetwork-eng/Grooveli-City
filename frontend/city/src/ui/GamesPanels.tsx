import { useId, type ReactNode } from 'react';
import type { GameId } from '../world/gamesZone';
import { webHref } from '../app/settings';
import { AVAILABILITY_LABEL, GAME_CATALOGUE, GAME_IDS, MODE_LABEL, displayAvailability, isPlayable, type GameAvailability, type GameListing } from '../services/games';
import { Panel, WebLink } from './Panel';

/**
 * Games Zone panels: discovery and navigation only (G06). Each panel
 * describes a game with the platform's real availability and links to the web
 * Games Hub, where games are played, resumed and answered (invitations). The
 * city starts, joins or invites nothing itself and loads no game board; links
 * carry only the game id and the plaza as return context.
 */

function players(id: GameId) {
  const p = GAME_CATALOGUE[id].players;
  return p.min === p.max ? `${p.min} player${p.min > 1 ? 's' : ''}` : `${p.min}–${p.max} players`;
}

export function AvailabilityBadge({ value }: { value: GameAvailability }) {
  return <span className={`game-badge is-${value}`}>{AVAILABILITY_LABEL[value]}</span>;
}

/** `mock`: demonstration data mode. Playable games need the live Grooveli Games service, so nothing can start. */
export type CatalogueStatus = 'loading' | 'error' | 'ready' | 'mock';

/** Web links from the Games Zone, with the plaza as the place to come back to. */
export const gamesHubHref = () => webHref({ type: 'openGames' }, 'plaza');
export const gameHref = (id: GameId) => webHref({ type: 'openGame', gameId: id }, 'plaza');
const MOCK_NOTICE = 'Playable games need the live Grooveli Games service. This preview uses demonstration data, so no game, match or invitation can be started here.';

function CatalogueBadge({ listing, status }: { listing: GameListing | undefined; status: CatalogueStatus }) {
  if (status === 'loading') return <span className="game-badge is-maintenance">Checking availability…</span>;
  if (status === 'error') return <span className="game-badge is-maintenance">Availability unavailable</span>;
  return <AvailabilityBadge value={displayAvailability(listing)} />;
}

/** Small illustrated preview of each game (inline SVG, decorative). */
export function GameArt({ id, size = 'large' }: { id: GameId; size?: 'large' | 'small' }) {
  const accent = GAME_CATALOGUE[id].accent;
  const bg = `game-art-bg-${useId().replace(/:/g, '')}`;
  let body: ReactNode;
  if (id === 'chess' || id === 'checkers') {
    const squares = [];
    for (let r = 0; r < 6; r++) for (let c = 0; c < 8; c++) if ((r + c) % 2) squares.push(<rect key={`${r}-${c}`} x={20 + c * 10} y={6 + r * 10} width={10} height={10} fill="#3b2a55" />);
    body = (
      <>
        <rect x={20} y={6} width={80} height={60} rx={3} fill="#efe6d8" />
        {squares}
        {id === 'chess' ? (
          <>
            <text x={34} y={44} fontSize={30} fill="#111827">
              ♞
            </text>
            <text x={66} y={58} fontSize={28} fill="#f8fafc" stroke="#111827" strokeWidth={0.8}>
              ♚
            </text>
          </>
        ) : (
          [
            [35, 21, '#b91c1c'],
            [55, 21, '#b91c1c'],
            [45, 31, '#b91c1c'],
            [65, 51, '#111827'],
            [85, 51, '#111827'],
            [75, 41, '#111827'],
          ].map(([x, y, f], i) => <circle key={i} cx={x as number} cy={y as number} r={4.2} fill={f as string} stroke="#fff" strokeWidth={0.8} />)
        )}
      </>
    );
  } else if (id === 'ludo') {
    body = (
      <>
        <rect x={30} y={4} width={64} height={64} rx={4} fill="#f8fafc" />
        <rect x={30} y={4} width={26} height={26} fill="#ef4444" />
        <rect x={68} y={4} width={26} height={26} fill="#22c55e" />
        <rect x={30} y={42} width={26} height={26} fill="#3b82f6" />
        <rect x={68} y={42} width={26} height={26} fill="#facc15" />
        <polygon points="56,30 68,30 62,36" fill="#22c55e" />
        <polygon points="56,42 68,42 62,36" fill="#3b82f6" />
        <rect x={98} y={40} width={16} height={16} rx={3} fill="#fff" stroke="#cbd5e1" />
        <circle cx={102.5} cy={44.5} r={1.6} fill="#111827" />
        <circle cx={109.5} cy={51.5} r={1.6} fill="#111827" />
        <circle cx={106} cy={48} r={1.6} fill="#111827" />
      </>
    );
  } else if (id === 'pool') {
    const balls: [number, number, string][] = [
      [70, 36, '#facc15'],
      [76, 32, '#2563eb'],
      [76, 40, '#dc2626'],
      [82, 28, '#7c3aed'],
      [82, 36, '#111827'],
      [82, 44, '#f97316'],
    ];
    body = (
      <>
        <rect x={8} y={8} width={104} height={56} rx={8} fill="#6b3f22" />
        <rect x={15} y={15} width={90} height={42} rx={3} fill="#15803d" />
        {[
          [16, 16],
          [60, 14],
          [104, 16],
          [16, 56],
          [60, 58],
          [104, 56],
        ].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={3.2} fill="#0b0f19" />
        ))}
        <circle cx={38} cy={36} r={3.4} fill="#f8fafc" />
        {balls.map(([x, y, f], i) => (
          <circle key={i} cx={x} cy={y} r={3.4} fill={f} />
        ))}
        <line x1={2} y1={52} x2={33} y2={38} stroke="#d6b88d" strokeWidth={2.4} strokeLinecap="round" />
      </>
    );
  } else {
    body = (
      <>
        <path
          d="M30 14 h18 a6 6 0 1 1 10 0 h18 v18 a6 6 0 1 0 0 10 v18 h-18 a6 6 0 1 1 -10 0 h-18 v-18 a6 6 0 1 0 0 -10 z"
          fill={accent}
          opacity={0.9}
        />
        <path d="M74 20 h16 v14 a5 5 0 1 1 0 8 v14 h-16 v-14 a5 5 0 1 0 0 -8 z" fill="#a78bfa" />
      </>
    );
  }
  return (
    <svg className={`game-art game-art-${size}`} viewBox="0 0 120 72" role="img" aria-label={`${GAME_CATALOGUE[id].title} illustration`} style={{ ['--game-accent' as string]: accent }}>
      <rect width={120} height={72} rx={10} fill={`url(#${bg})`} />
      <defs>
        <linearGradient id={bg} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1b1340" />
          <stop offset="1" stopColor="#0c1834" />
        </linearGradient>
      </defs>
      {body}
    </svg>
  );
}

export function GamePanel({ id, listing, status: catalogueStatus = 'ready', onClose, onAllGames }: { id: GameId; listing: GameListing | undefined; status?: CatalogueStatus; onClose: () => void; onAllGames: () => void }) {
  const g = GAME_CATALOGUE[id];
  const status = displayAvailability(listing);
  const enter = catalogueStatus === 'ready' && isPlayable(listing);
  return (
    <Panel title={g.title} subtitle={<CatalogueBadge listing={listing} status={catalogueStatus} />} onClose={onClose}>
      <div className="game-panel" style={{ ['--game-accent' as string]: g.accent }}>
        <GameArt id={id} />
        <p className="game-tagline">{g.tagline}</p>
        <p>{g.description}</p>
        <dl className="game-facts">
          <div>
            <dt>Players</dt>
            <dd>{players(id)}</dd>
          </div>
          <div>
            <dt>{id === 'pool' ? 'Planned ways to play' : 'Ways to play'}</dt>
            <dd>{g.plannedModes.map((m) => MODE_LABEL[m]).join(' · ')}</dd>
          </div>
        </dl>
        <div className="game-status" role="status">
          {catalogueStatus === 'loading' ? (
            <p>Checking whether {g.title} is available… No game can be entered before availability is confirmed.</p>
          ) : catalogueStatus === 'error' ? (
            <p>The games service could not confirm availability. No game can be entered, and no session or match was created.</p>
          ) : catalogueStatus === 'mock' ? (
            <p>{MOCK_NOTICE}</p>
          ) : enter ? (
            <p>
              <strong>{g.title} is played on Grooveli web.</strong> Start a game, play with friends or carry on where you left off. Your games and results are
              kept with your Grooveli account.
            </p>
          ) : status === 'maintenance' ? (
            <p>
              <strong>{g.title} is temporarily unavailable.</strong> {listing?.message ?? 'Please check back later.'}
            </p>
          ) : (
            <p>
              <strong>{g.title} isn&apos;t playable yet.</strong> {id === 'pool' ? 'Pool is coming soon.' : 'It will open here once the Grooveli Games service switches it on.'} Nothing
              is recorded or matched in the meantime.
            </p>
          )}
        </div>
        {enter ? (
          <WebLink href={gameHref(id)} primary>
            ▶ Play {g.title} on Grooveli web
          </WebLink>
        ) : (
          <button type="button" className="city-btn" aria-disabled="true" disabled>
            ▶ Play — {catalogueStatus === 'ready' ? AVAILABILITY_LABEL[status].toLowerCase() : catalogueStatus === 'mock' ? 'needs the live games service' : 'availability not confirmed'}
          </button>
        )}
        <WebLink href={gamesHubHref()}>Your games and invitations</WebLink>
        <button type="button" className="city-btn" onClick={onAllGames}>
          🎮 All Grooveli games
        </button>
      </div>
    </Panel>
  );
}

export function GamesHubPanel({ listings, status = 'ready', onSelect, onClose }: { listings: GameListing[]; status?: CatalogueStatus; onSelect: (id: GameId) => void; onClose: () => void }) {
  const byId = new Map(listings.map((l) => [l.id, l]));
  return (
    <Panel title="Grooveli Games Hub" subtitle="Play · Relax · Connect" onClose={onClose} wide>
      <p>
        Take a break between career moves: board, table and puzzle games to play on your own or with your connections. Pick a table to see a game; games are
        played, resumed and shared on Grooveli web.
      </p>
      {status === 'mock' ? (
        <p className="notice small" role="status">{MOCK_NOTICE}</p>
      ) : status !== 'ready' ? (
        <p className="notice small" role="status">{status === 'loading' ? 'Checking game availability…' : 'The games service did not confirm availability.'}</p>
      ) : null}
      <div className="games-hub-links">
        <WebLink href={gamesHubHref()} primary>
          Open the Games Hub
        </WebLink>
        <WebLink href={webHref({ type: 'openGameInvitations' }, 'plaza')}>Game invitations</WebLink>
        <WebLink href={webHref({ type: 'openGameHistory' }, 'plaza')}>Game history</WebLink>
      </div>
      <ul className="games-grid">
        {GAME_IDS.map((id) => {
          const g = GAME_CATALOGUE[id];
          return (
            <li key={id}>
              <button type="button" className="game-card" onClick={() => onSelect(id)} aria-label={`${g.title}: ${status === 'ready' || status === 'mock' ? AVAILABILITY_LABEL[displayAvailability(byId.get(id))] : status === 'loading' ? 'checking availability' : 'availability unavailable'}. ${g.tagline}. Show details.`}>
                <GameArt id={id} size="small" />
                <span className="game-card-title">{g.title}</span>
                <span className="game-card-sub">
                  {players(id)} · {g.tagline}
                </span>
                <CatalogueBadge listing={byId.get(id)} status={status} />
              </button>
            </li>
          );
        })}
      </ul>
      <p className="small muted">
        No matches, scores or live players are shown in the city: the people sitting at the tables are simulated decoration. Wagering of any kind is not part
        of Grooveli Games.
      </p>
    </Panel>
  );
}

/** Short Games Zone line for the non-3D directory, from the platform's availability. */
export function gamesZoneSummary(listings: GameListing[], status: CatalogueStatus): string {
  if (status === 'error') return 'availability unavailable';
  if (status === 'loading') return 'checking availability';
  if (status === 'mock') return 'needs the live games service';
  const n = listings.filter((l) => isPlayable(l)).length;
  return n ? `${n} ${n === 1 ? 'game' : 'games'} ready to play on Grooveli web` : 'games coming soon';
}
