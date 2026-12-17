'use client';

/**
 * Ludo game screen (API mode). The Grooveli server rolls the dice, lists the
 * tokens that may move, moves them, passes turns, takes players out and
 * decides the result. This screen shows the last session the server sent
 * (merged forwards by seq) and sends one action at a time — `roll`, or
 * `move` with a token the server listed — with the seq of the position on
 * screen. Nothing is rolled, moved or resent locally: a conflict or an
 * unconfirmed action refreshes the board and asks the player to look again.
 *
 * Sync is the shared G02 hook: waiting and active online games poll every
 * few seconds (paused in hidden tabs, backing off on errors and Retry-After);
 * practice games refresh after each action.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gameActions, type LudoMove, type LudoSession } from '@grooveli/frontend-domain/api';
import { Badge, Button, InfoNotice, LinkButton } from '@/components/ui/primitives';
import { GameShell, GameStateFrame } from '@/components/games/game-shell';
import { MatchActions, MatchResultCard, PlayerAvatar, SeatClock, SyncStatus } from '@/components/games/multiplayer/match-parts';
import { ColourSwatch, LudoBoardArt, placeSummary, TokenLayer, type BoardToken } from '@/components/games/ludo/ludo-board';
import { LudoDice } from '@/components/games/ludo/ludo-dice';
import { LudoFireworks } from '@/components/games/ludo/ludo-fireworks';
import { useReducedMotion } from '@/lib/hooks/use-reduced-motion';
import { GAME_COPY, gamePath } from '@/lib/games/catalogue';
import { useGameActions } from '@/lib/games/hooks';
import {
  COLOUR_EMBLEM,
  COLOUR_LABEL,
  colourOutcomeText,
  colourPlayer,
  colourStatus,
  colourToMove,
  dicePhase,
  isPractice,
  EMBLEM_LABEL,
  lastActionText,
  LUDO_STEP_MS,
  ludoTopology,
  ludoTurnText,
  ludoWalk,
  ludoWinner,
  placeTokens,
  summariseLudoResult,
  tokenLabel,
  tokenPlace,
  tokensHome,
  viewerColours,
  viewerStillPlaying,
  viewTurns,
  who,
  type LudoColour,
  type LudoTopology,
} from '@/lib/games/ludo';
import { actionFeedback, incrementText, type ActionFeedback } from '@/lib/games/multiplayer';

interface ScreenProps {
  session: LudoSession;
  viewerId: string;
  fetching: boolean;
  refreshError: boolean;
  onRefresh: () => void;
  justStarted: boolean;
  dismissStarted: () => void;
}

export function LudoScreen(props: ScreenProps) {
  const { session } = props;
  const name = GAME_COPY.ludo.name;
  const home = gamePath('ludo');
  const topology = session.board ? ludoTopology(session.board.board) : null;
  if (!session.board || !session.play || !topology) return null;
  if (!topology.ok) {
    return (
      <GameStateFrame title={name} gameId="ludo" gameHref={home}>
        <InfoNotice tone="error">
          This Ludo board can&apos;t be drawn here: Grooveli sent {topology.reason}, which this page doesn&apos;t support. Nothing has been changed in the game.
        </InfoNotice>
      </GameStateFrame>
    );
  }
  return <LudoPlay {...props} topo={topology.topology} />;
}

function LudoPlay({ session, viewerId, fetching, refreshError, onRefresh, justStarted, dismissStarted, topo }: ScreenProps & { topo: LudoTopology }) {
  const name = GAME_COPY.ludo.name;
  const home = gamePath('ludo');
  const board = session.board!;
  const play = session.play!;
  const practice = session.kind === 'practice';
  const actions = useGameActions(session.sessionId);
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [cooldown, setCooldown] = useState(false);
  const [sending, setSending] = useState<'roll' | 'move' | null>(null);
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (cooldownTimer.current && clearTimeout(cooldownTimer.current)), []);

  // A selection belongs to the position it was made on: a new seq clears it.
  const [selection, setSelection] = useState<{ seq: number; token: number } | null>(null);
  const selected = selection && selection.seq === play.seq ? selection.token : null;

  const mine = viewerColours(session);
  const toMove = colourToMove(session);
  const phase = dicePhase(session);
  const movable = useMemo(() => (phase === 'move' ? new Set(board.movableTokens) : new Set<number>()), [phase, board.movableTokens]);
  const locked = actions.pending || cooldown || session.status !== 'active';
  const turns = viewTurns(topo, mine[0] ?? null);

  const handleOutcome = useCallback((out: Parameters<typeof actionFeedback>[0], what: string) => {
    if (out.status === 'applied') {
      setFeedback(null);
      return;
    }
    const message = actionFeedback(out, what);
    setFeedback(message);
    if (message) setAnnouncement(message.text);
    if (out.status === 'rejected' && out.error.category === 'rate-limited') {
      setCooldown(true);
      if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
      cooldownTimer.current = setTimeout(() => setCooldown(false), Math.min(Math.max(out.error.retryAfterMs ?? 5_000, 1_000), 60_000));
    }
  }, []);

  const latest = useRef({ actions, cooldown, seq: play.seq });
  latest.current = { actions, cooldown, seq: play.seq };
  const send = useCallback(
    async (move: LudoMove) => {
      const { actions: a, cooldown: cooling, seq } = latest.current;
      if (cooling || a.pending) return; // one action at a time; the runner also refuses overlaps
      setSending(move.action);
      const out = await a.move('ludo', move, seq);
      setSending(null);
      setSelection(null);
      handleOutcome(out, move.action === 'roll' ? 'Your roll' : 'Your move');
    },
    [handleOutcome],
  );

  const roll = () => void send({ action: 'roll' });
  const moveToken = (token: number) => {
    if (!movable.has(token)) return;
    void send({ action: 'move', token });
  };
  const pick = (_colour: LudoColour, token: number) => {
    if (locked || !movable.has(token)) return;
    if (selected === token) moveToken(token);
    else setSelection({ seq: play.seq, token });
  };

  // Escape clears a selection.
  useEffect(() => {
    if (selected === null) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelection(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  // Announce each new action the server reports, and whose turn it is.
  const seenSeq = useRef(play.seq);
  useEffect(() => {
    if (play.seq <= seenSeq.current) return;
    seenSeq.current = play.seq;
    const what = lastActionText(session, viewerId, topo);
    const next = session.status === 'active' ? ludoTurnText(session, viewerId) : '';
    setAnnouncement([what, next ? `${next}.` : ''].filter(Boolean).join(' '));
  }, [play.seq, session, viewerId, topo]);

  const summary = summariseLudoResult(session, viewerId);
  const wasFinished = useRef(session.status === 'finished');
  useEffect(() => {
    if (session.status === 'finished' && !wasFinished.current && summary) setAnnouncement(`Game over. ${summary.headline}. ${summary.detail}`);
    wasFinished.current = session.status === 'finished';
  }, [session.status, summary]);

  const placed = useMemo(() => placeTokens(topo, board, turns), [topo, board, turns]);
  const last = board.last;

  // Walk the moved token square by square (display only: the server's position is already final).
  const reducedMotion = useReducedMotion();
  const walk = useMemo(() => ludoWalk(topo, board, turns), [topo, board, turns]);
  const [walkSeen, setWalkSeen] = useState(play.seq);
  const [walkStep, setWalkStep] = useState<{ seq: number; step: number } | null>(null);
  if (play.seq !== walkSeen) {
    setWalkSeen(play.seq);
    setWalkStep(walk && play.seq > walkSeen && !reducedMotion && walk.points.length > 1 ? { seq: play.seq, step: 0 } : null);
  }
  const walking = walk && walkStep && walkStep.seq === play.seq && walkStep.step < walk.points.length - 1 ? walkStep.step : null;
  useEffect(() => {
    if (walking === null || !walk) return;
    const timer = setTimeout(() => setWalkStep((s) => (s && s.seq === play.seq ? { ...s, step: s.step + 1 } : s)), walking === 0 ? 40 : LUDO_STEP_MS);
    return () => clearTimeout(timer);
  }, [walking, walk, play.seq]);
  const landing = walk ? walk.points[walk.points.length - 1]! : null;

  const tokens: BoardToken[] = placed.map((t) => {
    const isWalker = walking !== null && walk && t.colour === walk.colour && t.token === walk.token;
    const isCaptured = walking !== null && walk && landing && walk.captured.some((c) => c.colour === t.colour && c.token === t.token);
    return {
      ...t,
      ...(isWalker ? { at: walk.points[walking]!, scale: 0.8, sharing: 0, stepping: true } : null),
      ...(isCaptured ? { at: landing, scale: 0.8, sharing: 0 } : null),
      movable: phase === 'move' && t.colour === toMove && movable.has(t.token),
      selected: t.colour === toMove && selected === t.token,
      lastMoved: !!last && last.seat === t.colour && last.token === t.token && last.to === t.position,
    };
  });

  // Fireworks for the winner when the game ends while this screen is open.
  const winner = ludoWinner(session);
  const [celebrate, setCelebrate] = useState(false);
  const celebrated = useRef(session.status === 'finished');
  useEffect(() => {
    if (session.status !== 'finished' || celebrated.current) return;
    celebrated.current = true;
    if (winner) setCelebrate(true);
  }, [session.status, winner]);

  const can = gameActions(session, viewerId);
  const stillPlaying = viewerStillPlaying(session);
  const inPlay = board.colours.filter((c) => colourStatus(session, c) === 'playing');
  const rolling = sending === 'roll';
  const diceValue = board.dice ?? last?.roll ?? null;
  const diceIsCurrent = board.dice !== null;
  const lastText = lastActionText(session, viewerId, topo);

  const notices = (
    <>
      {justStarted && session.status === 'active' ? (
        <div className="notice notice-success" role="status">
          <span>
            <strong>The game has started.</strong> {mine.length === 1 ? `You play ${COLOUR_LABEL[mine[0]!]}.` : ''}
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
        >
          {!practice ? (
            <ul className="ludo-result-list" data-testid="result-players">
              {board.colours.map((c) => (
                <li key={c}>
                  <ColourSwatch colour={c} size={20} />
                  <span>{who(session, c, viewerId)}</span>
                  <span className="muted small">{colourOutcomeText(session, c)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </MatchResultCard>
      ) : null}
      {mine.length && !stillPlaying && session.status === 'active' ? (
        <InfoNotice>You are out of this game. You can keep watching while the others play on.</InfoNotice>
      ) : null}
      {feedback ? <InfoNotice tone={feedback.tone}>{feedback.text}</InfoNotice> : null}
      {cooldown ? <InfoNotice>Actions are paused for a moment because of the request limit.</InfoNotice> : null}
    </>
  );

  const boardColumn = (
    <div className="ludo-board-col">
      <div className="ludo-board" role="group" aria-label={`Ludo board. ${inPlay.map((c) => `${COLOUR_LABEL[c]}: ${placeSummary(board, c, topo)}`).join('. ')}.`} data-testid="ludo-board">
        <LudoBoardArt topo={topo} inPlay={board.colours.filter((c) => !board.outColours.includes(c))} turns={turns} />
        <TokenLayer tokens={tokens} topo={topo} locked={locked} onPick={pick} />
        {celebrate && winner ? <LudoFireworks colour={winner} winnerName={who(session, winner, viewerId)} allHome={play.result?.reason === 'all-tokens-home'} reducedMotion={reducedMotion} onDone={() => setCelebrate(false)} /> : null}
      </div>
    </div>
  );

  const controls = (
    <div className="stack">
      <SyncStatus session={session} fetching={fetching} failed={refreshError} onRefresh={onRefresh} />
      {session.status === 'active' ? (
        <section className={`card ludo-dice-panel${toMove ? ` is-${toMove}` : ''}`} aria-label="Dice" data-testid="dice-panel">
          <div className="ludo-dice-row">
            <LudoDice value={rolling ? null : diceValue} rolling={rolling} current={diceIsCurrent} colour={toMove ?? last?.seat ?? null} />
            <div className="stack" style={{ ['--gap' as string]: '4px' }}>
              <p className="ludo-dice-caption" data-testid="dice-caption">
                {rolling ? 'Rolling…' : diceIsCurrent ? `${toMove ? who(session, toMove, viewerId) : ''} rolled ${board.dice}` : lastText ?? 'No roll yet'}
              </p>
              {board.sixesInARow > 0 && session.status === 'active' ? (
                <p className="small muted" data-testid="sixes">
                  {board.sixesInARow === 1 ? 'One 6' : 'Two 6s'} in a row this turn. A third ends the turn.
                </p>
              ) : null}
            </div>
          </div>
          {phase === 'roll' ? (
            <Button variant="primary" className="ludo-roll" onClick={roll} pending={rolling} disabled={locked} data-testid="roll-dice">
              {rolling ? 'Rolling…' : practice && toMove ? `Roll for ${COLOUR_LABEL[toMove]}` : 'Roll the dice'}
            </Button>
          ) : null}
          {phase === 'move' && toMove ? (
            <TokenPicker session={session} colour={toMove} topo={topo} movable={movable} selected={selected} locked={locked} onSelect={(t) => setSelection({ seq: play.seq, token: t })} onMove={moveToken} viewerId={viewerId} />
          ) : null}
          {phase === 'wait' && toMove ? <p className="small muted">Waiting for {who(session, toMove, viewerId)} to {board.dice === null ? 'roll' : 'move'}.</p> : null}
        </section>
      ) : null}
      {session.status === 'active' && (practice || stillPlaying) ? (
        <MatchActions
          state={{ canResign: can.resign && (practice || stillPlaying), canOffer: false, canAnswer: false, offeredByMe: false, practice, pending: actions.pending }}
          onResign={() => void actions.resign().then((out) => handleOutcome(out, 'Resigning'))}
          onDraw={() => undefined}
          resignNote={inPlay.length > 2 ? 'You are out of this game; the other players carry on without you. This cannot be undone.' : 'The other player wins this game. This cannot be undone.'}
        />
      ) : null}
    </div>
  );

  const info = (
    <div className="stack">
      <section className="card stack ludo-players" aria-labelledby="ludo-players-title" style={{ ['--gap' as string]: '8px' }}>
        <h2 id="ludo-players-title" className="match-panel-title">
          {practice ? 'Colours' : 'Players'}
        </h2>
        <ul className="stack" style={{ ['--gap' as string]: '6px' }}>
          {board.colours.map((c) => (
            <PlayerRow key={c} session={session} colour={c} viewerId={viewerId} topo={topo} />
          ))}
        </ul>
      </section>
      <details className="card ludo-positions" data-testid="token-positions">
        <summary>Where every token is</summary>
        <ul>
          {inPlay.map((c) => (
            <li key={c}>
              <strong>{COLOUR_LABEL[c]}</strong> ({EMBLEM_LABEL[COLOUR_EMBLEM[c]]} tokens):
              <ul>
                {(board.tokens[c] ?? []).map((p, i) => (
                  <li key={i}>{tokenLabel(c, i, tokenPlace(topo, c, p, board.squares[c]?.[i]), topo)}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </details>
      <p className="small muted">
        {practice
          ? 'Practice game: you play every colour, with no clock. There is no computer opponent. It is saved as you play.'
          : `Online game. ${incrementText(session) ? `Clock: ${incrementText(session)?.replace('each move', 'for each roll and move')}.` : 'No clock.'} The server rolls the dice and keeps the official time; the clocks here count down between updates.`}
      </p>
    </div>
  );

  return (
    <GameShell
      gameId="ludo"
      title={name}
      subtitle={practice ? 'Practice: you play every colour' : session.status === 'finished' ? 'Finished game' : 'Online game'}
      gameHref={home}
      statusBar={
        <p className="match-turn" data-testid="turn-status">
          {toMove ? <ColourSwatch colour={toMove} size={22} /> : null} {session.status === 'finished' ? 'Game over' : ludoTurnText(session, viewerId)}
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

function PlayerRow({ session, colour, viewerId, topo }: { session: LudoSession; colour: LudoColour; viewerId: string; topo: LudoTopology }) {
  const board = session.board!;
  const practice = isPractice(session);
  const player = colourPlayer(session, colour);
  const you = player?.playerId === viewerId;
  const status = colourStatus(session, colour);
  const toMove = colourToMove(session) === colour;
  const outcome = colourOutcomeText(session, colour);
  return (
    <li className={`ludo-player is-${colour}${toMove ? ' is-to-move' : ''}${status === 'out' || status === 'left' ? ' is-out' : ''}`} data-testid={`player-${colour}`}>
      {practice ? <ColourSwatch colour={colour} /> : <PlayerAvatar name={player?.name ?? null} tone={colour} badge={<ColourSwatch colour={colour} size={18} />} />}
      <div className="match-player-name">
        <strong>{practice ? COLOUR_LABEL[colour] : (player?.name ?? 'Player')}</strong>
        <span className="small muted">
          {practice ? 'You play this colour' : `${COLOUR_LABEL[colour]}${you ? ' · you' : ''}`} · {tokensHome(board, colour, topo.home)} of 4 home
        </span>
        {toMove ? (
          <Badge tone="primary">
            <span className="match-dot" aria-hidden="true" /> {board.dice === null ? 'To roll' : 'To move'}
          </Badge>
        ) : outcome ? (
          <Badge>{outcome}</Badge>
        ) : null}
      </div>
      <SeatClock session={session} seat={colour} label={COLOUR_LABEL[colour]} />
    </li>
  );
}

/** Large buttons for the tokens of the colour to move: the alternative to tapping small tokens on the board. */
function TokenPicker({
  session,
  colour,
  topo,
  movable,
  selected,
  locked,
  onSelect,
  onMove,
  viewerId,
}: {
  session: LudoSession;
  colour: LudoColour;
  topo: LudoTopology;
  movable: ReadonlySet<number>;
  selected: number | null;
  locked: boolean;
  onSelect: (token: number) => void;
  onMove: (token: number) => void;
  viewerId: string;
}) {
  const board = session.board!;
  const positions = board.tokens[colour] ?? [];
  return (
    <div className="stack ludo-picker" style={{ ['--gap' as string]: '6px' }}>
      <p className="small">
        <strong>{who(session, colour, viewerId) === 'You' ? 'Choose a token to move' : `Choose a ${COLOUR_LABEL[colour]} token to move`}</strong> ({movable.size} can move). Tap a highlighted token on the board, or use these buttons.
      </p>
      <ul className="ludo-picker-list" data-testid="token-picker">
        {positions.map((p, i) => {
          const place = tokenPlace(topo, colour, p, board.squares[colour]?.[i]);
          const can = movable.has(i);
          return (
            <li key={i} className={selected === i ? 'is-selected' : undefined}>
              <button type="button" className="ludo-picker-token" onClick={() => onSelect(i)} disabled={!can || locked} aria-pressed={selected === i} aria-label={`Select ${tokenLabel(colour, i, place, topo)}`}>
                <ColourSwatch colour={colour} size={26} />
                <span>
                  Token {i + 1}
                  <span className="small muted"> · {pickerPlace(place, topo)}</span>
                </span>
              </button>
              <Button size="sm" variant={selected === i ? 'primary' : 'default'} disabled={!can || locked} onClick={() => onMove(i)} data-testid={`move-token-${i}`} aria-label={`Move ${tokenLabel(colour, i, place, topo)}`}>
                {can ? 'Move' : 'Can’t move'}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Short place text for the token buttons. */
function pickerPlace(place: ReturnType<typeof tokenPlace>, topo: LudoTopology): string {
  switch (place.kind) {
    case 'yard':
      return 'in the yard';
    case 'home':
      return 'home';
    case 'column':
      return `home column, step ${place.step} of ${topo.homeColumn}`;
    case 'loop':
      return place.step === 0 ? 'on the start square' : `${place.step} ${place.step === 1 ? 'step' : 'steps'} along`;
  }
}
