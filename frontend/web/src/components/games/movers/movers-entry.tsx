'use client';

/**
 * Grooveli Movers page: what the game is, how to play, and — when the
 * platform has it switched on and the visitor is signed in — continuing a
 * game in progress or starting one. A game is only ever created by an
 * explicit click; a failed lookup never starts one, a second click while the
 * first is in flight is ignored, and an unconfirmed start refreshes the list
 * of games instead of trying again.
 */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { GAME_AVAILABILITY_COPY, type GameAvailability, type PuzzleSession } from '@grooveli/frontend-domain/api';
import { Badge, Button, ErrorState, InfoNotice, LinkButton, LoadingState, MockNotice } from '@/components/ui/primitives';
import { GameBanner, GameNav } from '@/components/games/game-shell';
import { MoversInstructions } from '@/components/games/movers/movers-game';
import { GAME_COPY, gamePath, gamePlayPath } from '@/lib/games/catalogue';
import { useGameLobby, useMyGameSessions } from '@/lib/games/hooks';
import { useGamesAvailability } from '@/lib/games/use-game-availability';

const HOME = gamePath('puzzle');
const COPY = GAME_COPY.puzzle;

export function MoversEntry() {
  const { availability, authProblem, retryAuth, retryCatalogue } = useGamesAvailability();
  const a = availability('puzzle');
  return (
    <div className="container section game-page arena-entry">
      <GameNav />
      <GameBanner gameId="puzzle" title={COPY.name} subtitle={COPY.tagline} aside={<Badge>{COPY.players}</Badge>} />
      <div className="movers-entry">
        <div className="stack" style={{ ['--gap' as string]: '16px' }}>
          <p className="arena-intro">
            A warehouse puzzle from Grooveli: push every crate onto a delivery spot. Six original levels, played in order, each a little trickier than the last. The Grooveli server checks every step, so a solved level is a real solve.
          </p>
          <section className="card stack" aria-labelledby="movers-how">
            <h2 id="movers-how">How to play</h2>
            <MoversInstructions />
          </section>
        </div>
        <aside className="card stack movers-play-panel" aria-labelledby="movers-play">
          <h2 id="movers-play">Play</h2>
          <PlayPanel availability={a} authProblem={authProblem} retryAuth={retryAuth} retryCatalogue={retryCatalogue} />
        </aside>
      </div>
    </div>
  );
}

function PlayPanel({ availability: a, authProblem, retryAuth, retryCatalogue }: { availability: GameAvailability; authProblem: boolean; retryAuth: () => void; retryCatalogue: () => void }) {
  switch (a.kind) {
    case 'mock-mode':
      return <MockNotice title="Demo mode">Grooveli Movers is played on the live Grooveli Games service. This demo build has no game server, so starting a game is switched off and nothing is simulated.</MockNotice>;
    case 'checking':
      return authProblem ? (
        <ErrorState title="We can't confirm your session right now" retry={retryAuth}>
          <p className="small">Grooveli could not be reached. Try again in a moment.</p>
        </ErrorState>
      ) : (
        <LoadingState label={GAME_AVAILABILITY_COPY.checking} rows={1} />
      );
    case 'service-unavailable':
      return (
        <ErrorState title={GAME_AVAILABILITY_COPY['service-unavailable']} retry={retryCatalogue}>
          <p className="small">We couldn&apos;t check whether Grooveli Movers is switched on. No game has been started.</p>
        </ErrorState>
      );
    case 'disabled':
      return (
        <InfoNotice>
          <strong>{a.reason === 'maintenance' ? 'Down for maintenance.' : 'Coming soon.'}</strong> {a.message ?? (a.reason === 'maintenance' ? 'Grooveli Movers is being worked on. Saved games are kept.' : 'Grooveli Movers is not switched on yet.')}
        </InfoNotice>
      );
    case 'unsupported':
      return <InfoNotice>{GAME_AVAILABILITY_COPY.unsupported}: Grooveli Movers isn&apos;t offered on this Grooveli service.</InfoNotice>;
    case 'sign-in-required':
      return (
        <div className="stack">
          <p className="small muted">Games are saved to your Grooveli account, so you can stop and carry on later.</p>
          <div className="row">
            <LinkButton href={`/login?next=${encodeURIComponent(HOME)}`} variant="primary">
              Sign in to play
            </LinkButton>
            <LinkButton href="/signup">Create an account</LinkButton>
          </div>
        </div>
      );
    case 'available':
      return <StartPanel />;
  }
}

function StartPanel() {
  const router = useRouter();
  const lobby = useGameLobby();
  const list = useMyGameSessions(['active']);
  const starting = useRef(false);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const inProgress = (list.data ?? []).filter((s): s is PuzzleSession => s.gameId === 'puzzle' && s.status === 'active' && !!s.board);
  const listKnown = list.isSuccess || list.isError;

  async function start() {
    if (starting.current) return; // a second click (or key repeat) while the first is in flight
    starting.current = true;
    setProblem(null);
    try {
      const out = await lobby.create('puzzle', { mode: 'solo-challenge' });
      if (out.status === 'applied') {
        setOpening(true);
        router.push(gamePlayPath('puzzle', out.value.sessionId));
        return; // stays locked: this page is being left
      }
      if (out.status === 'uncertain') setProblem({ tone: 'error', text: "We couldn't confirm whether a new game was started. Your games below have been refreshed: check them before starting another." });
      else if (out.status === 'rejected') {
        const c = out.error.category;
        setProblem({
          tone: 'error',
          text:
            c === 'rate-limited'
              ? 'Too many requests from your account. Wait a moment, then try again.'
              : c === 'unauthenticated'
                ? 'Your session has ended. Sign in again to start a game.'
                : c === 'unavailable' || c === 'server'
                  ? 'Grooveli Games is unavailable right now. No game was started.'
                  : out.error.message || 'The game could not be started.',
        });
      }
    } catch {
      setProblem({ tone: 'error', text: 'The game could not be started. No game was created on this device.' });
    }
    starting.current = false;
  }

  return (
    <div className="stack">
      {!listKnown ? <LoadingState label="Checking for a game in progress" rows={1} /> : null}
      {list.isError ? (
        <ErrorState title="We couldn't check for a game in progress" retry={() => void list.refetch()}>
          <p className="small">You can still start a new game; any game you already started is kept on your account.</p>
        </ErrorState>
      ) : null}
      {inProgress.length ? (
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <h3>Continue playing</h3>
          <ul className="movers-continue">
            {inProgress.map((s) => (
              <li key={s.sessionId}>
                <div>
                  <strong>
                    Level {s.board!.level} of {s.board!.levelCount}: {s.board!.levelName}
                  </strong>
                  <span className="small muted">
                    {' '}
                    · {s.board!.solved.length} solved
                  </span>
                </div>
                <LinkButton href={gamePlayPath('puzzle', s.sessionId)} variant="primary" size="sm">
                  Continue
                </LinkButton>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {problem ? <InfoNotice tone={problem.tone}>{problem.text}</InfoNotice> : null}
      <div>
        <Button variant={inProgress.length ? 'default' : 'primary'} onClick={() => void start()} pending={lobby.pending || opening} disabled={!listKnown}>
          {opening ? 'Opening your game…' : inProgress.length ? 'Start a new game' : 'Start a game'}
        </Button>
      </div>
      <p className="small muted">A new game starts at level 1. Any game in progress stays in your list.</p>
    </div>
  );
}
