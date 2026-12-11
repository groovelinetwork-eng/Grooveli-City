'use client';

/**
 * Chess, International Draughts and Ludo game screen (API mode). The Grooveli
 * server referees everything: the board, whose turn it is, the clocks, draws
 * and the result are always the last session it sent (merged forwards by
 * seq). This screen only collects one move at a time and sends it with the
 * seq of the position on screen.
 *
 * Sync: waiting and active online games poll every few seconds (paused in
 * hidden tabs, backing off on errors and on Retry-After); practice games
 * refresh after each action and when the tab regains focus. Actions are
 * single-flight and never resent: a conflict or an unconfirmed outcome
 * refreshes the board and asks the player to look again.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gameActions, type ChessMove, type DraughtsMove, type GameSession } from '@grooveli/frontend-domain/api';
import { Button, InfoNotice, LinkButton, LoadingState, MockNotice } from '@/components/ui/primitives';
import { GameShell, GameStateFrame } from '@/components/games/game-shell';
import { GameLoadError, GameSignedInGate } from '@/components/games/game-gates';
import { ChessPlay } from '@/components/games/chess/chess-play';
import { DraughtsPlay } from '@/components/games/draughts/draughts-play';
import { MatchActions, MatchResultCard, MoveHistory, PlayerPanel, SyncStatus } from '@/components/games/multiplayer/match-parts';
import { WaitingLobby, type LobbySession } from '@/components/games/multiplayer/waiting-lobby';
import { LudoScreen } from '@/components/games/ludo/ludo-screen';
import { config } from '@/lib/config';
import { GAME_COPY, gamePath, gamePlayPath } from '@/lib/games/catalogue';
import { useGameActions, useGameSession } from '@/lib/games/hooks';
import {
  actionFeedback,
  bottomSide,
  incrementText,
  otherSide,
  SIDE_LABEL,
  summariseResult,
  turnText,
  viewerSides,
  type ActionFeedback,
  type BoardGameId,
  type BoardSession,
} from '@/lib/games/multiplayer';
import { useGamesAvailability } from '@/lib/games/use-game-availability';

export type MatchGameId = BoardGameId | 'ludo';

export function MatchGame({ gameId, sessionId }: { gameId: MatchGameId; sessionId: string }) {
  const name = GAME_COPY[gameId].name;
  const home = gamePath(gameId);
  if (config.dataMode !== 'api') {
    return (
      <GameStateFrame title={name} gameId={gameId} gameHref={home}>
        <MockNotice title="Demo mode">{name} is played on the live Grooveli Games service. This demo build has no game server, so no board is shown and no game is simulated.</MockNotice>
      </GameStateFrame>
    );
  }
  return (
    <GameSignedInGate title={name} home={home} here={gamePlayPath(gameId, sessionId)}>
      {(userId) => <MatchPlay key={userId} gameId={gameId} sessionId={sessionId} viewerId={userId} />}
    </GameSignedInGate>
  );
}

function MatchPlay({ gameId, sessionId, viewerId }: { gameId: MatchGameId; sessionId: string; viewerId: string }) {
  const name = GAME_COPY[gameId].name;
  const home = gamePath(gameId);
  const query = useGameSession(sessionId);
  const { availability } = useGamesAvailability();
  const platform = availability(gameId);
  const session = query.data;

  // Remember a waiting → active change, to tell the player their game has begun.
  const lastStatus = useRef<GameSession['status'] | null>(null);
  const [justStarted, setJustStarted] = useState(false);
  useEffect(() => {
    if (!session) return;
    if (lastStatus.current === 'waiting' && session.status === 'active') setJustStarted(true);
    lastStatus.current = session.status;
  }, [session]);

  if (platform.kind === 'disabled' || platform.kind === 'unsupported') {
    return (
      <GameStateFrame title={name} gameId={gameId} gameHref={home}>
        <InfoNotice>
          <strong>{platform.kind === 'disabled' && platform.reason === 'maintenance' ? `${name} is down for maintenance.` : `${name} is not available right now.`}</strong>{' '}
          {platform.kind === 'disabled' && platform.message ? platform.message : 'Your games are kept; come back when it is switched on again.'}
        </InfoNotice>
      </GameStateFrame>
    );
  }
  if (!session) {
    return (
      <GameStateFrame title={name} gameId={gameId} gameHref={home}>
        {query.isError ? <GameLoadError error={query.error} retry={() => void query.refetch()} name={name} home={home} /> : <LoadingState label="Loading your game" rows={3} />}
      </GameStateFrame>
    );
  }
  if (session.gameId !== gameId) {
    return (
      <GameStateFrame title={name} gameId={gameId} gameHref={home}>
        <InfoNotice>
          This link is for a game of {GAME_COPY[session.gameId].name}, not {name}. <a href={gamePlayPath(session.gameId, session.sessionId)}>Open it there</a>.
        </InfoNotice>
      </GameStateFrame>
    );
  }
  const s = session as LobbySession;
  if (s.status === 'waiting') return <WaitingLobby session={s} viewerId={viewerId} fetching={query.isFetching} refreshError={query.isError} onRefresh={() => void query.refetch()} />;
  if (s.status === 'cancelled') {
    return (
      <GameStateFrame title={name} gameId={gameId} gameHref={home}>
        <InfoNotice>
          <strong>This game was cancelled before it started.</strong> No result was recorded.
        </InfoNotice>
        <div>
          <LinkButton href={home} variant="primary">
            Back to {name}
          </LinkButton>
        </div>
      </GameStateFrame>
    );
  }
  if (!s.board || !s.play) {
    return (
      <GameStateFrame title={name} gameId={gameId} gameHref={home}>
        <InfoNotice tone="error">Grooveli sent this game without a board. Nothing has been changed in it.</InfoNotice>
      </GameStateFrame>
    );
  }
  const screen = {
    viewerId,
    fetching: query.isFetching,
    refreshError: query.isError,
    onRefresh: () => void query.refetch(),
    justStarted,
    dismissStarted: () => setJustStarted(false),
  };
  if (s.gameId === 'ludo') return <LudoScreen session={s} {...screen} />;
  return (
    <MatchScreen
      session={s}
      viewerId={viewerId}
      fetching={query.isFetching}
      refreshError={query.isError}
      onRefresh={() => void query.refetch()}
      justStarted={justStarted}
      dismissStarted={() => setJustStarted(false)}
    />
  );
}

// ── Board screen ──────────────────────────────────────────────────────────
interface ScreenProps {
  session: BoardSession;
  viewerId: string;
  fetching: boolean;
  refreshError: boolean;
  onRefresh: () => void;
  justStarted: boolean;
  dismissStarted: () => void;
}

function MatchScreen({ session, viewerId, fetching, refreshError, onRefresh, justStarted, dismissStarted }: ScreenProps) {
  const gameId = session.gameId;
  const name = GAME_COPY[gameId].name;
  const home = gamePath(gameId);
  const actions = useGameActions(session.sessionId);
  const play = session.play!;
  const practice = session.kind === 'practice';
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [flipped, setFlipped] = useState(false);
  const [cooldown, setCooldown] = useState(false);
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (cooldownTimer.current && clearTimeout(cooldownTimer.current)), []);

  const announce = useCallback((text: string) => setAnnouncement(text), []);
  const notify = useCallback((text: string) => {
    setFeedback({ tone: 'info', text });
    setAnnouncement(text);
  }, []);

  const handleOutcome = useCallback((out: Parameters<typeof actionFeedback>[0], what: string) => {
    if (out.status === 'applied') {
      setFeedback(null);
      return;
    }
    const message = actionFeedback(out, what);
    setFeedback(message);
    if (message?.tone === 'info') setAnnouncement(message.text);
    if (out.status === 'rejected' && out.error.category === 'rate-limited') {
      setCooldown(true);
      if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
      cooldownTimer.current = setTimeout(() => setCooldown(false), Math.min(Math.max(out.error.retryAfterMs ?? 5_000, 1_000), 60_000));
    }
  }, []);

  const latest = useRef({ actions, cooldown });
  latest.current = { actions, cooldown };
  const sendMove = useCallback(
    async (move: ChessMove | DraughtsMove, seq: number) => {
      const { actions: a, cooldown: cooling } = latest.current;
      if (cooling) return;
      const out = gameId === 'chess' ? await a.move('chess', move as ChessMove, seq) : await a.move('checkers', move as DraughtsMove, seq);
      handleOutcome(out, 'Your move');
    },
    [gameId, handleOutcome],
  );

  // Announce every new move, ours or the opponent's, and whose turn it is.
  const boardMoves = gameId === 'chess' ? session.board?.san : session.board?.notation;
  const moves = useMemo(() => boardMoves ?? [], [boardMoves]);
  const seen = useRef(moves.length);
  useEffect(() => {
    if (moves.length > seen.current) {
      const mover = moves.length % 2 === 1 ? 'w' : 'b';
      let text = `${SIDE_LABEL[mover]} played ${moves[moves.length - 1]}.`;
      if (session.status === 'active') text += play.controlsEverySeat ? ` ${SIDE_LABEL[otherSide(mover)]} to move.` : play.myTurn ? ' Your move.' : '';
      setAnnouncement(text);
    }
    seen.current = moves.length;
  }, [moves, session.status, play.myTurn, play.controlsEverySeat]);

  const summary = summariseResult(session, viewerId);
  const wasFinished = useRef(session.status === 'finished');
  useEffect(() => {
    if (session.status === 'finished' && !wasFinished.current && summary) setAnnouncement(`Game over. ${summary.headline}. ${summary.detail}`);
    wasFinished.current = session.status === 'finished';
  }, [session.status, summary]);

  const can = gameActions(session, viewerId);
  const locked = actions.pending || cooldown || session.status !== 'active';
  const bottom = bottomSide(session, flipped);
  const mine = viewerSides(session);

  const board =
    session.gameId === 'chess' ? (
      <ChessPlay session={session} flipped={flipped} locked={locked} sendMove={sendMove} announce={announce} notify={notify} />
    ) : (
      <DraughtsPlay session={session} flipped={flipped} locked={locked} sendMove={sendMove} announce={announce} notify={notify} />
    );

  const notices = (
    <>
      {justStarted && session.status === 'active' ? (
        <div className="notice notice-success" role="status">
          <span>
            <strong>Your opponent has joined.</strong> {mine.length === 1 ? `You play ${SIDE_LABEL[mine[0]!]}.` : ''}
          </span>
          <Button size="sm" variant="ghost" onClick={dismissStarted}>
            Dismiss
          </Button>
        </div>
      ) : null}
      {summary ? (
        <MatchResultCard
          summary={summary}
          actions={
            <>
              <LinkButton href={home} variant="primary">
                Back to {name}
              </LinkButton>
              <LinkButton href="/games">All games</LinkButton>
            </>
          }
        />
      ) : null}
      {feedback ? <InfoNotice tone={feedback.tone}>{feedback.text}</InfoNotice> : null}
      {cooldown ? <InfoNotice>Moves are paused for a moment because of the request limit.</InfoNotice> : null}
    </>
  );

  const boardColumn = (
    <div className="match-board-col">
      <PlayerPanel session={session} side={otherSide(bottom)} viewerId={viewerId} position="top" />
      {board}
      <PlayerPanel session={session} side={bottom} viewerId={viewerId} position="bottom" />
    </div>
  );

  const controls = (
    <div className="stack">
      <SyncStatus session={session} fetching={fetching} failed={refreshError} onRefresh={onRefresh} />
      {session.status === 'active' ? (
        <MatchActions
          state={{
            canResign: can.resign,
            canOffer: can.offerDraw,
            canAnswer: can.answerDraw,
            offeredByMe: !practice && play.drawOfferBy === viewerId,
            practice,
            pending: actions.pending,
          }}
          onResign={() => void actions.resign().then((out) => handleOutcome(out, 'Resigning'))}
          onDraw={(a) => void actions.draw(a).then((out) => handleOutcome(out, a === 'offer' ? 'The draw offer' : 'Your answer'))}
          onFlip={() => setFlipped((f) => !f)}
        />
      ) : (
        <div className="row">
          <Button variant="ghost" onClick={() => setFlipped((f) => !f)}>
            Flip board
          </Button>
        </div>
      )}
    </div>
  );

  const info = (
    <div className="stack">
      <div className="card">
        <MoveHistory moves={moves} label={gameId === 'chess' ? 'Moves' : 'Moves (square numbers)'} />
      </div>
      <p className="small muted">
        {practice
          ? 'Practice game: you play both sides, with no clock and no draw offers. It is saved as you play.'
          : `Online game. ${incrementText(session) ? `Clock: ${incrementText(session)}.` : 'No clock.'} The server keeps the official time; the clocks here count down between updates.`}
      </p>
    </div>
  );

  return (
    <GameShell
      gameId={gameId}
      title={name}
      subtitle={practice ? 'Practice: you play both sides' : session.status === 'finished' ? 'Finished game' : 'Online game'}
      gameHref={home}
      statusBar={
        <p className="match-turn" data-testid="turn-status">
          {session.status === 'finished' ? 'Game over' : turnText(session)}
        </p>
      }
      notices={notices}
      board={boardColumn}
      controls={controls}
      info={info}
      announcement={announcement}
    />
  );
}
