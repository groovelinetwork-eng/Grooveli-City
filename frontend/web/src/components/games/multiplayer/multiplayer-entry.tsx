'use client';

/**
 * Chess, International Draughts and Ludo game pages: what the game is, the
 * rules in brief, and — when the platform has the game switched on and the
 * visitor is signed in — their open games plus the two ways to start that
 * work end to end today: find an opponent (matchmaking) and practice (one
 * player at every seat). Ludo has no player-count choice: the backend takes
 * none, so tables seat up to four and can be started early from the lobby.
 * Inviting friends is done from the Games Hub (Invite friends) and from a
 * waiting table's lobby; this page points there. There are no computer
 * opponents.
 *
 * A game is only created by an explicit click; a second click while one is in
 * flight is ignored; an unconfirmed start refreshes the list rather than
 * trying again; and finding an opponent is not offered while you already
 * wait in a lobby for this game (the server would open a second one).
 */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { GAME_AVAILABILITY_COPY, GAME_RULES, type GameAvailability, type GameSession } from '@grooveli/frontend-domain/api';
import { Badge, Button, ErrorState, InfoNotice, LinkButton, LoadingState, MockNotice } from '@/components/ui/primitives';
import Link from 'next/link';
import { GameBanner, GameNav } from '@/components/games/game-shell';
import { GAME_COPY, gamePath, gamePlayPath } from '@/lib/games/catalogue';
import { useGameLobby, useMyGameSessions } from '@/lib/games/hooks';
import { COLOUR_LABEL, isColour } from '@/lib/games/ludo';
import { actionFeedback, SIDE_LABEL, type ActionFeedback, type BoardGameId } from '@/lib/games/multiplayer';
import type { LobbySession } from '@/components/games/multiplayer/waiting-lobby';

export type EntryGameId = BoardGameId | 'ludo';
import { useGamesAvailability } from '@/lib/games/use-game-availability';

const ABOUT: Record<EntryGameId, { intro: string; rules: string[] }> = {
  chess: {
    intro:
      'The classic game of strategy on an 8×8 board. Every move is checked by the Grooveli server, which also keeps the clocks and records the result, so what you see is the official game.',
    rules: [
      'White moves first. Each side has a king, a queen, two rooks, two bishops, two knights and eight pawns.',
      'Checkmate the opposing king to win. Stalemate, repetition, the fifty-move rule, too little material or an agreed draw end the game level.',
      'Castling, en passant and pawn promotion are supported; when a pawn reaches the last rank you choose its new piece.',
      'Select a piece to see where it can go. You can also pick a move from a list.',
    ],
  },
  checkers: {
    intro:
      'International Draughts on the 10×10 board with 20 pieces a side — not American Checkers, which uses an 8×8 board. Every move is checked by the Grooveli server, which also keeps the clocks and records the result.',
    rules: [
      'White moves first. Men move one square diagonally forward and capture by jumping, forwards or backwards.',
      'Capturing is compulsory, and you must take the route that captures the most pieces. When two routes end on the same square, you choose which pieces to take.',
      'A man that ends its move on the far row becomes a king, which moves and captures along whole diagonals.',
      'A player who cannot move loses. Repetition and the endgame move limits end the game in a draw.',
    ],
  },
  ludo: {
    intro:
      'Race your four tokens round the board and home before anyone else. For two to four players. The Grooveli server rolls every die and checks every move, so no one can fix a roll.',
    rules: [
      'On your turn, roll the die, then move one token that many squares. If none of your tokens can move, your turn passes by itself.',
      'You need a 6 to bring a token out of the yard onto your start square.',
      'Land on an opponent’s token to send it back to its yard — except on the starred safe squares and the start squares, where tokens share.',
      'A 6, a capture or bringing a token home earns another roll. A third 6 in a row ends your turn.',
      'After one lap, tokens go up their own home column. Reaching home needs an exact roll. The first player with all four tokens home wins.',
    ],
  },
};

const WAYS: Record<EntryGameId, (minutes: number) => { find: string; practice: string }> = {
  chess: (m) => ({ find: `you are paired with the next Grooveli player looking for a game. Each side has ${m} minutes on the clock; colours are drawn at random.`, practice: 'you play both sides on one board, with no clock and no draw offers. Good for learning the controls. There is no computer opponent.' }),
  checkers: (m) => ({ find: `you are paired with the next Grooveli player looking for a game. Each side has ${m} minutes on the clock; colours are drawn at random.`, practice: 'you play both sides on one board, with no clock and no draw offers. Good for learning the controls. There is no computer opponent.' }),
  ludo: (m) => ({
    find: `you join the next open Ludo table, or open a new one. A table seats up to four and starts by itself when the fourth player joins; with two or three players, anyone at the table can start it from the lobby. Each player has ${m} minutes on the clock, plus 5 seconds for every roll and move. Colours are dealt at random when the game starts.`,
    practice: 'you play all four colours on one board, taking each turn yourself, with no clock. There is no computer opponent.',
  }),
};

export function MultiplayerEntry({ gameId }: { gameId: EntryGameId }) {
  const { availability, authProblem, retryAuth, retryCatalogue } = useGamesAvailability();
  const copy = GAME_COPY[gameId];
  const about = ABOUT[gameId];
  const ways = WAYS[gameId](Math.round((GAME_RULES[gameId].defaultTimeControl?.initialSeconds ?? 0) / 60));
  return (
    <div className="container section game-page arena-entry">
      <GameNav />
      <GameBanner gameId={gameId} title={copy.name} subtitle={copy.tagline} aside={<Badge>{copy.players}</Badge>} />
      <div className="movers-entry">
        <div className="stack" style={{ ['--gap' as string]: '16px' }}>
          <p className="arena-intro">{about.intro}</p>
          <section className="card stack" aria-labelledby={`${gameId}-rules`}>
            <h2 id={`${gameId}-rules`}>The rules in brief</h2>
            <ul className="stack" style={{ ['--gap' as string]: '6px', paddingLeft: 20 }}>
              {about.rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </section>
          <section className="card stack" aria-labelledby={`${gameId}-ways`}>
            <h2 id={`${gameId}-ways`}>Ways to play</h2>
            <ul className="stack" style={{ ['--gap' as string]: '6px', paddingLeft: 20 }}>
              <li>
                <strong>{gameId === 'ludo' ? 'Find players' : 'Find an opponent'}</strong>: {ways.find}
              </li>
              <li>
                <strong>Practice</strong>: {ways.practice}
              </li>
              <li>
                <strong>Invite friends</strong>: choose Invite friends in the <Link href="/games">Games Hub</Link> to set up a table and invite your connections. You can invite more from the table while you wait.
              </li>
            </ul>
          </section>
        </div>
        <aside className="card stack movers-play-panel" aria-labelledby={`${gameId}-play`}>
          <h2 id={`${gameId}-play`}>Play</h2>
          <PlayPanel gameId={gameId} availability={availability(gameId)} authProblem={authProblem} retryAuth={retryAuth} retryCatalogue={retryCatalogue} />
        </aside>
      </div>
    </div>
  );
}

function PlayPanel({ gameId, availability: a, authProblem, retryAuth, retryCatalogue }: { gameId: EntryGameId; availability: GameAvailability; authProblem: boolean; retryAuth: () => void; retryCatalogue: () => void }) {
  const name = GAME_COPY[gameId].name;
  switch (a.kind) {
    case 'mock-mode':
      return <MockNotice title="Demo mode">{name} is played on the live Grooveli Games service. This demo build has no game server, so starting a game is switched off and nothing is simulated.</MockNotice>;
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
          <p className="small">We couldn&apos;t check whether {name} is switched on. No game has been started.</p>
        </ErrorState>
      );
    case 'disabled':
      return (
        <InfoNotice>
          <strong>{a.reason === 'maintenance' ? 'Down for maintenance.' : 'Coming soon.'}</strong> {a.message ?? (a.reason === 'maintenance' ? `${name} is being worked on. Your games are kept.` : `${name} is not switched on yet.`)}
        </InfoNotice>
      );
    case 'unsupported':
      return <InfoNotice>{GAME_AVAILABILITY_COPY.unsupported}: {name} isn&apos;t offered on this Grooveli service.</InfoNotice>;
    case 'sign-in-required':
      return (
        <div className="stack">
          <p className="small muted">Games are saved to your Grooveli account, so you can leave and come back to them.</p>
          <div className="row">
            <LinkButton href={`/login?next=${encodeURIComponent(gamePath(gameId))}`} variant="primary">
              Sign in to play
            </LinkButton>
            <LinkButton href="/signup">Create an account</LinkButton>
          </div>
        </div>
      );
    case 'available':
      return <StartPanel gameId={gameId} />;
  }
}

function sessionLine(s: LobbySession): string {
  if (s.status === 'waiting') return s.gameId === 'ludo' ? `Waiting for players (${s.players.length} joined)` : 'Waiting for an opponent';
  if (s.kind === 'practice') return 'Practice game';
  if (s.gameId === 'ludo') {
    const mine = (s.play?.yourSeats ?? []).filter(isColour);
    const as = mine.length === 1 ? ` as ${COLOUR_LABEL[mine[0]!]}` : '';
    return `${s.play?.myTurn ? 'Your turn' : 'In play'}${as}`;
  }
  const mine = (s.play?.yourSeats ?? []).filter((x) => x === 'w' || x === 'b');
  const side = mine.length === 1 ? ` as ${SIDE_LABEL[mine[0] as 'w' | 'b']}` : '';
  return `${s.play?.myTurn ? 'Your move' : "Opponent's move"}${side}`;
}

function StartPanel({ gameId }: { gameId: EntryGameId }) {
  const router = useRouter();
  const lobby = useGameLobby();
  const list = useMyGameSessions(['waiting', 'active']);
  const starting = useRef(false);
  const [opening, setOpening] = useState<'match' | 'practice' | null>(null);
  const [busy, setBusy] = useState<'match' | 'practice' | null>(null);
  const [problem, setProblem] = useState<ActionFeedback | null>(null);
  const mine = (list.data ?? []).filter((s: GameSession): s is LobbySession => s.gameId === gameId);
  const waiting = mine.find((s) => s.status === 'waiting');
  const listKnown = list.isSuccess || list.isError;

  async function start(kind: 'match' | 'practice') {
    if (starting.current) return; // a second click (or key repeat) while the first is in flight
    starting.current = true;
    setBusy(kind);
    setProblem(null);
    try {
      const out = kind === 'match' ? await lobby.matchmake(gameId) : await lobby.create(gameId, { mode: 'practice' });
      if (out.status === 'applied') {
        setOpening(kind);
        router.push(gamePlayPath(gameId, out.value.sessionId));
        return; // stays locked: this page is being left
      }
      if (out.status === 'uncertain') setProblem({ tone: 'error', text: "We couldn't confirm whether a game was started. Your games below have been refreshed: check them before starting another." });
      else setProblem(actionFeedback(out, kind === 'match' ? 'Finding an opponent' : 'Starting practice'));
    } catch {
      setProblem({ tone: 'error', text: 'The game could not be started. Nothing was created.' });
    }
    starting.current = false;
    setBusy(null);
  }

  return (
    <div className="stack">
      {!listKnown ? <LoadingState label="Checking your games" rows={1} /> : null}
      {list.isError ? (
        <ErrorState title="We couldn't check your games" retry={() => void list.refetch()}>
          <p className="small">Starting is paused until we can see whether you are already waiting for an opponent.</p>
        </ErrorState>
      ) : null}
      {mine.length ? (
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <h3>Your games</h3>
          <ul className="movers-continue" data-testid="my-games">
            {mine.map((s) => (
              <li key={s.sessionId}>
                <strong>{sessionLine(s)}</strong>
                <LinkButton href={gamePlayPath(gameId, s.sessionId)} variant={s.play?.myTurn || s.status === 'waiting' ? 'primary' : 'default'} size="sm">
                  {s.status === 'waiting' ? 'Open lobby' : 'Continue'}
                </LinkButton>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {problem ? <InfoNotice tone={problem.tone}>{problem.text}</InfoNotice> : null}
      <div className="stack" style={{ ['--gap' as string]: '8px' }}>
        <Button variant="primary" onClick={() => void start('match')} pending={busy === 'match' || opening === 'match'} disabled={!list.isSuccess || !!waiting || opening !== null || busy !== null} data-testid="find-opponent">
          {opening === 'match' ? 'Opening your game…' : gameId === 'ludo' ? 'Find players' : 'Find an opponent'}
        </Button>
        {waiting ? <p className="small muted">{gameId === 'ludo' ? 'You are already waiting at a Ludo table. Open the lobby above, or leave it there first.' : 'You are already waiting for an opponent in this game. Open the lobby above, or leave it there first.'}</p> : null}
        <Button onClick={() => void start('practice')} pending={busy === 'practice' || opening === 'practice'} disabled={!list.isSuccess || opening !== null || busy !== null} data-testid="start-practice">
          {opening === 'practice' ? 'Opening your game…' : 'Practice on your own'}
        </Button>
      </div>
      <p className="small muted">{gameId === 'ludo' ? 'Practice: you take every colour’s turn; no clock, no computer opponent.' : 'Practice: you move both sides; no clock, no draws, no computer opponent.'}</p>
    </div>
  );
}
