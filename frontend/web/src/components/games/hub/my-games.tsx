'use client';

/**
 * Continue playing: the account's waiting and active games across every game
 * (GET /games/sessions, newest activity first, at most 50). Uses the same
 * cached list as the game pages, so opening the Hub adds no request when it is
 * fresh. Nothing is created here; Leave is offered for waiting tables only,
 * after a confirmation, and never on a started game (resigning is done on the
 * board).
 */
import { useState } from 'react';
import type { GameSession } from '@grooveli/frontend-domain/api';
import { Badge, Button, ErrorState, InfoNotice, LinkButton, LoadingState } from '@/components/ui/primitives';
import { GameCardArt } from '@/components/games/hub/hub-art';
import { gamePlayPath } from '@/lib/games/catalogue';
import { useGameActions, useMyGameSessions } from '@/lib/games/hooks';
import { orderForContinue, summariseSession } from '@/lib/games/hub';
import { actionFeedback, type ActionFeedback } from '@/lib/games/multiplayer';

const TONE_BADGE = { 'your-turn': { label: 'Your turn', tone: 'primary' }, waiting: { label: 'Waiting', tone: 'warning' }, active: { label: 'In play', tone: 'default' } } as const;

function SessionRow({ session, viewerId }: { session: GameSession; viewerId: string }) {
  const actions = useGameActions(session.sessionId);
  const [confirming, setConfirming] = useState(false);
  // Once Leave is confirmed the row stays inert until the refreshed list drops it: no second request.
  const [left, setLeft] = useState(false);
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const s = summariseSession(session, viewerId);
  const badge = s.tone === 'your-turn' || s.tone === 'waiting' || s.tone === 'active' ? TONE_BADGE[s.tone] : null;
  const href = gamePlayPath(session.gameId, session.sessionId);

  async function leave() {
    if (left) return;
    setFeedback(null);
    const out = await actions.leave();
    if (out.status === 'applied') {
      setLeft(true);
      setConfirming(false);
      return; // the list refreshes and this row goes
    }
    setConfirming(false);
    setFeedback(actionFeedback(out, 'Leaving'));
  }

  return (
    <li className={`hub-session is-${s.tone}`} data-testid={`my-game-${session.sessionId}`}>
      <GameCardArt gameId={session.gameId} size="thumb" />
      <div className="hub-session-main">
        <div className="row" style={{ ['--gap' as string]: '6px' }}>
          <strong>{s.game}</strong>
          {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
          {session.kind === 'practice' ? <Badge>Practice</Badge> : null}
        </div>
        <span className="small">{s.status}</span>
        {s.seats ? <span className="small muted">{s.seats}</span> : null}
        <span className="small muted">Players: {s.participants}</span>
      </div>
      <div className="hub-session-actions">
        {left ? null : <LinkButton href={href} size="sm" variant={s.tone === 'your-turn' || s.tone === 'waiting' ? 'primary' : 'default'} aria-label={`${s.action}: ${s.game}`}>
          {s.action}
        </LinkButton>}
        {left ? <span className="small muted" role="status">You left this table</span> : null}
        {session.status === 'waiting' && !confirming && !left ? (
          <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={`Leave the ${s.game} table`}>
            Leave
          </Button>
        ) : null}
      </div>
      {confirming ? (
        <div className="hub-session-confirm" role="group" aria-label={`Leave the ${s.game} table?`}>
          <p className="small">Leave this table? If you set it up for friends, leaving closes it for everyone and withdraws its invitations.</p>
          <div className="row">
            <Button size="sm" variant="danger" onClick={() => void leave()} pending={actions.pending}>
              Leave table
            </Button>
            <Button size="sm" onClick={() => setConfirming(false)} disabled={actions.pending}>
              Keep my seat
            </Button>
          </div>
        </div>
      ) : null}
      {feedback ? (
        <div className="hub-session-confirm">
          <InfoNotice tone={feedback.tone}>{feedback.text}</InfoNotice>
        </div>
      ) : null}
    </li>
  );
}

export function MyGames({ viewerId, limit }: { viewerId: string; limit?: number }) {
  const list = useMyGameSessions(['waiting', 'active']);
  const [showAll, setShowAll] = useState(false);
  if (list.isPending) return <LoadingState label="Checking your games" rows={2} />;
  if (list.isError)
    return (
      <ErrorState title="We couldn't load your games" retry={() => void list.refetch()}>
        <p className="small">Your games are kept on Grooveli; try again in a moment.</p>
      </ErrorState>
    );
  const all = orderForContinue(list.data ?? []);
  if (!all.length) return <p className="small muted">No games in progress. Pick a game to start one, or play with friends.</p>;
  const shown = limit && !showAll ? all.slice(0, limit) : all;
  return (
    <div className="stack" style={{ ['--gap' as string]: '8px' }}>
      <ul className="hub-sessions" data-testid="my-games">
        {shown.map((s) => (
          <SessionRow key={s.sessionId} session={s} viewerId={viewerId} />
        ))}
      </ul>
      {shown.length < all.length ? (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
            Show all {all.length} games
          </Button>
        </div>
      ) : null}
    </div>
  );
}
