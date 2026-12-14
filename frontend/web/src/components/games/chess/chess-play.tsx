'use client';

/**
 * Chess board and move input. The position comes only from the server's FEN;
 * legal destinations, captures and promotion choices only from the server's
 * `legalMoves`. Nothing here knows the rules: castling, en passant, promotion
 * and captures are whatever the server lists and then returns.
 *
 * Move input: select a piece → its server-listed destinations are marked →
 * choose one → (promotion: pick a piece) → one POST with the seq of the
 * position on screen. A selection or open promotion choice made on an older
 * position is dropped as soon as a newer position arrives.
 */
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { chessPromotionChoices, chessTargets, parseChessFen, type ChessMove, type ChessPiece, type ChessPromotion, type ChessSession } from '@grooveli/frontend-domain/api';
import { Button, InfoNotice } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/widgets';
import { useBoardNavigation, type NavCell } from '@/components/games/board/board-nav';
import { MoveListPicker } from '@/components/games/multiplayer/match-parts';
import { ChessPieceIcon } from '@/components/games/chess/chess-pieces';
import {
  bottomSide,
  CHESS_PIECE_NAME,
  chessMoveOptions,
  fallbackNeedsPromotion,
  kingSquare,
  PROMOTION_LABEL,
  PROMOTION_ORDER,
  SIDE_LABEL,
  sideToMove,
  viewerMoves,
  type Side,
} from '@/lib/games/multiplayer';

const FILES = 'abcdefgh';

export interface ChessPlayProps {
  session: ChessSession;
  flipped: boolean;
  /** Pending action, cooldown or finished game: the board shows but takes no moves. */
  locked: boolean;
  sendMove: (move: ChessMove, seq: number) => Promise<void>;
  announce: (text: string) => void;
  notify: (text: string) => void;
}


const pieceText = (p: ChessPiece) => `${SIDE_LABEL[p.colour]} ${CHESS_PIECE_NAME[p.type]}`;

export function ChessPlay({ session, flipped, locked, sendMove, announce, notify }: ChessPlayProps) {
  const board = session.board!;
  const seq = session.play!.seq;
  const squares = useMemo(() => parseChessFen(board.fen), [board.fen]);
  const bottom = bottomSide(session, flipped);
  const turn = sideToMove(session);
  const canAct = viewerMoves(session, turn) && !locked;
  const hasLegal = board.legalMoves !== undefined;

  const [selected, setSelected] = useState<{ square: string; seq: number } | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string; choices: ChessPromotion[]; seq: number } | null>(null);
  // Anything chosen on an older position is void.
  const sel = selected && selected.seq === seq && canAct ? selected.square : null;
  useEffect(() => {
    if (promo && promo.seq !== seq) {
      setPromo(null);
      notify('The position changed before you chose a piece, so nothing was played. Choose your move again.');
    }
  }, [promo, seq, notify]);

  const bySquare = useMemo(() => new Map((squares ?? []).map((s) => [s.square, s.piece])), [squares]);
  const movable = useMemo(() => {
    if (!turn) return new Set<string>();
    if (hasLegal) return new Set((board.legalMoves ?? []).map((m) => m.from));
    return new Set((squares ?? []).filter((s) => s.piece?.colour === turn).map((s) => s.square));
  }, [board.legalMoves, hasLegal, squares, turn]);
  const targets = useMemo(() => new Set(sel && hasLegal ? chessTargets(board, sel) : []), [board, sel, hasLegal]);
  const checkSquare = board.check && squares ? kingSquare(squares, board.turn as Side) : null;

  const submit = useCallback(
    (move: ChessMove) => {
      setSelected(null);
      setPromo(null);
      void sendMove(move, seq);
    },
    [sendMove, seq],
  );

  const attempt = useCallback(
    (from: string, to: string) => {
      const piece = bySquare.get(from);
      const choices = hasLegal ? chessPromotionChoices(board, from, to) : fallbackNeedsPromotion(piece, to) ? [...PROMOTION_ORDER] : [];
      if (choices.length > 1) {
        setPromo({ from, to, choices: PROMOTION_ORDER.filter((p) => choices.includes(p)), seq });
        return;
      }
      submit(choices[0] ? { from, to, promotion: choices[0] } : { from, to });
    },
    [board, bySquare, hasLegal, seq, submit],
  );

  const onSquare = useCallback(
    (sq: string) => {
      if (!canAct) return;
      const piece = bySquare.get(sq) ?? null;
      if (sel) {
        if (sq === sel) {
          setSelected(null);
          announce('Selection cleared.');
          return;
        }
        const ownPiece = piece?.colour === turn;
        if (hasLegal ? targets.has(sq) : !ownPiece) {
          attempt(sel, sq);
          return;
        }
      }
      if (movable.has(sq) && piece) {
        setSelected({ square: sq, seq });
        const n = hasLegal ? chessTargets(board, sq).length : null;
        announce(`${pieceText(piece)} on ${sq} selected.${n !== null ? ` ${n} legal move${n === 1 ? '' : 's'}.` : ''}`);
        return;
      }
      if (sel) {
        setSelected(null);
        announce(hasLegal ? `${sq} is not a legal move for that piece. Selection cleared.` : 'Selection cleared.');
      }
    },
    [canAct, bySquare, sel, turn, hasLegal, targets, attempt, movable, seq, board, announce],
  );

  // Screen order: rank 8 at the top when White is at the bottom.
  const ordered = useMemo(() => {
    if (!squares) return [];
    const list = bottom === 'w' ? squares : [...squares].reverse();
    return list.map((s, i) => ({ ...s, row: Math.floor(i / 8), col: i % 8 }));
  }, [squares, bottom]);
  const navCells = useMemo<NavCell[]>(() => ordered.map((c) => ({ key: c.square, row: c.row, col: c.col })), [ordered]);
  const firstOwn = ordered.find((c) => c.piece && movable.has(c.square))?.square ?? null;
  const nav = useBoardNavigation(navCells, firstOwn);

  if (!squares) {
    return <InfoNotice tone="error">Grooveli sent a chess position this page can&apos;t draw. Nothing has been changed in your game.</InfoNotice>;
  }

  function cancelPromotion() {
    setPromo(null);
    setSelected(null);
    announce('Promotion cancelled. Nothing was played.');
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && sel) {
      e.preventDefault();
      setSelected(null);
      announce('Selection cleared.');
      return;
    }
    nav.onKeyDown(e);
  };

  const options = hasLegal ? chessMoveOptions(board) : [];

  return (
    <div className="board-area">
      <div
        className={`cb-board${canAct ? ' is-live' : ''}`}
        role="group"
        aria-label={`Chess board, ${SIDE_LABEL[bottom]} at the bottom. Arrow keys move between squares; Enter or Space selects.`}
        aria-busy={locked || undefined}
        onKeyDown={onKeyDown}
        data-testid="chess-board"
        data-bottom={bottom}
      >
        {ordered.map((c) => {
          const fileIdx = FILES.indexOf(c.square[0]!);
          const rank = Number(c.square[1]);
          const dark = (fileIdx + rank) % 2 === 1;
          const isSel = sel === c.square;
          const isTarget = targets.has(c.square);
          const isCapture = isTarget && !!c.piece;
          const isLast = board.lastMove?.from === c.square || board.lastMove?.to === c.square;
          const inCheck = checkSquare === c.square;
          const states = [isSel && 'selected', isCapture ? 'capture available' : isTarget && 'legal move', isLast && 'last move', inCheck && 'in check'].filter(Boolean).join(', ');
          return (
            <button
              key={c.square}
              ref={nav.cellRef(c.square)}
              type="button"
              tabIndex={nav.active === c.square ? 0 : -1}
              onFocus={() => nav.setActive(c.square)}
              onClick={() => onSquare(c.square)}
              className={['cb-sq', dark ? 'is-dark' : 'is-light', isSel && 'is-selected', isTarget && 'is-target', isCapture && 'is-capture', isLast && 'is-last', inCheck && 'is-check', canAct && movable.has(c.square) && 'is-movable']
                .filter(Boolean)
                .join(' ')}
              aria-label={`${c.square}, ${c.piece ? pieceText(c.piece) : 'empty'}${states ? `, ${states}` : ''}`}
              aria-pressed={isSel}
              data-square={c.square}
            >
              {c.col === 0 ? (
                <span className="cb-coord cb-rank" aria-hidden="true">
                  {rank}
                </span>
              ) : null}
              {c.row === 7 ? (
                <span className="cb-coord cb-file" aria-hidden="true">
                  {c.square[0]}
                </span>
              ) : null}
              {c.piece ? <ChessPieceIcon piece={c.piece} /> : null}
              {isTarget ? <span className="cb-hint" aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
      {board.check && turn ? (
        <p className="board-badge board-badge-alert" data-testid="chess-check">
          <strong>Check</strong>: {SIDE_LABEL[turn]}&apos;s king is attacked.
        </p>
      ) : null}
      {!hasLegal && session.status === 'active' ? (
        <InfoNotice>This Grooveli server doesn&apos;t send the list of legal moves, so the board can&apos;t mark them. Every move is still checked by the server before it counts.</InfoNotice>
      ) : null}
      {canAct && options.length ? (
        <MoveListPicker
          options={options.map((o) => ({ value: o.value, label: o.label }))}
          onPlay={(value) => {
            const o = options.find((x) => x.value === value);
            if (o) submit(o.promotion ? { from: o.from, to: o.to, promotion: o.promotion } : { from: o.from, to: o.to });
          }}
        />
      ) : null}
      <Dialog open={!!promo && promo.seq === seq} onClose={cancelPromotion} title="Promote your pawn">
        <p className="small muted">Choose the piece your pawn becomes on {promo?.to}.</p>
        <div className="promo-grid" role="group" aria-label="Promotion pieces">
          {(promo?.choices ?? []).map((p) => (
            <button key={p} type="button" className="promo-choice" onClick={() => promo && submit({ from: promo.from, to: promo.to, promotion: p })} data-testid={`promote-${p}`}>
              <ChessPieceIcon piece={{ colour: turn ?? 'w', type: p }} />
              <span>{PROMOTION_LABEL[p]}</span>
            </button>
          ))}
        </div>
        <div className="dialog-actions">
          <Button onClick={cancelPromotion}>Cancel</Button>
        </div>
      </Dialog>
    </div>
  );
}
