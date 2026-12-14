'use client';

/**
 * Grooveli Movers board: original vector warehouse art drawn from the
 * authoritative rows the server sends. Tiles and crates are memoised by
 * position and contents, so one step re-renders only the cells that changed;
 * the mover glides between cells with a short CSS transition (removed under
 * reduced motion). Pieces differ by shape as well as colour: delivery spots
 * are dashed rings with a diamond, delivered crates carry a check badge.
 */
import { memo, useId } from 'react';
import type { PuzzleBoardView } from '@grooveli/frontend-domain/api';
import type { MoversBoardModel, MoversTile } from '@/lib/games/movers';

const T = 64;

const Tile = memo(function Tile({ x, y, tile, goal }: { x: number; y: number; tile: MoversTile; goal: boolean }) {
  if (tile === 'outside') return null;
  if (tile === 'wall') return <WallPiece x={x * T} y={y * T} />;
  return (
    <g transform={`translate(${x * T} ${y * T})`} data-cell={`${x},${y}`}>
      <rect width={T} height={T} className={(x + y) % 2 ? 'mv-floor mv-floor-alt' : 'mv-floor'} />
      <rect x={1} y={1} width={T - 2} height={T - 2} rx={3} className="mv-floor-seam" />
      <path d={`M3 ${T - 3} H${T - 3}`} className="mv-floor-edge" />
      {goal ? <TargetMark /> : null}
    </g>
  );
});

function WallPiece({ x, y }: { x: number; y: number }) {
  // A dimensional block: lit top face over a shaded front face, with mortar lines.
  return (
    <g transform={`translate(${x} ${y})`} className="mv-wall">
      <rect width={T} height={T} className="mv-wall-side" />
      <rect x={1} y={1} width={T - 2} height={T * 0.7} rx={4} className="mv-wall-top" />
      <rect x={4} y={3} width={T - 8} height={3} rx={1.5} className="mv-wall-shine" />
      <path d={`M1 ${T * 0.35} H${T - 1} M${T / 2} 1 V${T * 0.35} M${T / 4} ${T * 0.35} V${T * 0.7} M${(T * 3) / 4} ${T * 0.35} V${T * 0.7} M0 ${T * 0.86} H${T}`} className="mv-wall-line" />
    </g>
  );
}

function TargetMark() {
  const c = T / 2;
  return (
    <g className="mv-target" data-piece="target">
      <circle cx={c} cy={c} r={T * 0.42} className="mv-target-glow" />
      <circle cx={c} cy={c} r={T * 0.3} className="mv-target-ring" />
      <path d={`M${c} ${c - 9} L${c + 9} ${c} L${c} ${c + 9} L${c - 9} ${c} Z`} className="mv-target-core" />
    </g>
  );
}

export function CratePiece({ done }: { done: boolean }) {
  // A wooden crate seen from slightly above: lid strip, braced front, corner posts.
  return (
    <g className={done ? 'mv-crate mv-crate-done' : 'mv-crate'} data-piece={done ? 'crate-on-target' : 'crate'}>
      <rect x={9} y={14} width={50} height={46} rx={5} className="mv-shadow" />
      <rect x={7} y={7} width={50} height={50} rx={5} className="mv-crate-body" />
      <rect x={7} y={7} width={50} height={9} rx={4} className="mv-crate-lid" />
      <rect x={13} y={19} width={38} height={33} rx={2} className="mv-crate-inner" />
      <path d="M13 19 L51 52 M13 52 L51 19" className="mv-crate-plank" />
      <path d="M7 16 H57" className="mv-crate-inner" />
      {[
        [11, 11],
        [53, 11],
        [11, 54],
        [53, 54],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.6} className="mv-crate-nail" />
      ))}
      {done ? (
        <g className="mv-check">
          <circle cx={52} cy={12} r={10} className="mv-check-badge" />
          <path d="M47 12 L51 16 L57 8" className="mv-check-mark" />
        </g>
      ) : null}
    </g>
  );
}

const Crate = memo(function Crate({ x, y, done }: { x: number; y: number; done: boolean }) {
  return (
    <g transform={`translate(${x * T} ${y * T})`} data-cell={`${x},${y}`}>
      <CratePiece done={done} />
    </g>
  );
});

/**
 * The Grooveli Movers worker: hard hat with the Grooveli G, high-visibility
 * vest, sleeves and boots. Drawn in the 64 × 64 board cell (the board uses it
 * too), facing the viewer, so it never suggests a direction it isn't moving.
 */
export function MoverPiece() {
  return (
    <g className="mv-figure" data-piece="mover">
      <ellipse cx="32" cy="58.5" rx="15" ry="4" className="mv-shadow" />
      {/* Boots and legs. */}
      <rect x="22.5" y="46" width="7.5" height="10" rx="2" className="mv-figure-legs" />
      <rect x="34" y="46" width="7.5" height="10" rx="2" className="mv-figure-legs" />
      <rect x="21" y="53" width="10" height="5" rx="2.2" className="mv-figure-boot" />
      <rect x="33" y="53" width="10" height="5" rx="2.2" className="mv-figure-boot" />
      {/* Arms. */}
      <rect x="14.5" y="31" width="7" height="15" rx="3.5" className="mv-figure-sleeve" />
      <rect x="42.5" y="31" width="7" height="15" rx="3.5" className="mv-figure-sleeve" />
      <circle cx="18" cy="46.5" r="3.4" className="mv-figure-skin" />
      <circle cx="46" cy="46.5" r="3.4" className="mv-figure-skin" />
      {/* Body and vest. */}
      <rect x="19.5" y="29" width="25" height="21" rx="7" className="mv-figure-body" />
      <path d="M22 31 L29 31 L32 40 L35 31 L42 31 L42 46 L22 46 Z" className="mv-figure-vest" />
      <path d="M22 41 H42" className="mv-figure-stripe" />
      {/* Head and hard hat. */}
      <circle cx="32" cy="20" r="10.5" className="mv-figure-skin" />
      <circle cx="28.2" cy="21.5" r="1.5" className="mv-figure-eye" />
      <circle cx="35.8" cy="21.5" r="1.5" className="mv-figure-eye" />
      <path d="M28.5 25.6 Q32 27.8 35.5 25.6" className="mv-figure-smile" />
      <path d="M20 16.5 A12 11 0 0 1 44 16.5 Z" className="mv-figure-hat" />
      <rect x="18" y="15.2" width="28" height="3.6" rx="1.8" className="mv-figure-hat" />
      <path d="M32 6.2 V15" className="mv-figure-hat-ridge" />
      <circle cx="32" cy="11.4" r="3.4" className="mv-figure-badge" />
      <path d="M33.6 10.2 A1.8 1.8 0 1 0 33.7 12.4 H32.2" className="mv-figure-g" />
    </g>
  );
}

export function TargetPiece() {
  return (
    <g>
      <rect width={T} height={T} className="mv-floor" />
      <TargetMark />
    </g>
  );
}

export function WallSwatch() {
  return <WallPiece x={0} y={0} />;
}

export interface MoversBoardProps {
  view: PuzzleBoardView;
  model: MoversBoardModel;
  description: string;
}

export const MoversBoard = memo(function MoversBoard({ view, model, description }: MoversBoardProps) {
  const id = useId();
  const crates = model.cells.filter((c) => c.crate);
  return (
    <svg
      className="movers-svg"
      viewBox={`0 0 ${model.width * T} ${model.height * T}`}
      role="img"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
      data-testid="movers-board"
      data-level={view.level}
      data-width={model.width}
      data-height={model.height}
    >
      <title id={`${id}-t`}>Grooveli Movers board</title>
      <desc id={`${id}-d`}>{description}</desc>
      {model.cells.map((c) => (
        <Tile key={`t${c.x},${c.y}`} x={c.x} y={c.y} tile={c.tile} goal={c.goal} />
      ))}
      {crates.map((c) => (
        <Crate key={`c${c.x},${c.y}`} x={c.x} y={c.y} done={c.goal} />
      ))}
      {model.mover ? (
        // Keyed by level: a new level places the mover without gliding across the board.
        <g key={`m${view.level}`} className="mv-mover" style={{ transform: `translate(${model.mover.x * T}px, ${model.mover.y * T}px)` }} data-cell={`${model.mover.x},${model.mover.y}`}>
          <MoverPiece />
        </g>
      ) : null}
    </svg>
  );
});

/** Small labelled swatches matching the board art (shape, not only colour). */
export function MoversLegend() {
  const items: { label: string; art: React.ReactNode }[] = [
    { label: 'Mover (you)', art: (<><rect width={T} height={T} className="mv-floor" /><MoverPiece /></>) },
    { label: 'Crate', art: (<><rect width={T} height={T} className="mv-floor" /><CratePiece done={false} /></>) },
    { label: 'Delivery spot (dashed ring)', art: <TargetPiece /> },
    { label: 'Delivered crate (check badge)', art: (<><TargetPiece /><CratePiece done /></>) },
    { label: 'Wall', art: <WallSwatch /> },
  ];
  return (
    <ul className="movers-legend">
      {items.map((i) => (
        <li key={i.label}>
          <svg viewBox={`0 0 ${T} ${T}`} aria-hidden="true" focusable="false">
            {i.art}
          </svg>
          <span>{i.label}</span>
        </li>
      ))}
    </ul>
  );
}
