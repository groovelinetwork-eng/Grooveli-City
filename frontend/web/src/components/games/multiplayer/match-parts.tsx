'use client';

/**
 * Parts shared by the Chess and International Draughts screens: player
 * panels with clocks, turn and sync status, move history, draw and resign
 * controls, the waiting lobby, the result card and the move-list
 * alternative to the board. None of them knows a game's rules.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ChessPiece, DraughtsPiece, GameSession } from '@grooveli/frontend-domain/api';
import { Badge, Button } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/widgets';
import { ChessPieceIcon } from '@/components/games/chess/chess-pieces';
import {
  capturedBy,
  CHESS_PIECE_NAME,
  displayClockMs,
  formatClock,
  otherSide,
  seatPlayer,
  SIDE_LABEL,
  sideToMove,
  type BoardSession,
  type MatchSummary,
  type Side,
} from '@/lib/games/multiplayer';

// ── Clock ─────────────────────────────────────────────────────────────────
/**
 * Re-renders a running clock four times a second while the tab is visible.
 * Hidden tabs stop ticking; the clock is recomputed from the server's value
 * on return, so it never drifts away from what the server sent.
 */
function useTicking(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      setNow(Date.now());
      if (!timer) timer = setInterval(() => setNow(Date.now()), 250);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.visibilityState === 'hidden' ? stop() : start());
    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [running]);
  return now;
}

export function ClockFace({ session, side }: { session: BoardSession; side: Side }) {
  return <SeatClock session={session} seat={side} label={SIDE_LABEL[side]} />;
}

/** A seat's clock in any game: counts down locally only for the seat the server says is to move. */
export function SeatClock({ session, seat, label }: { session: GameSession; seat: string; label: string }) {
  const running = session.status === 'active' && !!session.play?.toMove.includes(seat);
  const now = useTicking(running && !!session.play?.clocksMs);
  const ms = displayClockMs(session, seat, now);
  if (ms === null) return null;
  const out = running && ms <= 0;
  const low = ms < 30_000;
  return (
    <div className={`match-clock${running ? ' is-running' : ''}${low ? ' is-low' : ''}`} data-testid={`clock-${seat}`}>
      <span className="sr-only">{label}&apos;s clock: </span>
      <span className="match-clock-time" aria-hidden={out || undefined}>
        {formatClock(ms)}
      </span>
      {out ? <span className="small">Waiting for Grooveli to confirm the time</span> : low && running ? <span className="sr-only"> (low time)</span> : null}
    </div>
  );
}

// ── Players ───────────────────────────────────────────────────────────────
export function SideSwatch({ gameId, side }: { gameId: BoardSession['gameId']; side: Side }) {
  if (gameId === 'chess') {
    const piece: ChessPiece = { colour: side, type: 'k' };
    return (
      <span className="side-swatch">
        <ChessPieceIcon piece={piece} />
      </span>
    );
  }
  const piece: DraughtsPiece = { colour: side, king: false };
  return (
    <span className="side-swatch">
      <svg viewBox="0 0 100 100" className={`dp ${piece.colour === 'w' ? 'dp-w' : 'dp-b'}`} aria-hidden="true" focusable="false">
        <circle className="dp-edge" cx="50" cy="55" r="38" />
        <circle className="dp-face" cx="50" cy="48" r="38" />
        <circle className="dp-ring" cx="50" cy="48" r="27" />
      </svg>
    </span>
  );
}

/** Initials from a display name ("Ada Lovelace" → "AL"); a neutral mark when there is none. */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0]![0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : '')).toUpperCase();
}

/**
 * A player's avatar: their initials (Grooveli sends no photo with a game), with
 * the piece they play as a corner badge. Decorative; the name is given as text.
 */
export function PlayerAvatar({ name, badge, tone }: { name: string | null; badge?: ReactNode; tone?: string }) {
  return (
    <span className={`match-avatar${tone ? ` is-${tone}` : ''}`} aria-hidden="true">
      <span className="match-avatar-initials">{initials(name)}</span>
      {badge ? <span className="match-avatar-badge">{badge}</span> : null}
    </span>
  );
}

export function PlayerPanel({ session, side, viewerId, position }: { session: BoardSession; side: Side; viewerId: string; position: 'top' | 'bottom' }) {
  const player = seatPlayer(session, side);
  const toMove = sideToMove(session) === side;
  const practice = session.play?.controlsEverySeat;
  const you = !!player && player.playerId === viewerId;
  const offered = !!session.play?.drawOfferBy && session.play.drawOfferBy === player?.playerId && !practice;
  return (
    <div className={`match-player is-${position} is-side-${side}${toMove ? ' is-to-move' : ''}${you ? ' is-you' : ''}`} data-testid={`player-${side}`}>
      {practice ? <SideSwatch gameId={session.gameId} side={side} /> : <PlayerAvatar name={player?.name ?? null} tone={side} badge={<SideSwatch gameId={session.gameId} side={side} />} />}
      <div className="match-player-name">
        <strong>{practice ? SIDE_LABEL[side] : (player?.name ?? 'Waiting for a player')}</strong>
        <span className="small muted">
          {practice ? 'You play both sides' : `${SIDE_LABEL[side]}${you ? ' · you' : ''}`}
          {offered ? ' · offered a draw' : ''}
        </span>
        <CapturedTray session={session} side={side} />
      </div>
      {toMove ? (
        <Badge tone="primary">
          <span className="match-dot" aria-hidden="true" /> To move
        </Badge>
      ) : null}
      <ClockFace session={session} side={side} />
    </div>
  );
}

/**
 * Opponent pieces this side has taken, read from the server's position:
 * chess shows the taken pieces (most valuable first) and their points,
 * draughts the number of discs taken. Shown from the first capture on.
 */
export function CapturedTray({ session, side }: { session: BoardSession; side: Side }) {
  const taken = capturedBy(session, side);
  if (!taken) return null;
  const victim = otherSide(side);
  const label =
    taken.total === 0
      ? `${SIDE_LABEL[side]} has not taken any pieces yet`
      : session.gameId === 'chess'
        ? `${SIDE_LABEL[side]} has taken ${taken.pieces.map((p) => `${p.count} ${CHESS_PIECE_NAME[p.type]}${p.count > 1 ? 's' : ''}`).join(', ')}`
        : `${SIDE_LABEL[side]} has taken ${taken.total} ${taken.total === 1 ? 'piece' : 'pieces'}`;
  return (
    <span className={`match-captured${taken.total === 0 ? ' is-empty' : ''}`} data-testid={`captured-${side}`} aria-label={label} role="img">
      {taken.total === 0 ? (
        <span className="match-captured-none" aria-hidden="true">
          No captures
        </span>
      ) : session.gameId === 'chess' ? (
        <>
          {taken.pieces.map((p) => (
            <span key={p.type} className="match-captured-group" aria-hidden="true">
              {Array.from({ length: p.count }, (_, i) => (
                <span key={i} className="match-captured-piece">
                  <ChessPieceIcon piece={{ colour: victim, type: p.type }} />
                </span>
              ))}
            </span>
          ))}
          <span className="match-captured-count" aria-hidden="true">
            +{taken.points}
          </span>
        </>
      ) : (
        <>
          <span className="match-captured-piece is-disc" aria-hidden="true">
            <svg viewBox="0 0 100 100" className={`dp ${victim === 'w' ? 'dp-w' : 'dp-b'}`} focusable="false">
              <circle className="dp-edge" cx="50" cy="55" r="38" />
              <circle className="dp-face" cx="50" cy="48" r="38" />
              <circle className="dp-ring" cx="50" cy="48" r="27" />
            </svg>
          </span>
          <span className="match-captured-count" aria-hidden="true">
            × {taken.total} taken
          </span>
        </>
      )}
    </span>
  );
}

// ── Sync status ───────────────────────────────────────────────────────────
export function SyncStatus({ session, fetching, failed, onRefresh }: { session: GameSession; fetching: boolean; failed: boolean; onRefresh: () => void }) {
  const live = session.kind === 'multiplayer' && (session.status === 'active' || session.status === 'waiting');
  let text: string;
  if (failed) text = 'Connection problem: showing the last position Grooveli confirmed.';
  else if (!live) text = session.status === 'finished' ? 'Final position.' : 'Saved after every move.';
  else if (session.status === 'waiting') text = fetching ? 'Checking for players…' : 'Up to date. Checks for new players every few seconds.';
  else text = fetching ? 'Checking for new moves…' : 'Up to date. Checks for new moves every few seconds.';
  return (
    <p className={`small match-sync${failed ? ' is-error' : ''}`} data-testid="sync-status">
      <span className="match-sync-dot" aria-hidden="true" /> {text}{' '}
      {failed || !live ? (
        <button type="button" className="game-link-btn" onClick={onRefresh}>
          Refresh
        </button>
      ) : null}
    </p>
  );
}

// ── Move history ──────────────────────────────────────────────────────────
/** Moves in the server's order, paired White/Black (White moves first in both games). */
export function MoveHistory({ moves, label }: { moves: readonly string[]; label: string }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight; // newest in view; no animation
  }, [moves.length]);
  const pairs: [string, string | undefined][] = [];
  for (let i = 0; i < moves.length; i += 2) pairs.push([moves[i]!, moves[i + 1]]);
  return (
    <div className="stack" style={{ ['--gap' as string]: '6px' }}>
      <h2 className="match-panel-title">{label}</h2>
      {pairs.length ? (
        <ol ref={ref} className="match-history" tabIndex={0} aria-label={`${label}, ${moves.length} so far`} data-testid="move-history">
          {pairs.map(([w, b], i) => (
            <li key={i}>
              <span className="match-history-no" aria-hidden="true">
                {i + 1}.
              </span>
              <span>
                <span className="sr-only">White </span>
                {w}
              </span>
              <span>
                {b ? (
                  <>
                    <span className="sr-only">, Black </span>
                    {b}
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">No moves yet.</p>
      )}
    </div>
  );
}

// ── Move list alternative ─────────────────────────────────────────────────
/** Every legal move as a list, for players who can't use the board (small screens, assistive technology). */
export function MoveListPicker({ options, onPlay }: { options: { value: string; label: string }[]; onPlay: (value: string) => void }) {
  const id = useId();
  const [value, setValue] = useState('');
  const current = options.some((o) => o.value === value) ? value : '';
  return (
    <details className="move-list-alt">
      <summary>Choose a move from a list</summary>
      <div className="row" style={{ marginTop: 8 }}>
        <label htmlFor={id} className="sr-only">
          Legal moves
        </label>
        <select id={id} className="select" value={current} onChange={(e) => setValue(e.target.value)} data-testid="move-list">
          <option value="">Choose a move ({options.length} legal)</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Button
          variant="primary"
          size="sm"
          disabled={!current}
          onClick={() => {
            onPlay(current);
            setValue('');
          }}
        >
          Play move
        </Button>
      </div>
    </details>
  );
}

// ── Draw and resign ───────────────────────────────────────────────────────
export interface MatchActionState {
  canResign: boolean;
  canOffer: boolean;
  canAnswer: boolean;
  offeredByMe: boolean;
  practice: boolean;
  pending: boolean;
}

export function MatchActions({
  state,
  onResign,
  onDraw,
  onFlip,
  resignNote,
}: {
  state: MatchActionState;
  onResign: () => void;
  onDraw: (a: 'offer' | 'accept' | 'decline') => void;
  /** Omit for games without a board to turn round (Ludo turns its board to your colour itself). */
  onFlip?: () => void;
  /** What resigning does in this game (default: the two-player wording). */
  resignNote?: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const { canResign, canOffer, canAnswer, offeredByMe, practice, pending } = state;
  return (
    <div className="stack match-actions">
      {canAnswer ? (
        <div className="notice match-draw-offer" role="status" data-testid="draw-offer">
          <strong>Your opponent offers a draw.</strong>
          <div className="row">
            <Button size="sm" variant="primary" onClick={() => onDraw('accept')} disabled={pending}>
              Accept draw
            </Button>
            <Button size="sm" onClick={() => onDraw('decline')} disabled={pending}>
              Decline
            </Button>
          </div>
        </div>
      ) : null}
      {offeredByMe ? <p className="small muted">You offered a draw. Waiting for your opponent to answer.</p> : null}
      <div className="row">
        {canOffer ? (
          <Button onClick={() => onDraw('offer')} disabled={pending}>
            Offer a draw
          </Button>
        ) : null}
        {canResign ? (
          <Button variant="danger" onClick={() => setConfirm(true)} disabled={pending}>
            {practice ? 'End practice game' : 'Resign'}
          </Button>
        ) : null}
        {onFlip ? (
          <Button variant="ghost" onClick={onFlip} aria-label="Flip the board">
            Flip board
          </Button>
        ) : null}
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={practice ? 'End this practice game?' : 'Resign this game?'}
        actions={
          <>
            <Button onClick={() => setConfirm(false)}>Keep playing</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirm(false);
                onResign();
              }}
              data-testid="confirm-resign"
            >
              {practice ? 'End game' : 'Resign'}
            </Button>
          </>
        }
      >
        <p>{practice ? 'The practice game ends now and is not counted as a win or loss. You can start another from the game page.' : (resignNote ?? 'Your opponent wins this game. This cannot be undone.')}</p>
      </Dialog>
    </div>
  );
}

// ── Result ────────────────────────────────────────────────────────────────
export function MatchResultCard({ summary, actions, children }: { summary: Pick<MatchSummary, 'headline' | 'detail' | 'tone'>; actions: ReactNode; children?: ReactNode }) {
  return (
    <div className={`card match-result is-${summary.tone}`} role="status" data-testid="match-result">
      <div>
        <h2>{summary.headline}</h2>
        <p className="muted">{summary.detail}</p>
        {children}
      </div>
      <div className="row">{actions}</div>
    </div>
  );
}
