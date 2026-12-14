'use client';

/**
 * Waiting for players (Chess, International Draughts and Ludo). The lobby
 * shows who the server says has joined, lets the player leave, and — for
 * Ludo, which can start with two or three players — offers Start.
 *
 * The session payload has no mode, host or table-size field, so nothing here
 * claims who the host is. Start is offered to every player once two have
 * joined, with wording that says the server decides: in a matchmaking table
 * anyone may start, in a friend's table only the person who set it up. A
 * refusal is explained and the lobby refreshed. Nothing starts unless the
 * player presses Start; opening the page never starts a game.
 *
 * G06: connections can be invited from here (friend tables take invitations;
 * matchmaking tables don't, and the server says so). This is also where a
 * player recovers when a table was set up but an invitation didn't go out.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { gameActions, GAME_RULES, type GameActionOutcome, type GameSession } from '@grooveli/frontend-domain/api';
import { Badge, Button, InfoNotice, LinkButton } from '@/components/ui/primitives';
import { GameStateFrame } from '@/components/games/game-shell';
import { SyncStatus } from '@/components/games/multiplayer/match-parts';
import { LobbyInvite } from '@/components/games/hub/friend-invite';
import { GAME_COPY, gamePath } from '@/lib/games/catalogue';
import { useGameActions } from '@/lib/games/hooks';
import { actionFeedback, type ActionFeedback } from '@/lib/games/multiplayer';

export type LobbySession = Extract<GameSession, { gameId: 'chess' | 'checkers' | 'ludo' }>;

function startFeedback(out: GameActionOutcome<unknown>): ActionFeedback | null {
  if (out.status === 'rejected') {
    if (out.error.category === 'forbidden') return { tone: 'info', text: 'Only the player who set up this table can start it. It also starts by itself when four players have joined.' };
    if (out.error.category === 'invalid-state') return { tone: 'info', text: `${out.error.message || 'The game could not be started now.'} The lobby has been refreshed.` };
  }
  return actionFeedback(out, 'Starting the game');
}

export function WaitingLobby({ session, viewerId, fetching, refreshError, onRefresh }: { session: LobbySession; viewerId: string; fetching: boolean; refreshError: boolean; onRefresh: () => void }) {
  const name = GAME_COPY[session.gameId].name;
  const home = gamePath(session.gameId);
  const router = useRouter();
  const actions = useGameActions(session.sessionId);
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [left, setLeft] = useState(false);
  const tc = session.pendingTimeControl;
  const ludo = session.gameId === 'ludo';
  const canStart = gameActions(session, viewerId).start;
  const count = session.players.length;

  async function leave() {
    setFeedback(null);
    const out = await actions.leave();
    if (out.status === 'applied') {
      setLeft(true);
      router.push(home);
      return;
    }
    setFeedback(actionFeedback(out, 'Leaving'));
  }

  async function start() {
    setFeedback(null);
    const out = await actions.start();
    if (out.status === 'applied') return; // the session in the cache is now active: the board replaces this lobby
    setFeedback(startFeedback(out));
    if (out.status === 'rejected') onRefresh();
  }

  return (
    <GameStateFrame title={name} gameId={session.gameId} gameHref={home}>
      <div className="card stack match-lobby" data-testid="waiting-lobby">
        <div className="row">
          <span className="match-lobby-pulse" aria-hidden="true" />
          <h2>{ludo ? 'Waiting for players' : 'Waiting for an opponent'}</h2>
        </div>
        {ludo ? (
          <>
            <p role="status" data-testid="lobby-count">
              {count} {count === 1 ? 'player has' : 'players have'} joined. A Ludo table seats up to {GAME_RULES.ludo.maxPlayers} and starts by itself when the last seat is filled.
            </p>
            <ul className="ludo-lobby-players" aria-label="Players at this table" data-testid="lobby-players">
              {session.players.map((p) => (
                <li key={p.playerId}>
                  <span className="ludo-lobby-avatar" aria-hidden="true">
                    {(p.displayName.trim()[0] ?? '?').toUpperCase()}
                  </span>
                  <span>{p.displayName.trim() || 'Player'}</span>
                  {p.playerId === viewerId ? <Badge tone="primary">You</Badge> : null}
                </li>
              ))}
            </ul>
            <p className="small muted">Colours are dealt at random when the game starts: two players play red and yellow, three play red, green and yellow.</p>
          </>
        ) : (
          <p role="status">
            {count} of 2 players have joined. The game starts by itself as soon as the second player joins, and colours are drawn at random then.
          </p>
        )}
        {tc ? (
          <p className="small muted">
            Clock: {Math.round(tc.initialSeconds / 60)} min each{tc.incrementSeconds ? ` + ${tc.incrementSeconds} s a move` : ''}.
          </p>
        ) : null}
        <p className="small muted">You can leave this page: the game stays under Continue playing in the Games Hub and on the {name} page, and this page updates by itself when it starts.</p>
        {ludo ? <SyncStatus session={session} fetching={fetching} failed={false} onRefresh={onRefresh} /> : null}
        {refreshError ? (
          <InfoNotice tone="error">
            We couldn&apos;t check for {ludo ? 'players' : 'an opponent'} just now.{' '}
            <button type="button" className="game-link-btn" onClick={onRefresh}>
              Try again
            </button>
          </InfoNotice>
        ) : null}
        {feedback ? <InfoNotice tone={feedback.tone}>{feedback.text}</InfoNotice> : null}
        {ludo ? (
          canStart ? (
            <div className="stack" style={{ ['--gap' as string]: '6px' }}>
              <div>
                <Button variant="primary" onClick={() => void start()} pending={actions.pending} disabled={left} data-testid="start-game">
                  Start now with {count} players
                </Button>
              </div>
              <p className="small muted">Anyone at a matchmaking table can start it. At a table a friend set up, only they can. Grooveli checks this when you press Start.</p>
            </div>
          ) : (
            <p className="small muted">You can start the game yourself once a second player has joined.</p>
          )
        ) : null}
        {left ? null : <LobbyInvite session={session} invite={(id) => actions.invite(id)} pending={actions.pending} />}
        <div className="row">
          <Button onClick={() => void leave()} pending={actions.pending || left} data-testid="leave-lobby">
            {left ? 'Leaving…' : 'Leave this game'}
          </Button>
          <LinkButton href={home} variant="ghost">
            Back to {name}
          </LinkButton>
        </div>
      </div>
    </GameStateFrame>
  );
}
