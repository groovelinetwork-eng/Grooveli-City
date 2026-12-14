'use client';

/**
 * Grooveli Movers gameplay (API mode). The server's puzzle engine is the
 * referee: every step, undo and restart is one POST with the `expectedSeq` of
 * the board the player was looking at, and the board only ever shows what
 * the server returned (merged forwards by seq). There is no local board
 * model, no queued input and no automatic resend:
 * - one action at a time: presses made while an action is in flight are
 *   ignored, and held-down key repeat never sends extra steps;
 * - a stale seq (another tab moved) or an unconfirmed result refreshes the
 *   board from the server instead of retrying;
 * - illegal steps are reported and the board stays as the server has it;
 * - single-player sessions are not polled; the board refreshes on return to
 *   the tab, on reconnect and after every action.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError, type ApiError, type GameSession, type PuzzleBoardView, type PuzzleMove, type PuzzleSession } from '@grooveli/frontend-domain/api';
import { Button, ErrorState, InfoNotice, LinkButton, LoadingState, MockNotice } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/widgets';
import { GameShell, GameStateFrame } from '@/components/games/game-shell';
import { MoversBoard, MoversLegend } from '@/components/games/movers/movers-board';
import { useOptionalAuth } from '@/lib/auth/api-auth';
import { config } from '@/lib/config';
import { gamePath, GAME_COPY } from '@/lib/games/catalogue';
import { useGameActions, useGameSession } from '@/lib/games/hooks';
import {
  buildMoversBoard,
  describeMoversBoard,
  directionForKey,
  DIRECTION_LABELS,
  moversOutcomeMessage,
  newlySolvedLevel,
  restartNeedsConfirmation,
  type MoverDirection,
} from '@/lib/games/movers';
import { useGamesAvailability } from '@/lib/games/use-game-availability';

const TITLE = GAME_COPY.puzzle.name;
const HOME = gamePath('puzzle');

export function MoversGame({ sessionId }: { sessionId: string }) {
  if (config.dataMode !== 'api') {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <MockNotice title="Demo mode">Grooveli Movers is played on the live Grooveli Games service. This demo build has no game server, so no board is shown and nothing is simulated.</MockNotice>
      </GameStateFrame>
    );
  }
  return <SignedInGate sessionId={sessionId} />;
}

function SignedInGate({ sessionId }: { sessionId: string }) {
  const auth = useOptionalAuth();
  const here = `${HOME}/play/${encodeURIComponent(sessionId)}`;
  const signIn = `/login?next=${encodeURIComponent(here)}`;
  if (!auth || auth.status === 'loading' || auth.status === 'revalidating') {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <LoadingState label="Checking your session" rows={2} />
      </GameStateFrame>
    );
  }
  if (auth.status === 'unavailable' || auth.status === 'error') {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <ErrorState title="We can't confirm your session right now" retry={() => void auth.refresh()}>
          <p className="small">Grooveli could not be reached, so your game can&apos;t be loaded yet. Nothing has changed in your game.</p>
        </ErrorState>
      </GameStateFrame>
    );
  }
  if (auth.status !== 'authenticated') {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <p className="muted">{auth.status === 'expired' ? 'Your session has ended. Sign in again to carry on with this game.' : 'Sign in to play Grooveli Movers. Games are saved to your Grooveli account.'}</p>
        <div>
          <LinkButton href={signIn} variant="primary">
            Sign in to play
          </LinkButton>
        </div>
      </GameStateFrame>
    );
  }
  return <MoversPlay key={auth.session?.user.id ?? ''} sessionId={sessionId} />;
}

function loadErrorView(error: unknown, retry: () => void) {
  const e: ApiError | null = isApiError(error) ? error : null;
  switch (e?.category) {
    case 'not-found':
    case 'forbidden':
      return (
        <>
          <InfoNotice>
            <strong>We couldn&apos;t find this game.</strong> It may have been started from another account, or the link is incomplete.
          </InfoNotice>
          <div>
            <LinkButton href={HOME} variant="primary">
              Go to Grooveli Movers
            </LinkButton>
          </div>
        </>
      );
    case 'unauthenticated':
      return (
        <InfoNotice tone="error">
          Your session has ended. <a href={`/login?next=${encodeURIComponent(HOME)}`}>Sign in again</a> to carry on.
        </InfoNotice>
      );
    case 'rate-limited':
      return (
        <ErrorState title="Too many requests" retry={retry}>
          <p className="small">Grooveli is limiting requests from your account for a moment. Wait a few seconds, then try again.</p>
        </ErrorState>
      );
    default:
      return (
        <ErrorState title="We couldn't load your game" retry={retry}>
          <p className="small">{e?.message ?? 'Something went wrong while loading the board.'}</p>
        </ErrorState>
      );
  }
}

function MoversPlay({ sessionId }: { sessionId: string }) {
  const query = useGameSession(sessionId);
  const { availability } = useGamesAvailability();
  const platform = availability('puzzle');
  const session = query.data;

  if (platform.kind === 'disabled' || platform.kind === 'unsupported') {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <InfoNotice>
          <strong>{platform.kind === 'disabled' && platform.reason === 'maintenance' ? 'Grooveli Movers is down for maintenance.' : 'Grooveli Movers is not available right now.'}</strong>{' '}
          {platform.kind === 'disabled' && platform.message ? platform.message : 'Your saved games are kept; come back when it is switched on again.'}
        </InfoNotice>
      </GameStateFrame>
    );
  }
  if (!session) {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        {query.isError ? loadErrorView(query.error, () => void query.refetch()) : <LoadingState label="Loading your game" rows={3} />}
      </GameStateFrame>
    );
  }
  if (session.gameId !== 'puzzle') {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <InfoNotice>
          This link is for a game of {GAME_COPY[session.gameId].name}, not Grooveli Movers. <a href={gamePath(session.gameId)}>Open the {GAME_COPY[session.gameId].name} page</a>.
        </InfoNotice>
      </GameStateFrame>
    );
  }
  if (!session.board || !session.play) {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <InfoNotice>{session.status === 'cancelled' ? 'This game was cancelled.' : 'This game has not started yet.'}</InfoNotice>
      </GameStateFrame>
    );
  }
  return <MoversBoardScreen session={session} refreshError={query.isError ? query.error : null} onRefresh={() => void query.refetch()} />;
}

interface Feedback {
  tone: 'info' | 'error';
  text: string;
}
interface LevelDone {
  level: number;
  name: string;
  steps: number;
  pushes: number;
  nextLevel: number;
  nextName: string;
}

function MoversBoardScreen({ session, refreshError, onRefresh }: { session: PuzzleSession; refreshError: unknown; onRefresh: () => void }) {
  const actions = useGameActions(session.sessionId);
  const view = session.board!;
  const active = session.status === 'active';
  const model = useMemo(() => buildMoversBoard(view), [view]);
  const description = useMemo(() => describeMoversBoard(view, model), [view, model]);

  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [levelDone, setLevelDone] = useState<LevelDone | null>(null);
  const [cooldown, setCooldown] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [help, setHelp] = useState(false);

  // Latest values for event handlers (keyboard listener is attached once per activity change).
  const latest = useRef({ session, actions, cooldown, dialogOpen: false });
  latest.current = { session, actions, cooldown, dialogOpen: confirmRestart || help };
  const boardRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (cooldownTimer.current && clearTimeout(cooldownTimer.current)), []);

  // Level completion: the server records the solve and moves the session on by itself.
  const prevView = useRef<PuzzleBoardView | null>(null);
  useEffect(() => {
    const prev = prevView.current;
    const solved = newlySolvedLevel(prev, view);
    if (solved && prev && session.status === 'active') {
      setLevelDone({ level: solved.level, name: prev.levelName, steps: solved.steps, pushes: solved.pushes, nextLevel: view.level, nextName: view.levelName });
      setAnnouncement(`Level ${solved.level} complete in ${solved.steps} steps and ${solved.pushes} pushes. Now on level ${view.level} of ${view.levelCount}: ${view.levelName}.`);
    }
    prevView.current = view;
  }, [view, session.status]);

  const send = useCallback(async (move: PuzzleMove, describe: (before: PuzzleBoardView, after: PuzzleBoardView) => string) => {
    const { session: s, actions: a, cooldown: cooling } = latest.current;
    if (cooling || s.status !== 'active' || !s.play || !s.board) return;
    const before = s.board;
    setLevelDone(null);
    const out = await a.move('puzzle', move, s.play.seq);
    if (out.status === 'busy' || out.status === 'aborted') return;
    if (out.status === 'applied') {
      setFeedback(null);
      const after = (out.value as GameSession).gameId === 'puzzle' ? (out.value as PuzzleSession).board : null;
      // A solve is announced by the level-completion effect instead.
      if (after && after.solved.length === before.solved.length) setAnnouncement(describe(before, after));
      return;
    }
    const message = moversOutcomeMessage(out);
    setFeedback(message);
    // Error notices are role="alert" already; only quieter feedback goes to the polite announcer.
    if (message?.tone === 'info') setAnnouncement(message.text);
    if (out.status === 'rejected' && out.error.category === 'rate-limited') {
      setCooldown(true);
      if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
      cooldownTimer.current = setTimeout(() => setCooldown(false), Math.min(Math.max(out.error.retryAfterMs ?? 5_000, 1_000), 60_000));
    }
  }, []);

  const step = useCallback(
    (dir: MoverDirection) =>
      send({ action: 'steps', steps: dir }, (b, a) => `${a.pushes > b.pushes ? 'Pushed a crate' : 'Moved'} ${DIRECTION_LABELS[dir]}. ${a.steps} step${a.steps === 1 ? '' : 's'}, ${a.pushes} push${a.pushes === 1 ? '' : 'es'}.`),
    [send],
  );
  const undo = useCallback(() => send({ action: 'undo' }, (_b, a) => `Undid one step. ${a.steps} step${a.steps === 1 ? '' : 's'} on this level.`), [send]);
  const restart = useCallback(() => send({ action: 'restart' }, (_b, a) => `Level ${a.level} restarted.`), [send]);

  // Keyboard: only while the game is active, only from the page body, the board or the controls.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (latest.current.dialogOpen) return;
      const dir = directionForKey(e);
      if (!dir) return;
      // No focused element (window, body or the document itself) counts as the game page.
      const t = e.target instanceof Node ? e.target : null;
      const inGame = !t || t === document || t === document.body || t === document.documentElement || !!boardRef.current?.contains(t) || !!controlsRef.current?.contains(t);
      if (!inGame) return;
      e.preventDefault(); // arrows would otherwise scroll the page
      void step(dir);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, step]);

  if (session.status === 'finished') return <MoversResult session={session} />;
  if (!model) {
    return (
      <GameStateFrame title={TITLE} gameId="puzzle" gameHref={HOME}>
        <ErrorState title="This board can't be shown" retry={onRefresh}>
          <p className="small">Grooveli sent a board this page can&apos;t draw. Nothing has been changed in your game.</p>
        </ErrorState>
      </GameStateFrame>
    );
  }

  const busy = actions.pending;
  const blocked = cooldown || !active;
  const statusBar = (
    <dl className="game-stats" aria-label="Level progress">
      <div>
        <dt>Level</dt>
        <dd>
          {view.level}/{view.levelCount}
        </dd>
      </div>
      <div>
        <dt>Steps</dt>
        <dd data-testid="movers-steps">{view.steps}</dd>
      </div>
      <div>
        <dt>Pushes</dt>
        <dd data-testid="movers-pushes">{view.pushes}</dd>
      </div>
      <div>
        <dt>Delivered</dt>
        <dd>
          {model.cratesOnTarget}/{model.crates}
        </dd>
      </div>
    </dl>
  );

  const notices = (
    <>
      {levelDone ? (
        <div className="notice notice-success movers-level-done" role="status" data-testid="movers-level-done">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="11" fill="currentColor" opacity="0.15" />
            <path d="M6.5 12.5 L10.5 16.5 L17.5 8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="stack" style={{ ['--gap' as string]: '4px' }}>
            <strong>
              Level {levelDone.level} complete: {levelDone.name}
            </strong>
            <span className="small">
              Delivered in {levelDone.steps} steps with {levelDone.pushes} pushes. Grooveli has saved it and moved you on to level {levelDone.nextLevel}: {levelDone.nextName}.
            </span>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setLevelDone(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}
      {feedback ? <InfoNotice tone={feedback.tone}>{feedback.text}</InfoNotice> : null}
      {refreshError ? (
        <ErrorState title="We couldn't refresh the board" retry={onRefresh}>
          <p className="small">The board shows the last position Grooveli confirmed. Moves are still checked against the server, so nothing can be played twice.</p>
        </ErrorState>
      ) : null}
      {cooldown ? <InfoNotice>Controls are paused for a moment because of the request limit.</InfoNotice> : null}
    </>
  );

  const board = (
    <div ref={boardRef} className="movers-board-frame" tabIndex={0} aria-label="Board. Use the arrow keys or W A S D to move." aria-busy={busy || undefined}>
      <MoversBoard view={view} model={model} description={description} />
    </div>
  );

  const dir = (d: MoverDirection, cls: string, path: string) => (
    <button type="button" className={`movers-dpad-btn ${cls}`} aria-label={`Move ${DIRECTION_LABELS[d]}`} onClick={() => void step(d)} disabled={blocked} data-testid={`movers-${DIRECTION_LABELS[d]}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={path} />
      </svg>
    </button>
  );

  const controls = (
    <div ref={controlsRef} className="stack movers-controls">
      <div className="movers-dpad" role="group" aria-label="Move the mover">
        {dir('U', 'up', 'M12 5 L20 15 H4 Z')}
        {dir('L', 'left', 'M5 12 L15 4 V20 Z')}
        {dir('R', 'right', 'M19 12 L9 4 V20 Z')}
        {dir('D', 'down', 'M12 19 L20 9 H4 Z')}
      </div>
      <div className="row movers-actions">
        <Button onClick={() => void undo()} disabled={blocked || busy || view.steps === 0} aria-describedby="movers-undo-hint">
          Undo step
        </Button>
        <Button onClick={() => (restartNeedsConfirmation(view) ? setConfirmRestart(true) : void restart())} disabled={blocked || busy || view.steps === 0}>
          Restart level
        </Button>
        <Button variant="ghost" onClick={() => setHelp(true)}>
          How to play
        </Button>
      </div>
      <p className="small muted" id="movers-undo-hint">
        Keyboard: arrow keys or W A S D. One press is one step. {busy ? <span className="movers-saving">Saving…</span> : null}
      </p>
    </div>
  );

  const info = (
    <div className="stack">
      <div className="card stack" style={{ ['--gap' as string]: '8px' }}>
        <h2 className="movers-panel-title">Progress</h2>
        <LevelTrack view={view} />
        <p className="small muted">
          {view.solved.length} of {view.levelCount} levels solved. Levels unlock in order: solving one moves you on to the next.
        </p>
        {view.solved.length ? (
          <ul className="movers-solved small" aria-label="Solved levels">
            {view.solved.map((s) => (
              <li key={s.level}>
                Level {s.level}: {s.steps} steps, {s.pushes} pushes
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="card stack" style={{ ['--gap' as string]: '8px' }}>
        <h2 className="movers-panel-title">On the board</h2>
        <MoversLegend />
      </div>
      <p className="small muted">Every move is saved to your Grooveli account as you play. You can leave and carry on later from the Grooveli Movers page.</p>
    </div>
  );

  return (
    <>
      <GameShell
        gameId="puzzle"
        title={TITLE}
        subtitle={
          <>
            Level {view.level} of {view.levelCount}: <strong>{view.levelName}</strong>
          </>
        }
        gameHref={HOME}
        statusBar={statusBar}
        notices={notices}
        board={board}
        controls={controls}
        info={info}
        announcement={announcement}
      />
      <Dialog
        open={confirmRestart}
        onClose={() => setConfirmRestart(false)}
        title="Restart this level?"
        actions={
          <>
            <Button onClick={() => setConfirmRestart(false)}>Keep playing</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmRestart(false);
                void restart();
              }}
            >
              Restart level {view.level}
            </Button>
          </>
        }
      >
        <p>
          This puts every crate on level {view.level} back where it started and clears your {view.steps} step{view.steps === 1 ? '' : 's'} on this level. Levels you have already solved are kept, and it stays the same game.
        </p>
      </Dialog>
      <Dialog open={help} onClose={() => setHelp(false)} title="How to play Grooveli Movers">
        <MoversInstructions />
      </Dialog>
    </>
  );
}

/**
 * The six levels as a track: solved, the one being played, and the ones not
 * reached yet (levels unlock in order). Shape and text, not colour alone, tell
 * them apart.
 */
function LevelTrack({ view }: { view: PuzzleBoardView }) {
  const solved = new Set(view.solved.map((s) => s.level));
  const levels = Array.from({ length: view.levelCount }, (_, i) => i + 1);
  return (
    <ol className="movers-levels" aria-label={`Levels: ${view.solved.length} of ${view.levelCount} solved`} data-testid="movers-levels">
      {levels.map((l) => {
        const state = solved.has(l) ? 'solved' : l === view.level ? 'current' : 'ahead';
        return (
          <li key={l} className={`is-${state}`}>
            <span aria-hidden="true">{state === 'solved' ? '✓' : l}</span>
            <span className="sr-only">
              Level {l}: {state === 'solved' ? 'solved' : state === 'current' ? 'playing now' : 'not reached yet'}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function MoversInstructions() {
  return (
    <div className="stack" style={{ ['--gap' as string]: '10px' }}>
      <ul className="stack" style={{ ['--gap' as string]: '6px', paddingLeft: 20 }}>
        <li>Push every crate onto a delivery spot to finish a level.</li>
        <li>Move with the arrow keys, W A S D, or the on-screen arrows. Each press is one step.</li>
        <li>You can push one crate at a time, and you can&apos;t pull. A crate against a wall can get stuck, so plan ahead.</li>
        <li>Undo takes back your last step; restart puts the level back to its start. Neither starts a new game.</li>
        <li>There are six levels, played in order. Solving one saves it and opens the next.</li>
      </ul>
      <MoversLegend />
    </div>
  );
}

function MoversResult({ session }: { session: PuzzleSession }) {
  const view = session.board;
  const solved = view?.solved ?? [];
  const reason = session.play?.result?.reason ?? null;
  const allSolved = reason === 'all-levels-solved';
  const totals = solved.reduce((t, s) => ({ steps: t.steps + s.steps, pushes: t.pushes + s.pushes }), { steps: 0, pushes: 0 });
  return (
    <GameShell
        gameId="puzzle"
      title={TITLE}
      subtitle={allSolved ? 'Every level delivered' : 'This game has ended'}
      gameHref={HOME}
      announcement={allSolved ? `All ${view?.levelCount ?? solved.length} levels solved.` : 'This game has ended.'}
      board={null}
      result={
        <div className="card stack movers-result" data-testid="movers-result">
          <h2>{allSolved ? `All ${view?.levelCount ?? solved.length} levels solved` : 'Game over'}</h2>
          <p className="muted">
            {allSolved
              ? 'Every crate is delivered. Grooveli has recorded this game as complete.'
              : reason === 'resigned'
                ? 'This game was ended before every level was solved.'
                : 'This game has finished. The levels solved before it ended are listed below.'}
          </p>
          {solved.length ? (
            <table className="table movers-result-table">
              <caption className="sr-only">Solved levels</caption>
              <thead>
                <tr>
                  <th scope="col">Level</th>
                  <th scope="col">Steps</th>
                  <th scope="col">Pushes</th>
                </tr>
              </thead>
              <tbody>
                {solved.map((s) => (
                  <tr key={s.level}>
                    <td>Level {s.level}</td>
                    <td className="mono">{s.steps}</td>
                    <td className="mono">{s.pushes}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  <td className="mono">{totals.steps}</td>
                  <td className="mono">{totals.pushes}</td>
                </tr>
              </tfoot>
            </table>
          ) : null}
          <div className="row">
            <LinkButton href={HOME} variant="primary">
              Back to Grooveli Movers
            </LinkButton>
            <LinkButton href="/games">All games</LinkButton>
          </div>
        </div>
      }
    />
  );
}
