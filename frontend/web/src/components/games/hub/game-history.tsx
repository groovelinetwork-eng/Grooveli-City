'use client';

/**
 * Game history: finished and cancelled games (GET /games/sessions with those
 * statuses). The backend returns at most 50, newest activity first, with no
 * paging and no timestamps in the list, so this page shows exactly that:
 * no statistics, ratings, streaks or replays, and no dates it doesn't have.
 */
import type { GameSession } from '@grooveli/frontend-domain/api';
import { Badge, EmptyState, ErrorState, LinkButton, LoadingState, MockNotice } from '@/components/ui/primitives';
import { GameNav } from '@/components/games/game-shell';
import { GameSignedInGate } from '@/components/games/game-gates';
import { config } from '@/lib/config';
import { gamePlayPath } from '@/lib/games/catalogue';
import { useMyGameSessions } from '@/lib/games/hooks';
import { historyEntry, summariseSession } from '@/lib/games/hub';

export const HISTORY_PATH = '/games/history';
const HISTORY_STATUSES = ['finished', 'cancelled'] as const;

const TONE: Record<ReturnType<typeof historyEntry>['tone'], 'success' | 'danger' | 'default' | 'primary'> = { win: 'success', loss: 'danger', draw: 'primary', neutral: 'default' };

function Row({ session, viewerId }: { session: GameSession; viewerId: string }) {
  const s = summariseSession(session, viewerId);
  const r = historyEntry(session, viewerId);
  return (
    <li className="hub-session" data-testid={`history-${session.sessionId}`}>
      <div className="hub-session-main">
        <div className="row" style={{ ['--gap' as string]: '6px' }}>
          <strong>{s.game}</strong>
          <Badge tone={TONE[r.tone]}>{r.headline}</Badge>
          {session.kind === 'practice' ? <Badge>Practice</Badge> : null}
          {session.status === 'cancelled' ? <Badge>Cancelled</Badge> : null}
        </div>
        {r.detail ? <span className="small">{r.detail}</span> : null}
        {s.seats ? <span className="small muted">{s.seats}</span> : null}
        <span className="small muted">Players: {s.participants}</span>
      </div>
      <div className="hub-session-actions">
        <LinkButton href={gamePlayPath(session.gameId, session.sessionId)} size="sm" aria-label={`${session.status === 'finished' ? 'View result' : 'View'}: ${s.game}`}>
          {session.status === 'finished' ? 'View result' : 'View'}
        </LinkButton>
      </div>
    </li>
  );
}

function HistoryList({ viewerId }: { viewerId: string }) {
  const list = useMyGameSessions(HISTORY_STATUSES);
  if (list.isPending) return <LoadingState label="Loading your past games" rows={3} />;
  if (list.isError)
    return (
      <ErrorState title="We couldn't load your past games" retry={() => void list.refetch()}>
        <p className="small">Your results are kept on Grooveli; try again in a moment.</p>
      </ErrorState>
    );
  const all = list.data ?? [];
  if (!all.length)
    return (
      <EmptyState title="No finished games yet" action={<LinkButton href="/games">Find a game</LinkButton>}>
        <p className="small muted">Games you finish, or that are cancelled before they start, appear here.</p>
      </EmptyState>
    );
  return (
    <ul className="hub-sessions" data-testid="game-history">
      {all.map((s) => (
        <Row key={s.sessionId} session={s} viewerId={viewerId} />
      ))}
    </ul>
  );
}

export function GameHistoryPage() {
  if (config.dataMode !== 'api') {
    return (
      <div className="container section game-page" style={{ maxWidth: 860 }}>
        <GameNav />
        <h1 style={{ marginBottom: 12 }}>Game history</h1>
        <MockNotice title="Demo mode">Game history comes from the live Grooveli Games service. This demo build has no game server, so there is no history to show.</MockNotice>
      </div>
    );
  }
  return (
    <GameSignedInGate title="Game history" home="/games" here={HISTORY_PATH} signedOutText="Sign in to see your past games. History is kept with your Grooveli account.">
      {(viewerId) => (
        <div className="container section game-page" style={{ maxWidth: 860 }}>
          <GameNav />
          <h1 style={{ marginBottom: 6 }}>Game history</h1>
          <p className="muted" style={{ marginBottom: 16 }}>
            Your 50 most recent finished or cancelled games, most recent activity first. Results are as the Grooveli server recorded them.
          </p>
          <HistoryList key={viewerId} viewerId={viewerId} />
        </div>
      )}
    </GameSignedInGate>
  );
}
