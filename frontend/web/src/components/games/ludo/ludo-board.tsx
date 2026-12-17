'use client';

/**
 * The Ludo board: original vector art (SVG) under a layer of token buttons.
 *
 * The art is drawn from the server's topology (see lib/games/ludo.ts) and
 * turned so the viewer's own yard sits at the bottom left. Colours not in
 * play are drawn grey and unlabelled, so they never look like a player's.
 * Tokens are placed from the server's positions only; tokens on one square
 * are fanned out, never hidden. Only tokens the server lists in
 * `movableTokens`, of a colour the viewer controls, are buttons. Every
 * token's position is also given in words in the token list and the
 * positions panel, and each colour has its own emblem shape.
 */
import { memo, type CSSProperties } from 'react';
import type { LudoBoardView } from '@grooveli/frontend-domain/api';
import {
  COLOUR_EMBLEM,
  COLOUR_LABEL,
  loopPoint,
  lanePoint,
  rotate,
  tokenLabel,
  type LudoColour,
  type LudoTopology,
  type PlacedToken,
} from '@/lib/games/ludo';

const QUARTER_COLOURS = (topo: LudoTopology): LudoColour[] => {
  const by: LudoColour[] = [];
  for (const c of Object.keys(topo.quarter) as LudoColour[]) by[topo.quarter[c]] = c;
  return by;
};

/** Emblem drawn inside tokens and swatches (a 0–100 box). */
export function Emblem({ colour }: { colour: LudoColour }) {
  switch (COLOUR_EMBLEM[colour]) {
    case 'circle':
      return <circle cx="50" cy="50" r="14" className="ludo-emblem" />;
    case 'triangle':
      return <polygon points="50,33 66,62 34,62" className="ludo-emblem" />;
    case 'square':
      return <rect x="37" y="37" width="26" height="26" rx="3" className="ludo-emblem" />;
    case 'diamond':
      return <polygon points="50,32 67,50 50,68 33,50" className="ludo-emblem" />;
  }
}

/** A token drawing (a 0–100 box). */
export function TokenArt({ colour }: { colour: LudoColour }) {
  return (
    <svg viewBox="0 0 100 100" className={`ludo-token-art is-${colour}`} aria-hidden="true" focusable="false">
      <ellipse cx="50" cy="86" rx="30" ry="9" className="ludo-token-shadow" />
      <circle cx="50" cy="54" r="36" className="ludo-token-edge" />
      <circle cx="50" cy="48" r="36" className="ludo-token-body" />
      <ellipse cx="40" cy="32" rx="16" ry="9" className="ludo-token-shine" />
      <g transform="translate(0 -2)">
        <Emblem colour={colour} />
      </g>
    </svg>
  );
}

export function ColourSwatch({ colour, size = 28 }: { colour: LudoColour; size?: number }) {
  return (
    <span className="ludo-swatch" style={{ width: size, height: size }} title={COLOUR_LABEL[colour]}>
      <TokenArt colour={colour} />
    </span>
  );
}

const Star = ({ x, y, onStart }: { x: number; y: number; onStart: boolean }) => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.15 : 0.34;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(x + r * Math.cos(a)).toFixed(3)},${(y + r * Math.sin(a)).toFixed(3)}`);
  }
  return <polygon points={pts.join(' ')} className={`ludo-star${onStart ? ' is-on-start' : ''}`} />;
};

/** The printed board (decorative; the token layer and the panels carry the information). */
export const LudoBoardArt = memo(function LudoBoardArt({ topo, inPlay, turns }: { topo: LudoTopology; inPlay: readonly LudoColour[]; turns: number }) {
  const byQuarter = QUARTER_COLOURS(topo);
  const active = (c: LudoColour) => inPlay.includes(c);
  const tone = (c: LudoColour) => (active(c) ? `is-${c}` : 'is-unused');
  const squares = Array.from({ length: topo.loop }, (_, i) => i);
  const startOf = new Map(Object.entries(topo.starts).map(([c, s]) => [s, c as LudoColour]));
  return (
    <svg viewBox="0 0 15 15" className="ludo-board-art" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="ludo-hatch" width="0.5" height="0.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.5" className="ludo-hatch-line" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="15" height="15" rx="0.5" className="ludo-board-bg" />
      <g transform={`rotate(${turns * 90} 7.5 7.5)`}>
        {byQuarter.map((c, q) => {
          const corner = rotate({ x: 0, y: 0 }, q);
          const far = rotate({ x: 6, y: 6 }, q);
          const x = Math.min(corner.x, far.x);
          const y = Math.min(corner.y, far.y);
          const slots = [0, 1, 2, 3].map((t) => rotate([{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 2, y: 4 }, { x: 4, y: 4 }][t]!, q));
          return (
            <g key={c} className={`ludo-yard ${tone(c)}`} data-yard={c}>
              <rect x={x + 0.08} y={y + 0.08} width="5.84" height="5.84" rx="0.55" className="ludo-yard-outer" />
              {active(c) ? null : <rect x={x + 0.08} y={y + 0.08} width="5.84" height="5.84" rx="0.55" fill="url(#ludo-hatch)" />}
              <rect x={x + 0.9} y={y + 0.9} width="4.2" height="4.2" rx="0.45" className="ludo-yard-inner" />
              {slots.map((s, i) => (
                <circle key={i} cx={s.x} cy={s.y} r="0.62" className="ludo-yard-slot" />
              ))}
            </g>
          );
        })}
        {squares.map((sq) => {
          const p = loopPoint(sq);
          const start = startOf.get(sq);
          return (
            <g key={sq}>
              <rect x={p.x - 0.47} y={p.y - 0.47} width="0.94" height="0.94" rx="0.12" className={`ludo-cell${start ? ` is-start ${tone(start)}` : ''}`} />
              {topo.safe.has(sq) ? <Star x={p.x} y={p.y} onStart={!!start} /> : null}
            </g>
          );
        })}
        {byQuarter.map((c) =>
          [1, 2, 3, 4, 5].map((step) => {
            const p = lanePoint(topo, c, step);
            return <rect key={`${c}-${step}`} x={p.x - 0.47} y={p.y - 0.47} width="0.94" height="0.94" rx="0.12" className={`ludo-cell is-lane ${tone(c)}`} />;
          }),
        )}
        {byQuarter.map((c, q) => {
          const a = rotate({ x: 6, y: 6 }, q);
          const b = rotate({ x: 6, y: 9 }, q);
          return <polygon key={c} points={`${a.x},${a.y} ${b.x},${b.y} 7.5,7.5`} className={`ludo-home ${tone(c)}`} />;
        })}
        <circle cx="7.5" cy="7.5" r="0.26" className="ludo-home-hub" />
      </g>
    </svg>
  );
});

export interface BoardToken extends PlacedToken {
  movable: boolean;
  selected: boolean;
  lastMoved: boolean;
  /** Walking square by square after a move (shorter, linear transition). */
  stepping?: boolean;
}

interface TokenLayerProps {
  tokens: BoardToken[];
  topo: LudoTopology;
  locked: boolean;
  onPick: (colour: LudoColour, token: number) => void;
}

/** Tokens over the art. Movable ones are buttons; the rest are drawn only (their places are listed in words alongside). */
export function TokenLayer({ tokens, topo, locked, onPick }: TokenLayerProps) {
  return (
    <div className="ludo-token-layer">
      {tokens.map((t) => {
        const style = { left: `${(t.at.x / 15) * 100}%`, top: `${(t.at.y / 15) * 100}%`, ['--s' as string]: t.scale } as CSSProperties;
        const cls = `ludo-token is-${t.colour}${t.movable ? ' is-movable' : ''}${t.selected ? ' is-selected' : ''}${t.lastMoved ? ' is-last' : ''}${t.sharing ? ' is-sharing' : ''}${t.stepping ? ' is-stepping' : ''}`;
        const key = `${t.colour}-${t.token}`;
        if (!t.movable) {
          return (
            <span key={key} className={cls} style={style} data-token={key} data-place={t.place.kind} aria-hidden="true">
              <TokenArt colour={t.colour} />
            </span>
          );
        }
        const sharing = t.sharing ? `, sharing its square with ${t.sharing} other ${t.sharing === 1 ? 'token' : 'tokens'}` : '';
        return (
          <button
            key={key}
            type="button"
            className={cls}
            style={style}
            data-token={key}
            data-place={t.place.kind}
            aria-pressed={t.selected}
            aria-label={`${tokenLabel(t.colour, t.token, t.place, topo)}${sharing}. Can move.${t.selected ? ' Selected: press again to move it.' : ''}`}
            disabled={locked}
            onClick={() => onPick(t.colour, t.token)}
          >
            <TokenArt colour={t.colour} />
            <span className="ludo-token-no" aria-hidden="true">
              {t.token + 1}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Counts of where a colour's tokens are, e.g. "2 in the yard, 1 on the track, 1 home". */
export function placeSummary(board: LudoBoardView, colour: LudoColour, topo: LudoTopology): string {
  const tokens = board.tokens[colour] ?? [];
  const yard = tokens.filter((p) => p === -1).length;
  const home = tokens.filter((p) => p === topo.home).length;
  const column = tokens.filter((p) => p > topo.lastLoopStep && p < topo.home).length;
  const track = tokens.length - yard - home - column;
  const parts = [yard && `${yard} in the yard`, track && `${track} on the track`, column && `${column} in the home column`, home && `${home} home`].filter(Boolean);
  return parts.join(', ') || 'no tokens';
}
