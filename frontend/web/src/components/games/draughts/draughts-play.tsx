'use client';

/**
 * International Draughts (10×10, squares 1–50) board and move input. The
 * position comes only from the server's FEN; which pieces may move, where
 * they may go and which pieces a capture takes come only from the server's
 * `legalMoves` — so compulsory and maximum capture are whatever the server
 * lists. A move is sent whole (from, to, and `takes` only when two capture
 * routes join the same squares); individual jumps are never sent.
 */
import { memo, useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { draughtsMustCapture, draughtsSquareToCell, draughtsTargets, parseDraughtsFen, type DraughtsMove, type DraughtsPiece, type DraughtsPlayed, type DraughtsSession } from '@grooveli/frontend-domain/api';
import { Button, InfoNotice } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/widgets';
import { useBoardNavigation, type NavCell } from '@/components/games/board/board-nav';
import { MoveListPicker } from '@/components/games/multiplayer/match-parts';
import { bottomSide, draughtsChoices, draughtsMovable, draughtsNotation, draughtsPayload, draughtsRouteLabel, SIDE_LABEL, sideToMove, viewerMoves } from '@/lib/games/multiplayer';

export interface DraughtsPlayProps {
  session: DraughtsSession;
  flipped: boolean;
  locked: boolean;
  sendMove: (move: DraughtsMove, seq: number) => Promise<void>;
  announce: (text: string) => void;
  notify: (text: string) => void;
}

const pieceText = (p: DraughtsPiece) => `${SIDE_LABEL[p.colour]} ${p.king ? 'king' : 'man'}`;

function DiscImpl({ piece }: { piece: DraughtsPiece }) {
  return (
    <svg viewBox="0 0 100 100" className={`dp ${piece.colour === 'w' ? 'dp-w' : 'dp-b'}`} aria-hidden="true" focusable="false">
      <circle className="dp-edge" cx="50" cy="55" r="38" />
      <circle className="dp-face" cx="50" cy="48" r="38" />
      <circle className="dp-ring" cx="50" cy="48" r="27" />
      <circle className="dp-ring dp-ring-inner" cx="50" cy="48" r="16" />
      <path className="dp-shine" d="M24 36 A30 30 0 0 1 58 19" />
      {piece.king ? <path className="dp-crown" d="M30 59 L28 36 L40 46 L50 29 L60 46 L72 36 L70 59 Z" /> : null}
    </svg>
  );
}
/** A draughts piece; kings carry a crown so they differ by shape, not colour. */
export const DraughtsPieceIcon = memo(DiscImpl, (a, b) => a.piece.colour === b.piece.colour && a.piece.king === b.piece.king);

export function DraughtsPlay({ session, flipped, locked, sendMove, announce, notify }: DraughtsPlayProps) {
  const board = session.board!;
  const seq = session.play!.seq;
  const parsed = useMemo(() => parseDraughtsFen(board.fen), [board.fen]);
  const bottom = bottomSide(session, flipped);
  const turn = sideToMove(session);
  const canAct = viewerMoves(session, turn) && !locked;
  const mustCapture = draughtsMustCapture(board);

  const [selected, setSelected] = useState<{ square: number; seq: number } | null>(null);
  const [routes, setRoutes] = useState<{ choices: DraughtsPlayed[]; seq: number } | null>(null);
  const [preview, setPreview] = useState<number[] | null>(null);
  const sel = selected && selected.seq === seq && canAct ? selected.square : null;
  useEffect(() => {
    if (routes && routes.seq !== seq) {
      setRoutes(null);
      setPreview(null);
      notify('The position changed before you chose a capture route, so nothing was played. Choose your move again.');
    }
  }, [routes, seq, notify]);

  const movable = useMemo(() => (canAct ? draughtsMovable(board) : new Set<number>()), [board, canAct]);
  const targets = useMemo(() => new Set(sel ? draughtsTargets(board, sel) : []), [board, sel]);
  const lastTaken = useMemo(() => new Set(board.lastMove?.takes ?? []), [board.lastMove]);

  const submit = useCallback(
    (route: DraughtsPlayed) => {
      setSelected(null);
      setRoutes(null);
      setPreview(null);
      void sendMove(draughtsPayload(board, route), seq);
    },
    [board, sendMove, seq],
  );

  const onSquare = useCallback(
    (sq: number) => {
      if (!canAct) return;
      if (sel !== null) {
        if (sq === sel) {
          setSelected(null);
          announce('Selection cleared.');
          return;
        }
        if (targets.has(sq)) {
          const choices = draughtsChoices(board, sel, sq);
          if (choices.length > 1) setRoutes({ choices, seq });
          else if (choices[0]) submit(choices[0]);
          return;
        }
      }
      const piece = parsed?.pieces.get(sq);
      if (movable.has(sq) && piece) {
        setSelected({ square: sq, seq });
        const n = draughtsTargets(board, sq).length;
        announce(`${pieceText(piece)} on ${sq} selected. ${n} destination${n === 1 ? '' : 's'}.`);
        return;
      }
      if (piece && piece.colour === turn && mustCapture) {
        announce(`The ${pieceText(piece).toLowerCase()} on ${sq} can't move: a capture is compulsory elsewhere.`);
      }
      if (sel !== null) {
        setSelected(null);
        announce(`${sq} is not a destination for that piece. Selection cleared.`);
      }
    },
    [canAct, sel, targets, board, seq, submit, parsed, movable, announce, turn, mustCapture],
  );

  // Every square on screen; only the 50 dark squares are playable.
  const cells = useMemo(() => {
    const list: { square: number; row: number; col: number }[] = [];
    for (let sq = 1; sq <= 50; sq++) {
      const { row, col } = draughtsSquareToCell(sq);
      list.push(bottom === 'w' ? { square: sq, row, col } : { square: sq, row: 9 - row, col: 9 - col });
    }
    return list;
  }, [bottom]);
  const navCells = useMemo<NavCell[]>(() => cells.map((c) => ({ key: String(c.square), row: c.row, col: c.col })), [cells]);
  const firstMovable = [...movable].sort((a, b) => a - b)[0];
  const nav = useBoardNavigation(navCells, firstMovable ? String(firstMovable) : null);

  if (!parsed) {
    return <InfoNotice tone="error">Grooveli sent a draughts position this page can&apos;t draw. Nothing has been changed in your game.</InfoNotice>;
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && sel !== null) {
      e.preventDefault();
      setSelected(null);
      announce('Selection cleared.');
      return;
    }
    nav.onKeyDown(e);
  };

  const byPos = new Map(cells.map((c) => [`${c.row}:${c.col}`, c.square]));
  const grid: ReactNode[] = [];
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 10; c++) {
      const sq = byPos.get(`${r}:${c}`);
      if (sq === undefined) {
        grid.push(<div key={`l${r}-${c}`} className="db-sq is-light" aria-hidden="true" />);
        continue;
      }
      const piece = parsed.pieces.get(sq) ?? null;
      const isSel = sel === sq;
      const isTarget = targets.has(sq);
      const isLast = board.lastMove?.from === sq || board.lastMove?.to === sq;
      const wasTaken = lastTaken.has(sq) && !piece;
      const isPreview = !!preview?.includes(sq);
      const canMove = movable.has(sq);
      const states = [isSel && 'selected', canMove && !isSel && (mustCapture ? 'must capture' : 'can move'), isTarget && 'destination', isLast && 'last move', wasTaken && 'piece captured here on the last move', isPreview && 'taken by this route']
        .filter(Boolean)
        .join(', ');
      grid.push(
        <button
          key={sq}
          ref={nav.cellRef(String(sq))}
          type="button"
          tabIndex={nav.active === String(sq) ? 0 : -1}
          onFocus={() => nav.setActive(String(sq))}
          onClick={() => onSquare(sq)}
          className={['db-sq', 'is-dark', isSel && 'is-selected', isTarget && 'is-target', isLast && 'is-last', canMove && 'is-movable', canMove && mustCapture && 'is-must', wasTaken && 'is-taken', isPreview && 'is-preview'].filter(Boolean).join(' ')}
          aria-label={`Square ${sq}, ${piece ? pieceText(piece) : 'empty'}${states ? `, ${states}` : ''}`}
          aria-pressed={isSel}
          data-square={sq}
        >
          <span className="db-num" aria-hidden="true">
            {sq}
          </span>
          {piece ? <DraughtsPieceIcon piece={piece} /> : null}
          {isTarget && !piece ? <span className="db-hint" aria-hidden="true" /> : null}
          {wasTaken || isPreview ? <span className="db-x" aria-hidden="true" /> : null}
        </button>,
      );
    }
  }

  const options = canAct
    ? (() => {
        const seen = new Set<string>();
        return board.legalMoves.flatMap((m) => {
          const key = `${m.from}-${m.to}:${[...m.takes].sort((a, b) => a - b).join(',')}`;
          if (seen.has(key)) return [];
          seen.add(key);
          return [{ value: key, label: `${draughtsNotation(m)}${m.takes.length ? ` (takes ${m.takes.join(', ')})` : ''}`, route: m }];
        });
      })()
    : [];

  return (
    <div className="board-area">
      {canAct && mustCapture ? (
        <p className="board-badge board-badge-alert" data-testid="draughts-must-capture">
          <strong>Capture required.</strong> You must take, and with the route that takes the most pieces. Only those moves are open.
        </p>
      ) : null}
      <div
        className={`db-board${canAct ? ' is-live' : ''}`}
        role="group"
        aria-label={`Draughts board, ${SIDE_LABEL[bottom]} at the bottom. Squares are numbered 1 to 50. Arrow keys move between playable squares; Enter or Space selects.`}
        aria-busy={locked || undefined}
        onKeyDown={onKeyDown}
        data-testid="draughts-board"
        data-bottom={bottom}
      >
        {grid}
      </div>
      {canAct && options.length ? (
        <MoveListPicker
          options={options.map((o) => ({ value: o.value, label: o.label }))}
          onPlay={(value) => {
            const o = options.find((x) => x.value === value);
            if (o) submit(o.route);
          }}
        />
      ) : null}
      <Dialog
        open={!!routes && routes.seq === seq}
        onClose={() => {
          setRoutes(null);
          setPreview(null);
        }}
        title="Choose a capture route"
      >
        <p className="small muted">
          More than one capture ends on square {routes?.choices[0]?.to}. Pick which pieces to take; the squares are marked on the board as you move between choices.
        </p>
        <div className="route-list" role="group" aria-label="Capture routes">
          {(routes?.choices ?? []).map((r) => (
            <button
              key={r.takes.join('-')}
              type="button"
              className="route-choice"
              onClick={() => submit(r)}
              onFocus={() => setPreview(r.takes)}
              onMouseEnter={() => setPreview(r.takes)}
              data-testid={`route-${r.takes.join('-')}`}
            >
              <strong>{draughtsNotation(r)}</strong>
              <span className="small">{draughtsRouteLabel(r)}</span>
            </button>
          ))}
        </div>
        <div className="dialog-actions">
          <Button
            onClick={() => {
              setRoutes(null);
              setPreview(null);
            }}
          >
            Cancel
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
