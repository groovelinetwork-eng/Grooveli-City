/**
 * Original Grooveli chess pieces: vector silhouettes drawn for this site
 * (100 × 100 viewBox), no fonts, emoji or external art. White pieces are
 * ivory with a dark outline; black pieces are ebony with a pale inner line, so
 * the sides differ in lightness and line, not only in hue. In the Games Arena
 * they are shaded with the shared gradients (arena-defs) for a dimensional,
 * lit-from-the-left look; the flat colours remain the fallback.
 */
import { memo } from 'react';
import type { ChessPiece } from '@grooveli/frontend-domain/api';

const BASE = 'M24 92 H76 V86 C76 82 73 80 69 80 H31 C27 80 24 82 24 86 Z';

const SHAPES: Record<ChessPiece['type'], { body: string; detail?: string }> = {
  p: {
    body: 'M50 18 C58 18 63 24 63 31 C63 37 60 41 56 43 L60 47 H55 L60 80 H40 L45 47 H40 L44 43 C40 41 37 37 37 31 C37 24 42 18 50 18 Z',
    detail: 'M43 56 H57',
  },
  r: {
    body: 'M28 18 H38 V26 H45 V18 H55 V26 H62 V18 H72 V36 L65 42 V72 L69 80 H31 L35 72 V42 L28 36 Z',
    detail: 'M35 42 H65 M35 72 H65',
  },
  n: {
    body: 'M34 80 C34 70 37 63 44 57 C38 57 31 60 27 57 C23 54 24 49 28 45 L46 28 L46 18 L54 25 C66 28 74 40 72 56 C71 66 68 73 68 80 Z',
    detail: 'M41 34 C43 33 45 33 46 35 M58 31 C63 38 65 46 64 56',
  },
  b: {
    body: 'M50 12 C53 12 55 14 55 17 C55 19 54 20 53 21 C62 27 67 37 64 48 C62 54 58 57 56 58 L60 80 H40 L44 58 C42 57 38 54 36 48 C33 37 38 27 47 21 C46 20 45 19 45 17 C45 14 47 12 50 12 Z',
    detail: 'M54 30 L46 42 M40 66 H60',
  },
  q: {
    body: 'M22 30 L36 58 L40 26 L50 54 L60 26 L64 58 L78 30 L70 72 L73 80 H27 L30 72 Z',
    detail: 'M31 70 H69',
  },
  k: {
    body: 'M46 8 H54 V16 H62 V24 H54 V32 C66 30 76 38 72 50 C70 57 66 62 64 66 L66 80 H34 L36 66 C34 62 30 57 28 50 C24 38 34 30 46 32 V24 H38 V16 H46 Z',
    detail: 'M36 66 H64 M50 34 V64',
  },
};

const ORNAMENTS: Partial<Record<ChessPiece['type'], { cx: number; cy: number; r: number }[]>> = {
  q: [
    { cx: 22, cy: 27, r: 4 },
    { cx: 40, cy: 23, r: 4 },
    { cx: 60, cy: 23, r: 4 },
    { cx: 78, cy: 27, r: 4 },
  ],
};

/** The piece's paths in a 0–100 box, for use inside another drawing (the arena artwork). */
export function ChessPieceShape({ piece }: { piece: ChessPiece }) {
  const s = SHAPES[piece.type];
  return (
    <g className={piece.colour === 'w' ? 'cp cp-w' : 'cp cp-b'}>
      <path className="cp-body" d={BASE} />
      <path className="cp-body" d={s.body} />
      {ORNAMENTS[piece.type]?.map((o) => <circle key={`${o.cx}-${o.cy}`} className="cp-body" cx={o.cx} cy={o.cy} r={o.r} />)}
      {/* Rim light along the lit side: depth without changing the silhouette. */}
      <path className="cp-shine" d={s.body} />
      {s.detail ? <path className="cp-detail" d={s.detail} /> : null}
    </g>
  );
}

function PieceImpl({ piece }: { piece: ChessPiece }) {
  return (
    <svg viewBox="0 0 100 100" className={piece.colour === 'w' ? 'cp-svg cp-svg-w' : 'cp-svg cp-svg-b'} aria-hidden="true" focusable="false">
      <ChessPieceShape piece={piece} />
    </svg>
  );
}

/** One chess piece as an inline SVG, sized by its container. */
export const ChessPieceIcon = memo(PieceImpl, (a, b) => a.piece.colour === b.piece.colour && a.piece.type === b.piece.type);
