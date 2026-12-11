/**
 * Grooveli Games Arena artwork: original vector scenes for the game covers,
 * the Hub hero and the game-page banners. Everything is drawn here from
 * simple shapes and the games' own pieces (no images, fonts, emoji or
 * third-party art), so it costs no extra requests and stays sharp at any size.
 *
 * All of it is decorative (aria-hidden): it never shows a game state, a
 * player, a score or a dice value from a real game. Gradient ids are made
 * unique per drawing; the shared piece shading comes from ArenaDefs with flat
 * fallback colours.
 */
import { useId, type ReactNode } from 'react';
import type { ChessPiece, GameId } from '@grooveli/frontend-domain/api';
import { ChessPieceShape } from '@/components/games/chess/chess-pieces';
import { MoverPiece } from '@/components/games/movers/movers-board';

type Pt = [number, number];
type LudoHue = 'red' | 'green' | 'yellow' | 'blue';

const LUDO_FLAT: Record<LudoHue, string> = { red: '#e5484d', green: '#2fa66b', yellow: '#f2b705', blue: '#2f7de1' };

function useUid(): string {
  return `ga${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
}

// ── Geometry helpers ──────────────────────────────────────────────────────
/** Point (u, v) ∈ [0,1]² inside a quadrilateral (top-left, top-right, bottom-left, bottom-right). */
function bilerp(q: [Pt, Pt, Pt, Pt], u: number, v: number): Pt {
  const [tl, tr, bl, br] = q;
  const top: Pt = [tl[0] + (tr[0] - tl[0]) * u, tl[1] + (tr[1] - tl[1]) * u];
  const bot: Pt = [bl[0] + (br[0] - bl[0]) * u, bl[1] + (br[1] - bl[1]) * u];
  return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v];
}
const poly = (pts: Pt[]) => pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
function cell(q: [Pt, Pt, Pt, Pt], u0: number, v0: number, u1: number, v1: number): string {
  return poly([bilerp(q, u0, v0), bilerp(q, u1, v0), bilerp(q, u1, v1), bilerp(q, u0, v1)]);
}

/** A board seen at an angle: `rows × cols` squares in a quadrilateral. */
function PerspectiveBoard({ quad, rows, cols, light, dark, edge }: { quad: [Pt, Pt, Pt, Pt]; rows: number; cols: number; light: string; dark: string; edge: string }) {
  const cells: ReactNode[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      cells.push(<polygon key={`${r}-${c}`} points={cell(quad, c / cols, r / rows, (c + 1) / cols, (r + 1) / rows)} fill={(r + c) % 2 ? dark : light} />);
  return (
    <g>
      <polygon points={poly([quad[0], quad[1], quad[3], quad[2]])} fill={edge} transform="translate(0 4)" />
      {cells}
    </g>
  );
}

// ── Pieces ────────────────────────────────────────────────────────────────
/** A chess piece standing with its base centre at (x, y). */
function ChessAt({ x, y, s, piece, gold }: { x: number; y: number; s: number; piece: ChessPiece; gold?: boolean }) {
  return (
    <g>
      <ellipse cx={x} cy={y + 1} rx={30 * s} ry={6 * s} fill="#000" opacity="0.45" />
      <g transform={`translate(${x - 50 * s} ${y - 92 * s}) scale(${s})`} className={gold ? 'cp-gold' : undefined}>
        <ChessPieceShape piece={piece} />
      </g>
    </g>
  );
}

/** A Ludo pawn standing with its base centre at (x, y). */
function Pawn({ x, y, s, hue }: { x: number; y: number; s: number; hue: LudoHue }) {
  const fill = `url(#ga-lu-${hue}) ${LUDO_FLAT[hue]}`;
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="0" cy="2" rx="22" ry="6" fill="#000" opacity="0.4" />
      <ellipse cx="0" cy="-1" rx="19" ry="6.5" fill={fill} stroke="rgb(0 0 0 / 35%)" strokeWidth="1" />
      <path d="M-15 -3 C-15 -12 -7 -15 -6 -25 L6 -25 C7 -15 15 -12 15 -3 Z" fill={fill} stroke="rgb(0 0 0 / 30%)" strokeWidth="1" />
      <ellipse cx="0" cy="-26" rx="9.5" ry="3.2" fill={fill} stroke="rgb(0 0 0 / 30%)" strokeWidth="1" />
      <circle cx="0" cy="-37" r="11" fill={fill} stroke="rgb(0 0 0 / 30%)" strokeWidth="1" />
      <ellipse cx="-4" cy="-41" rx="4.5" ry="3" fill="#fff" opacity="0.6" />
      <path d="M-9 -8 C-8 -14 -4 -17 -3 -23" stroke="#fff" strokeWidth="2" opacity="0.35" fill="none" strokeLinecap="round" />
    </g>
  );
}

/** A draughts disc (or a crowned king) seen at an angle; (cx, cy) is the centre of its top face. */
function Disc({ cx, cy, rx, ry, h, side, crown }: { cx: number; cy: number; rx: number; ry: number; h: number; side: 'w' | 'b'; crown?: boolean }) {
  const face = side === 'w' ? 'url(#ga-disc-ivory) #efdfc0' : 'url(#ga-disc-ebony) #2a3041';
  const rim = side === 'w' ? 'url(#ga-rim-ivory) #b8995f' : 'url(#ga-rim-ebony) #10131c';
  const line = side === 'w' ? '#7a5a2c' : '#000';
  const groove = side === 'w' ? '#a88a58' : '#4a5269';
  return (
    <g>
      <path d={`M${cx - rx} ${cy} V${cy + h} A${rx} ${ry} 0 0 0 ${cx + rx} ${cy + h} V${cy} Z`} fill={rim} stroke={line} strokeWidth="0.8" />
      <path d={`M${cx - rx} ${cy + h * 0.5} A${rx} ${ry} 0 0 0 ${cx + rx} ${cy + h * 0.5}`} fill="none" stroke={groove} strokeWidth="0.8" opacity="0.8" />
      <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={face} stroke={line} strokeWidth="0.8" />
      <ellipse cx={cx} cy={cy} rx={rx * 0.7} ry={ry * 0.7} fill="none" stroke={groove} strokeWidth="1.2" />
      <ellipse cx={cx} cy={cy} rx={rx * 0.42} ry={ry * 0.42} fill="none" stroke={groove} strokeWidth="0.8" opacity="0.7" />
      {crown ? (
        <path
          d={`M${cx - rx * 0.36} ${cy + ry * 0.2} L${cx - rx * 0.4} ${cy - ry * 0.75} L${cx - rx * 0.16} ${cy - ry * 0.2} L${cx} ${cy - ry * 1.05} L${cx + rx * 0.16} ${cy - ry * 0.2} L${cx + rx * 0.4} ${cy - ry * 0.75} L${cx + rx * 0.36} ${cy + ry * 0.2} Z`}
          fill="url(#ga-gold) #f3bd36"
          stroke="#7a4f08"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
      ) : null}
    </g>
  );
}

const PIPS: Record<number, Pt[]> = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]],
  4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
  5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
  6: [[0.28, 0.24], [0.72, 0.24], [0.28, 0.5], [0.72, 0.5], [0.28, 0.76], [0.72, 0.76]],
};
function Pips({ n, m }: { n: number; m: string }) {
  return (
    <g transform={`matrix(${m})`}>
      {PIPS[n]!.map(([u, v], i) => (
        <circle key={i} cx={u} cy={v} r="0.085" fill="#1b1f33" />
      ))}
    </g>
  );
}
/** A decorative die drawn in isometric view; (x, y) is its top corner. Faces are fixed art, never a roll. */
function Die3D({ x, y, a }: { x: number; y: number; a: number }) {
  const w = a * 0.866;
  const q = a * 0.5;
  return (
    <g strokeLinejoin="round">
      <ellipse cx={x} cy={y + 2 * q + a + 2} rx={w * 1.05} ry={q * 0.45} fill="#000" opacity="0.45" />
      <polygon points={poly([[x, y], [x + w, y + q], [x, y + 2 * q], [x - w, y + q]])} fill="#fdfdff" stroke="#b9bfd8" strokeWidth="0.8" />
      <polygon points={poly([[x - w, y + q], [x, y + 2 * q], [x, y + 2 * q + a], [x - w, y + q + a]])} fill="#dfe3f3" stroke="#b9bfd8" strokeWidth="0.8" />
      <polygon points={poly([[x, y + 2 * q], [x + w, y + q], [x + w, y + q + a], [x, y + 2 * q + a]])} fill="#b7bdda" stroke="#9aa1c2" strokeWidth="0.8" />
      <Pips n={5} m={`${w} ${-q} ${w} ${q} ${x - w} ${y + q}`} />
      <Pips n={3} m={`${w} ${q} 0 ${a} ${x - w} ${y + q}`} />
      <Pips n={2} m={`${w} ${-q} 0 ${a} ${x} ${y + 2 * q}`} />
    </g>
  );
}

/** Soft out-of-focus city lights. */
function Bokeh({ uid, dots }: { uid: string; dots: [number, number, number, 'v' | 'c' | 'w'][] }) {
  return (
    <g>
      <defs>
        {(['v', 'c', 'w'] as const).map((k) => (
          <radialGradient key={k} id={`${uid}-bk${k}`}>
            <stop offset="0" stopColor={k === 'v' ? '#a78bfa' : k === 'c' ? '#67e8f9' : '#fde68a'} stopOpacity="0.55" />
            <stop offset="1" stopColor={k === 'v' ? '#a78bfa' : k === 'c' ? '#67e8f9' : '#fde68a'} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      {dots.map(([x, y, r, k], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill={`url(#${uid}-bk${k})`} />
      ))}
    </g>
  );
}

/** A night skyline silhouette with lit windows (deterministic). */
function Skyline({ x0, x1, base, tone, seed = 3 }: { x0: number; x1: number; base: number; tone: string; seed?: number }) {
  const blocks: ReactNode[] = [];
  let x = x0;
  let n = seed;
  while (x < x1) {
    n = (n * 37 + 11) % 97;
    const w = 14 + (n % 5) * 5;
    const h = 30 + ((n * 7) % 9) * 9;
    blocks.push(<rect key={`b${x}`} x={x} y={base - h} width={w} height={h} fill={tone} />);
    for (let wy = base - h + 6; wy < base - 6; wy += 8)
      for (let wx = x + 3; wx < x + w - 3; wx += 6)
        if ((wx * 13 + wy * 7 + n) % 5 === 0) blocks.push(<rect key={`w${wx}-${wy}`} x={wx} y={wy} width="2.4" height="3.2" fill={(wx + wy) % 3 ? '#8fb3ff' : '#c4b5fd'} opacity="0.75" />);
    x += w + 2;
  }
  return <g>{blocks}</g>;
}

function Frame({ uid, from, to, children, viewBox = '0 0 320 200', className }: { uid: string; from: string; to: string; children: ReactNode; viewBox?: string; className?: string }) {
  const [, , w, h] = viewBox.split(' ').map(Number);
  return (
    <svg viewBox={viewBox} preserveAspectRatio="xMidYMid slice" className={`arena-art${className ? ` ${className}` : ''}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
        <radialGradient id={`${uid}-vig`} cx="0.5" cy="0.45" r="0.75">
          <stop offset="0.55" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.55" />
        </radialGradient>
      </defs>
      <rect width={w} height={h} fill={`url(#${uid}-bg)`} />
      {children}
      <rect width={w} height={h} fill={`url(#${uid}-vig)`} />
    </svg>
  );
}

function Glow({ uid, id, x, y, r, color, opacity = 0.6 }: { uid: string; id: string; x: number; y: number; r: number; color: string; opacity?: number }) {
  return (
    <>
      <defs>
        <radialGradient id={`${uid}-${id}`}>
          <stop offset="0" stopColor={color} stopOpacity={opacity} />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={x} cy={y} r={r} fill={`url(#${uid}-${id})`} />
    </>
  );
}

// ── Covers ────────────────────────────────────────────────────────────────
function ChessCover() {
  const u = useUid();
  return (
    <Frame uid={u} from="#2a1d63" to="#0b0f26">
      <Bokeh uid={u} dots={[[40, 30, 22, 'v'], [270, 26, 30, 'c'], [205, 58, 14, 'w'], [110, 52, 12, 'c'], [300, 90, 18, 'v']]} />
      <g opacity="0.45">
        <Skyline x0={0} x1={320} base={118} tone="#17153d" seed={5} />
      </g>
      <PerspectiveBoard quad={[[74, 116], [246, 116], [-14, 204], [334, 204]]} rows={5} cols={8} light="#e7cda3" dark="#8a5a36" edge="#3b2414" />
      <Glow uid={u} id="g1" x={148} y={96} r={80} color="#8b5cf6" opacity={0.55} />
      <ChessAt x={92} y={160} s={0.5} piece={{ colour: 'b', type: 'p' }} />
      <ChessAt x={252} y={150} s={0.55} piece={{ colour: 'w', type: 'p' }} />
      <ChessAt x={146} y={172} s={1.02} piece={{ colour: 'w', type: 'k' }} gold />
      <ChessAt x={212} y={182} s={0.84} piece={{ colour: 'b', type: 'n' }} />
    </Frame>
  );
}

function DraughtsCover() {
  const u = useUid();
  return (
    <Frame uid={u} from="#3a2614" to="#0f0905">
      <Glow uid={u} id="g1" x={170} y={70} r={120} color="#f59e0b" opacity={0.28} />
      <PerspectiveBoard quad={[[58, 104], [262, 104], [-30, 204], [350, 204]]} rows={5} cols={10} light="#ecd3a6" dark="#7a4b2b" edge="#2a170b" />
      <Disc cx={96} cy={122} rx={20} ry={7.5} h={6} side="w" />
      <Disc cx={238} cy={128} rx={22} ry={8} h={6} side="b" />
      <Disc cx={112} cy={162} rx={30} ry={11} h={9} side="b" />
      <Disc cx={112} cy={151} rx={30} ry={11} h={9} side="b" />
      <Disc cx={186} cy={156} rx={36} ry={13.5} h={10} side="w" />
      <Disc cx={186} cy={143} rx={36} ry={13.5} h={10} side="w" crown />
      <Disc cx={262} cy={178} rx={32} ry={12} h={9} side="b" />
    </Frame>
  );
}

function LudoCover() {
  const u = useUid();
  const q: [Pt, Pt, Pt, Pt] = [[76, 92], [244, 92], [6, 204], [314, 204]];
  const yard = (hue: LudoHue, u0: number, v0: number) => <polygon points={cell(q, u0, v0, u0 + 0.4, v0 + 0.4)} fill={LUDO_FLAT[hue]} stroke="rgb(0 0 0 / 25%)" strokeWidth="0.8" />;
  const inner = (u0: number, v0: number) => <polygon points={cell(q, u0 + 0.08, v0 + 0.08, u0 + 0.32, v0 + 0.32)} fill="#fff8ee" opacity="0.9" />;
  const lines: ReactNode[] = [];
  for (let i = 1; i < 6; i++) {
    const t = (i / 6) * 0.4;
    lines.push(<polyline key={`a${i}`} points={poly([bilerp(q, 0.4, t), bilerp(q, 0.6, t)])} stroke="#c9cfe0" strokeWidth="0.7" />);
    lines.push(<polyline key={`b${i}`} points={poly([bilerp(q, 0.4, 0.6 + t), bilerp(q, 0.6, 0.6 + t)])} stroke="#c9cfe0" strokeWidth="0.7" />);
    lines.push(<polyline key={`c${i}`} points={poly([bilerp(q, t, 0.4), bilerp(q, t, 0.6)])} stroke="#c9cfe0" strokeWidth="0.7" />);
    lines.push(<polyline key={`d${i}`} points={poly([bilerp(q, 0.6 + t, 0.4), bilerp(q, 0.6 + t, 0.6)])} stroke="#c9cfe0" strokeWidth="0.7" />);
  }
  const c = bilerp(q, 0.5, 0.5);
  const pawnAt = (hue: LudoHue, uu: number, vv: number, key: string) => {
    const [x, y] = bilerp(q, uu, vv);
    return <Pawn key={key} x={x} y={y} s={0.42 + vv * 0.42} hue={hue} />;
  };
  return (
    <Frame uid={u} from="#1d1650" to="#090c22">
      <Bokeh uid={u} dots={[[30, 24, 26, 'c'], [292, 30, 24, 'v'], [170, 20, 16, 'w']]} />
      <polygon points={poly([q[0], q[1], q[3], q[2]])} fill="#3a2a1a" transform="translate(0 5)" />
      <polygon points={poly([q[0], q[1], q[3], q[2]])} fill="#fbf7ef" />
      {yard('red', 0, 0)}
      {yard('green', 0.6, 0)}
      {yard('blue', 0, 0.6)}
      {yard('yellow', 0.6, 0.6)}
      {inner(0, 0)}
      {inner(0.6, 0)}
      {inner(0, 0.6)}
      {inner(0.6, 0.6)}
      {lines}
      <polygon points={poly([bilerp(q, 0.4, 0.4), bilerp(q, 0.6, 0.4), c])} fill={LUDO_FLAT.green} />
      <polygon points={poly([bilerp(q, 0.6, 0.4), bilerp(q, 0.6, 0.6), c])} fill={LUDO_FLAT.yellow} />
      <polygon points={poly([bilerp(q, 0.6, 0.6), bilerp(q, 0.4, 0.6), c])} fill={LUDO_FLAT.blue} />
      <polygon points={poly([bilerp(q, 0.4, 0.6), bilerp(q, 0.4, 0.4), c])} fill={LUDO_FLAT.red} />
      {pawnAt('red', 0.14, 0.16, 'r1')}
      {pawnAt('red', 0.27, 0.2, 'r2')}
      {pawnAt('green', 0.74, 0.17, 'g1')}
      {pawnAt('green', 0.86, 0.22, 'g2')}
      {pawnAt('blue', 0.16, 0.78, 'b1')}
      {pawnAt('yellow', 0.76, 0.8, 'y1')}
      {pawnAt('yellow', 0.52, 0.66, 'y2')}
      <Die3D x={262} y={96} a={30} />
    </Frame>
  );
}

function MoversCover() {
  const u = useUid();
  const floor: [Pt, Pt, Pt, Pt] = [[40, 128], [280, 128], [-40, 204], [360, 204]];
  return (
    <Frame uid={u} from="#222c52" to="#0d1229">
      <defs>
        <linearGradient id={`${u}-cone`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd27a" stopOpacity="0.45" />
          <stop offset="1" stopColor="#ffd27a" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Back wall panels and shelving. */}
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <rect key={i} x={i * 42} y="0" width="40" height="128" fill={i % 2 ? '#1c2548' : '#1f2950'} />
      ))}
      {[18, 236].map((sx) => (
        <g key={sx}>
          <rect x={sx} y="34" width="66" height="94" fill="none" stroke="#3a4a85" strokeWidth="3" />
          {[62, 96].map((sy) => (
            <rect key={sy} x={sx} y={sy} width="66" height="3" fill="#3a4a85" />
          ))}
          {[
            [4, 44, 18, 18],
            [26, 48, 14, 14],
            [44, 40, 18, 22],
            [6, 76, 22, 20],
            [34, 80, 16, 16],
            [10, 108, 18, 20],
            [40, 104, 20, 24],
          ].map(([cx, cy, cw, ch], i) => (
            <g key={i}>
              <rect x={sx + cx!} y={cy} width={cw} height={ch} fill="#b8783a" stroke="#6e4219" strokeWidth="1" />
              <path d={`M${sx + cx!} ${cy} l${cw} ${ch}`} stroke="#6e4219" strokeWidth="1" />
            </g>
          ))}
        </g>
      ))}
      {/* Lamps. */}
      {[118, 204].map((lx) => (
        <g key={lx}>
          <polygon points={`${lx - 10},22 ${lx + 10},22 ${lx + 62},150 ${lx - 62},150`} fill={`url(#${u}-cone)`} />
          <line x1={lx} y1="0" x2={lx} y2="14" stroke="#0b1022" strokeWidth="2" />
          <path d={`M${lx - 12} 24 L${lx - 6} 14 H${lx + 6} L${lx + 12} 24 Z`} fill="#2a3358" stroke="#0b1022" strokeWidth="1" />
          <ellipse cx={lx} cy="24" rx="9" ry="2.5" fill="#fff3c4" />
        </g>
      ))}
      {/* Floor and hazard stripe. */}
      <PerspectiveBoard quad={floor} rows={4} cols={8} light="#46506f" dark="#3c4562" edge="#1a2038" />
      <polygon points={cell(floor, 0, 0, 1, 0.07)} fill="#f2b705" />
      {Array.from({ length: 20 }, (_, i) => (
        <polygon key={i} points={cell(floor, i / 20, 0, i / 20 + 0.025, 0.07)} fill="#141826" />
      ))}
      {/* Delivery target. */}
      <Glow uid={u} id="t" x={252} y={180} r={34} color="#34f0b0" opacity={0.6} />
      <polygon points="252,168 282,180 252,192 222,180" fill="none" stroke="#34f0b0" strokeWidth="2.5" />
      <polygon points="252,174 266,180 252,186 238,180" fill="#34f0b0" />
      {/* Crate (isometric). */}
      <g strokeLinejoin="round">
        <polygon points="176,98 214,116 176,134 138,116" fill="#f0b46a" stroke="#6e4219" strokeWidth="1.2" />
        <polygon points="138,116 176,134 176,178 138,160" fill="url(#ga-crate) #d6913f" stroke="#6e4219" strokeWidth="1.2" />
        <polygon points="176,134 214,116 214,160 176,178" fill="#a8692a" stroke="#6e4219" strokeWidth="1.2" />
        <path d="M138 116 L176 178 M176 134 L138 160 M176 134 L214 160 M214 116 L176 178" stroke="#6e4219" strokeWidth="1.4" opacity="0.8" />
        <path d="M157 107 L195 125" stroke="#6e4219" strokeWidth="1" opacity="0.6" />
      </g>
      {/* The mover. */}
      <g transform="translate(66 108) scale(1.45)">
        <MoverPiece />
      </g>
    </Frame>
  );
}

function PoolCover() {
  const u = useUid();
  return (
    <Frame uid={u} from="#0f6b44" to="#06301e">
      <defs>
        <radialGradient id={`${u}-felt`} cx="0.5" cy="0.45" r="0.65">
          <stop offset="0" stopColor="#2bb877" />
          <stop offset="1" stopColor="#0a4a2d" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${u}-eight`} cx="0.35" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#6b7280" />
          <stop offset="0.35" stopColor="#1f2229" />
          <stop offset="1" stopColor="#020203" />
        </radialGradient>
        <linearGradient id={`${u}-cue`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#3b200d" />
          <stop offset="0.7" stopColor="#c98b4a" />
          <stop offset="1" stopColor="#f1d3a2" />
        </linearGradient>
        {(['#f5c542', '#e5484d', '#2f6fd6'] as const).map((c, i) => (
          <radialGradient key={c} id={`${u}-b${i}`} cx="0.35" cy="0.3" r="0.75">
            <stop offset="0" stopColor="#fff" stopOpacity="0.9" />
            <stop offset="0.25" stopColor={c} />
            <stop offset="1" stopColor="#111" />
          </radialGradient>
        ))}
      </defs>
      <rect width="320" height="200" fill={`url(#${u}-felt)`} />
      <rect width="320" height="16" fill="#4a2a16" />
      <rect y="16" width="320" height="5" fill="#0b3a24" />
      <ellipse cx="160" cy="16" rx="13" ry="7" fill="#050807" />
      <ellipse cx="8" cy="16" rx="12" ry="7" fill="#050807" />
      <ellipse cx="312" cy="16" rx="12" ry="7" fill="#050807" />
      <ellipse cx="208" cy="152" rx="40" ry="9" fill="#000" opacity="0.35" />
      <ellipse cx="116" cy="176" rx="20" ry="5" fill="#000" opacity="0.35" />
      <ellipse cx="270" cy="182" rx="16" ry="4" fill="#000" opacity="0.35" />
      <circle cx="96" cy="78" r="11" fill={`url(#${u}-b2)`} />
      <circle cx="116" cy="160" r="18" fill={`url(#${u}-b0)`} />
      <circle cx="270" cy="168" r="15" fill={`url(#${u}-b1)`} />
      <circle cx="206" cy="116" r="36" fill={`url(#${u}-eight)`} />
      <circle cx="196" cy="106" r="13.5" fill="#f8fafc" />
      <text x="196" y="111.5" textAnchor="middle" fontSize="15" fontWeight="800" fill="#0b0b0f" fontFamily="system-ui, sans-serif">
        8
      </text>
      <ellipse cx="190" cy="94" rx="9" ry="5" fill="#fff" opacity="0.35" />
      <g transform="rotate(-24 120 190)">
        <rect x="-40" y="186" width="200" height="8" rx="4" fill={`url(#${u}-cue)`} />
        <rect x="156" y="186" width="8" height="8" fill="#f8fafc" />
        <rect x="163" y="186.5" width="4" height="7" rx="1.5" fill="#3b82f6" />
      </g>
    </Frame>
  );
}

const COVERS: Record<GameId, () => ReactNode> = {
  puzzle: MoversCover,
  chess: ChessCover,
  checkers: DraughtsCover,
  ludo: LudoCover,
  pool: PoolCover,
};

/** The cover scene for a game (fills its box; crops rather than distorts). */
export function GameCover({ gameId }: { gameId: GameId }) {
  const Cover = COVERS[gameId];
  return <Cover />;
}

/** Hub hero: the Games Arena at night (chess, draughts, Ludo and a die on a lit table). */
export function HubHeroArt() {
  const u = useUid();
  return (
    <svg viewBox="0 0 640 300" preserveAspectRatio="xMaxYMid slice" className="arena-art arena-hero-art" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${u}-fade`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#0b1022" stopOpacity="1" />
          <stop offset="0.38" stopColor="#0b1022" stopOpacity="0" />
        </linearGradient>
      </defs>
      <Bokeh uid={u} dots={[[300, 60, 46, 'v'], [520, 40, 60, 'c'], [620, 120, 40, 'v'], [410, 30, 26, 'w'], [250, 140, 24, 'c'], [600, 230, 30, 'w']]} />
      <g opacity="0.55">
        <Skyline x0={200} x1={640} base={206} tone="#141a3c" seed={7} />
      </g>
      <PerspectiveBoard quad={[[250, 204], [700, 204], [150, 320], [760, 320]]} rows={3} cols={9} light="#d9c09a" dark="#6e4a2e" edge="#2a170b" />
      <Glow uid={u} id="k" x={455} y={150} r={130} color="#8b5cf6" opacity={0.5} />
      <Die3D x={326} y={196} a={40} />
      <Disc cx={598} cy={262} rx={40} ry={14} h={10} side="b" />
      <Disc cx={598} cy={248} rx={40} ry={14} h={10} side="b" />
      <Disc cx={540} cy={290} rx={34} ry={12} h={9} side="w" crown />
      <Pawn x={392} y={276} s={0.85} hue="red" />
      <Pawn x={636} y={210} s={0.7} hue="yellow" />
      <Pawn x={268} y={276} s={0.72} hue="blue" />
      <ChessAt x={452} y={262} s={1.95} piece={{ colour: 'w', type: 'k' }} gold />
      <ChessAt x={540} y={252} s={1.35} piece={{ colour: 'b', type: 'n' }} />
      <rect width="640" height="300" fill={`url(#${u}-fade)`} />
    </svg>
  );
}
