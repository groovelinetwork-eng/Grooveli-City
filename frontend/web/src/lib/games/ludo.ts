/**
 * Ludo on the web: presentation helpers. Nothing here decides a rule. The
 * Grooveli server rolls the dice, lists the tokens that may move
 * (`movableTokens`), moves them, captures, passes turns, takes players out
 * and decides the result. These functions only place what the server sent on
 * a drawn board and put it into words.
 *
 * Board topology comes from the server's `board` field
 * (backend/api/src/games/engines/ludo.engine.ts view()):
 *   loop 52 squares numbered clockwise; startSquares red 0, green 13,
 *   yellow 26, blue 39; safeSquares; homeColumn 5; home 56.
 * Token positions are relative to their own colour: -1 yard, 0…(home −
 * homeColumn − 1) steps round the loop from that colour's start, then the
 * home column, then home. The server also sends `squares`: the absolute loop
 * square of every token on the loop, which is what the board draws.
 *
 * The drawing is the classic 15 × 15 cross: each colour owns one quarter (13
 * loop squares from its start square, its yard and its home column). The
 * quarter a colour sits in follows from its start square (start ÷ 13), so the
 * picture always agrees with the server's numbering. A topology this drawing
 * can't show (another loop size, column length or start layout) is reported
 * as unsupported instead of being drawn wrongly.
 */
import { LUDO_COLOURS, type LudoBoardView, type LudoColour, type LudoSession, type PlayerOutcome } from '@grooveli/frontend-domain/api';

export type { LudoColour };
export const COLOUR_LABEL: Record<LudoColour, string> = { red: 'Red', green: 'Green', yellow: 'Yellow', blue: 'Blue' };
/** Shape drawn on every token and swatch so ownership never depends on colour alone. */
export const COLOUR_EMBLEM: Record<LudoColour, 'circle' | 'triangle' | 'square' | 'diamond'> = { red: 'circle', green: 'triangle', yellow: 'square', blue: 'diamond' };
export const EMBLEM_LABEL: Record<(typeof COLOUR_EMBLEM)[LudoColour], string> = { circle: 'circle', triangle: 'triangle', square: 'square', diamond: 'diamond' };
export const isColour = (s: unknown): s is LudoColour => typeof s === 'string' && (LUDO_COLOURS as readonly string[]).includes(s);

// ── Topology ──────────────────────────────────────────────────────────────
export interface LudoTopology {
  loop: number;
  homeColumn: number;
  home: number;
  /** Last relative position on the loop (home − homeColumn − 1). */
  lastLoopStep: number;
  starts: Record<LudoColour, number>;
  safe: ReadonlySet<number>;
  /** Board quarter (0 top-left … 3 bottom-left, clockwise) of each colour in the drawing. */
  quarter: Record<LudoColour, 0 | 1 | 2 | 3>;
}

const QUARTER = 13;
const GRID = 15;

/** The server's board description as a drawable topology, or why it can't be drawn. */
export function ludoTopology(board: LudoBoardView['board']): { ok: true; topology: LudoTopology } | { ok: false; reason: string } {
  const { loop, homeColumn, home, startSquares, safeSquares } = board;
  if (loop !== QUARTER * 4) return { ok: false, reason: `a ${loop}-square loop` };
  if (homeColumn !== 5) return { ok: false, reason: `a ${homeColumn}-square home column` };
  const lastLoopStep = home - homeColumn - 1;
  if (lastLoopStep !== loop - 2) return { ok: false, reason: `home at step ${home}` };
  const starts = {} as Record<LudoColour, number>;
  const quarter = {} as Record<LudoColour, 0 | 1 | 2 | 3>;
  const used = new Set<number>();
  for (const c of LUDO_COLOURS) {
    const s = startSquares[c];
    if (s === undefined || !Number.isInteger(s) || s < 0 || s >= loop || s % QUARTER !== 0 || used.has(s)) return { ok: false, reason: `the ${c} start square` };
    used.add(s);
    starts[c] = s;
    quarter[c] = (s / QUARTER) as 0 | 1 | 2 | 3;
  }
  if (safeSquares.some((s) => !Number.isInteger(s) || s < 0 || s >= loop)) return { ok: false, reason: 'the safe squares' };
  return { ok: true, topology: { loop, homeColumn, home, lastLoopStep, starts, safe: new Set(safeSquares), quarter } };
}

// ── Geometry (board units: the board is 15 × 15; a cell's centre is x + 0.5) ──
export interface Point {
  x: number;
  y: number;
}
/** Quarter-turn clockwise about the board centre (screen coordinates, y down). */
const turn = (p: Point): Point => ({ x: GRID - p.y, y: p.x });
export function rotate(p: Point, times: number): Point {
  let q = p;
  for (let i = 0; i < ((times % 4) + 4) % 4; i++) q = turn(q);
  return q;
}
const centre = (x: number, y: number): Point => ({ x: x + 0.5, y: y + 0.5 });

/**
 * The 13 loop cells of the top-left quarter, from its start square
 * clockwise: along the left arm to the centre, up the top arm, across its tip.
 */
const QUARTER_TRACK: readonly Point[] = [
  [1, 6], [2, 6], [3, 6], [4, 6], [5, 6],
  [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
  [7, 0], [8, 0],
].map(([x, y]) => centre(x!, y!));
/** Home column of the top-left quarter's colour: the middle row of the left arm, outside in. */
const QUARTER_LANE: readonly Point[] = [1, 2, 3, 4, 5].map((x) => centre(x, 7));
/** Yard slots for tokens 0–3 of the top-left quarter. */
const QUARTER_YARD: readonly Point[] = [
  { x: 2, y: 2 },
  { x: 4, y: 2 },
  { x: 2, y: 4 },
  { x: 4, y: 4 },
];
/** Home slots (inside the colour's triangle of the centre) for tokens 0–3. */
const QUARTER_HOME: readonly Point[] = [
  { x: 6.3, y: 7.2 },
  { x: 6.3, y: 7.8 },
  { x: 6.85, y: 7.2 },
  { x: 6.85, y: 7.8 },
];

/** Centre of absolute loop square `square` (0–51), before view rotation. */
export function loopPoint(square: number): Point {
  const q = Math.floor(square / QUARTER) % 4;
  return rotate(QUARTER_TRACK[square % QUARTER]!, q);
}

export const yardPoint = (topo: LudoTopology, colour: LudoColour, token: number): Point => rotate(QUARTER_YARD[token]!, topo.quarter[colour]);
export const lanePoint = (topo: LudoTopology, colour: LudoColour, step: number): Point => rotate(QUARTER_LANE[step - 1]!, topo.quarter[colour]);
export const homePoint = (topo: LudoTopology, colour: LudoColour, token: number): Point => rotate(QUARTER_HOME[token]!, topo.quarter[colour]);

/** Where a token is, in the board's own terms. */
export type TokenPlace =
  | { kind: 'yard' }
  | { kind: 'loop'; step: number; square: number }
  | { kind: 'column'; step: number }
  | { kind: 'home' };

/**
 * A token's place from its relative position. Loop squares come from the
 * server's `squares` when it sends one; it must agree with start + position.
 */
export function tokenPlace(topo: LudoTopology, colour: LudoColour, position: number, serverSquare: number | null | undefined): TokenPlace {
  if (position === -1) return { kind: 'yard' };
  if (position === topo.home) return { kind: 'home' };
  if (position >= 0 && position <= topo.lastLoopStep) {
    const computed = (topo.starts[colour] + position) % topo.loop;
    if (serverSquare !== undefined && serverSquare !== null && serverSquare !== computed) throw new RangeError(`Server square ${serverSquare} disagrees with ${colour} position ${position}`);
    return { kind: 'loop', step: position, square: computed };
  }
  if (position > topo.lastLoopStep && position < topo.home) return { kind: 'column', step: position - topo.lastLoopStep };
  throw new RangeError(`Ludo position ${position} is off the board`);
}

/** Board point of a token (before view rotation). */
export function tokenPoint(topo: LudoTopology, colour: LudoColour, token: number, place: TokenPlace): Point {
  switch (place.kind) {
    case 'yard':
      return yardPoint(topo, colour, token);
    case 'home':
      return homePoint(topo, colour, token);
    case 'loop':
      return loopPoint(place.square);
    case 'column':
      return lanePoint(topo, colour, place.step);
  }
}

/** Quarter-turns that put `colour`'s yard at the bottom left (where your own yard sits). */
export const viewTurns = (topo: LudoTopology, colour: LudoColour | null): number => (colour ? (3 - topo.quarter[colour] + 4) % 4 : 0);

export interface PlacedToken {
  colour: LudoColour;
  token: number;
  position: number;
  place: TokenPlace;
  /** Centre in board units after view rotation. */
  at: Point;
  /** Size relative to a cell (1 = alone on a cell). */
  scale: number;
  /** Other tokens on the same loop or column cell (shared squares). */
  sharing: number;
}

const STACK: Record<number, { dx: number; dy: number }[]> = {
  1: [{ dx: 0, dy: 0 }],
  2: [{ dx: -0.2, dy: 0 }, { dx: 0.2, dy: 0 }],
  3: [{ dx: -0.2, dy: -0.18 }, { dx: 0.2, dy: -0.18 }, { dx: 0, dy: 0.2 }],
  4: [{ dx: -0.2, dy: -0.2 }, { dx: 0.2, dy: -0.2 }, { dx: -0.2, dy: 0.2 }, { dx: 0.2, dy: 0.2 }],
};
const grid3 = (i: number) => ({ dx: ((i % 3) - 1) * 0.28, dy: ((Math.floor(i / 3) % 3) - 1) * 0.28 });

/**
 * Every token of the colours in play, placed for drawing. Tokens sharing a
 * cell are fanned out (never hidden behind each other) and drawn smaller.
 * Colours taken out of the game are left off (the server sends them back to
 * the yard).
 */
export function placeTokens(topo: LudoTopology, board: LudoBoardView, turns: number): PlacedToken[] {
  const out = new Set(board.outColours);
  const raw: (Omit<PlacedToken, 'at' | 'scale' | 'sharing'> & { base: Point })[] = [];
  for (const colour of board.colours) {
    if (out.has(colour)) continue;
    (board.tokens[colour] ?? []).forEach((position, token) => {
      const place = tokenPlace(topo, colour, position, board.squares[colour]?.[token]);
      raw.push({ colour, token, position, place, base: tokenPoint(topo, colour, token, place) });
    });
  }
  const groups = new Map<string, number[]>();
  raw.forEach((t, i) => {
    if (t.place.kind !== 'loop' && t.place.kind !== 'column') return;
    const key = `${t.base.x},${t.base.y}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const placed = raw.map((t) => ({ ...t, at: rotate(t.base, turns), scale: t.place.kind === 'home' ? 0.5 : t.place.kind === 'yard' ? 0.95 : 0.8, sharing: 0 }));
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const n = members.length;
    members.forEach((idx, k) => {
      const off = n <= 4 ? STACK[n]![k]! : grid3(k);
      const p = placed[idx]!;
      p.at = { x: p.at.x + off.dx, y: p.at.y + off.dy };
      p.scale = n === 2 ? 0.58 : n <= 4 ? 0.5 : 0.36;
      p.sharing = n - 1;
    });
  }
  return placed.map(({ base: _base, ...t }) => t);
}

// ── Step-by-step movement (display only) ──────────────────────────────────
/** Time per square when a token walks along its path. */
export const LUDO_STEP_MS = 170;

/**
 * The relative positions a token passes through on a move the server reports
 * (`last.from` → `last.to`), ending at `to`: leaving the yard is one step onto
 * the start square; otherwise every square from `from + 1` to `to`. Anything
 * that isn't a plain forward move (unknown, backwards, off the board) is a
 * single jump to `to`, so the drawing never invents a route.
 */
export function ludoStepPositions(topo: LudoTopology, from: number | undefined, to: number | undefined): number[] {
  if (to === undefined || !Number.isInteger(to) || to < 0 || to > topo.home) return [];
  if (from === undefined || !Number.isInteger(from)) return [to];
  if (from === -1) return to === 0 ? [0] : [to];
  if (to <= from || to - from > 12) return [to];
  return Array.from({ length: to - from }, (_, i) => from + 1 + i);
}

/** A token's walk as view points: the square it left, each square passed, then its final place. */
export interface LudoWalk {
  colour: LudoColour;
  token: number;
  /** View points, the first being where the token was before the move. */
  points: Point[];
  /** Tokens this move captured: they stay on the landing square until the walk ends. */
  captured: { colour: LudoColour; token: number }[];
}

/** The walk for the server's last action, or null when it didn't move a token along the board. */
export function ludoWalk(topo: LudoTopology, board: LudoBoardView, turns: number): LudoWalk | null {
  const last = board.last;
  if (!last || last.token === undefined || last.from === undefined || last.to === undefined) return null;
  const { seat: colour, token, from } = last;
  const steps = ludoStepPositions(topo, from, last.to);
  if (!steps.length) return null;
  const at = (position: number) => rotate(tokenPoint(topo, colour, token, tokenPlace(topo, colour, position, null)), turns);
  let points: Point[];
  try {
    points = [at(from), ...steps.map(at)];
  } catch {
    return null; // a position this board can't draw: show the move as a jump
  }
  const captured = (last.captured ?? []).map((c) => ({ colour: c.seat, token: c.token }));
  return { colour, token, points, captured };
}

// ── Seats, turns and words ────────────────────────────────────────────────
/**
 * Practice: one account at every colour, no clock (the adapter's `kind`).
 * Not `controlsEverySeat` alone: in an online game whose other players are
 * all out, the last player also holds every seat still in play.
 */
export const isPractice = (session: LudoSession) => session.kind === 'practice';

/** The colours this account plays, in turn order. */
export const viewerColours = (session: LudoSession): LudoColour[] => (session.board?.colours ?? []).filter((c) => session.play?.yourSeats.includes(c));

/** The account at a colour, by the server's seat map (never by player order). */
export function colourPlayer(session: LudoSession, colour: LudoColour): { playerId: string; name: string } | null {
  const playerId = session.play?.seats[colour];
  if (!playerId) return null;
  const p = session.players.find((x) => x.playerId === playerId);
  return { playerId, name: p?.displayName?.trim() || 'Player' };
}

/** Colour whose turn it is (server `turn`, only while active). */
export function colourToMove(session: LudoSession): LudoColour | null {
  if (session.status !== 'active' || !session.board) return null;
  const t = session.board.turn;
  return t && session.play?.toMove.includes(t) ? t : null;
}

/** How a colour stands: playing, taken out (and how), or the winner. */
export type ColourStatus = 'playing' | 'out' | 'left' | 'won' | 'lost';
export function colourStatus(session: LudoSession, colour: LudoColour): ColourStatus {
  const out = session.play?.out[colour] ?? (session.board?.outColours.includes(colour) ? 'loss' : null);
  if (out === 'abandoned') return 'left';
  if (out) return 'out';
  if (session.status === 'finished') return ludoWinner(session) === colour ? 'won' : 'lost';
  return 'playing';
}

export const tokensHome = (board: LudoBoardView, colour: LudoColour, home = board.board.home) => (board.tokens[colour] ?? []).filter((p) => p === home).length;

/** The account still has a colour in play (not taken out). */
export function viewerStillPlaying(session: LudoSession): boolean {
  return session.status === 'active' && viewerColours(session).some((c) => colourStatus(session, c) === 'playing');
}

/** Name for a colour in sentences: "You", "Grace (Yellow)", or "Red" in practice. */
export function who(session: LudoSession, colour: LudoColour, viewerId: string): string {
  if (isPractice(session)) return COLOUR_LABEL[colour];
  const p = colourPlayer(session, colour);
  if (p?.playerId === viewerId) return 'You';
  return p ? `${p.name} (${COLOUR_LABEL[colour]})` : COLOUR_LABEL[colour];
}

export type DicePhase = 'roll' | 'move' | 'wait' | 'over';
/** What the viewer can do with the dice right now, from the server's state. */
export function dicePhase(session: LudoSession): DicePhase {
  const board = session.board;
  if (session.status !== 'active' || !board) return 'over';
  if (!session.play?.myTurn) return 'wait';
  return board.dice === null ? 'roll' : 'move';
}

export function ludoTurnText(session: LudoSession, viewerId: string): string {
  if (session.status === 'finished') return 'Game over';
  const colour = colourToMove(session);
  if (!colour || !session.board) return '';
  const dice = session.board.dice;
  const mine = session.play?.myTurn;
  const label = COLOUR_LABEL[colour];
  if (isPractice(session)) return dice === null ? `${label} to roll` : `${label} rolled ${dice}: choose a token`;
  if (mine) return dice === null ? `Your turn (${label}): roll the dice` : `Your turn (${label}): you rolled ${dice}, choose a token`;
  return `${who(session, colour, viewerId)} is playing`;
}

/** A token's position in words. */
export function placeText(place: TokenPlace, topo: LudoTopology): string {
  switch (place.kind) {
    case 'yard':
      return 'in the yard';
    case 'home':
      return 'home';
    case 'column':
      return `in the home column, step ${place.step} of ${topo.homeColumn}`;
    case 'loop': {
      const safe = topo.safe.has(place.square) ? ', a safe square' : '';
      return place.step === 0 ? `on its start square${safe}` : `on the track, ${place.step} ${place.step === 1 ? 'step' : 'steps'} from start${safe}`;
    }
  }
}

/** "Red token 2, on the track, 12 steps from start" */
export function tokenLabel(colour: LudoColour, token: number, place: TokenPlace, topo: LudoTopology): string {
  return `${COLOUR_LABEL[colour]} token ${token + 1}, ${placeText(place, topo)}`;
}

/** What the last action did, from the server's `last`. Null before anything has happened. */
export function lastActionText(session: LudoSession, viewerId: string, topo: LudoTopology): string | null {
  const board = session.board;
  const last = board?.last;
  if (!board || !last || !isColour(last.seat)) return null;
  const name = who(session, last.seat, viewerId);
  const roll = last.roll;
  if (last.passed === 'three-sixes') return `${name} rolled a third 6 in a row, so the turn ended.`;
  if (last.passed === 'no-move') return roll === 6 ? `${name} rolled 6, but no token could move. A 6 earns another roll.` : `${name} rolled ${roll ?? '?'}, but no token could move, so the turn passed.`;
  if (last.token === undefined || last.from === undefined || last.to === undefined) return roll ? `${name} rolled ${roll}.` : null;
  const to = safePlace(topo, last.seat, last.to);
  let where: string;
  if (last.from === -1) where = `brought token ${last.token + 1} out of the yard`;
  else if (to?.kind === 'home') where = `moved token ${last.token + 1} home`;
  else if (to?.kind === 'column') where = `moved token ${last.token + 1} up the home column (step ${to.step} of ${topo.homeColumn})`;
  else where = `moved token ${last.token + 1} forward ${last.to - last.from} ${last.to - last.from === 1 ? 'square' : 'squares'}${to?.kind === 'loop' && topo.safe.has(to.square) ? ' onto a safe square' : ''}`;
  let text = `${name} rolled ${roll ?? '?'} and ${where}`;
  if (last.captured?.length) {
    const caught = last.captured.map((c) => `${COLOUR_LABEL[c.seat]} token ${c.token + 1}`).join(' and ');
    text += `, sending ${caught} back to the yard`;
  }
  return `${text}.`;
}

function safePlace(topo: LudoTopology, colour: LudoColour, position: number): TokenPlace | null {
  try {
    return tokenPlace(topo, colour, position, undefined);
  } catch {
    return null;
  }
}

// ── Results ───────────────────────────────────────────────────────────────
/** Colour that won: from the outcome map when seats are different accounts, else the colour with every token home. */
export function ludoWinner(session: LudoSession): LudoColour | null {
  const play = session.play;
  const board = session.board;
  if (session.status !== 'finished' || !play?.result || !board) return null;
  const allHome = board.colours.find((c) => !board.outColours.includes(c) && tokensHome(board, c) === 4);
  if (play.result.reason === 'all-tokens-home' && allHome) return allHome;
  if (isPractice(session)) return null;
  const winners = board.colours.filter((c) => play.result!.outcomes[play.seats[c] ?? ''] === 'win');
  return winners.length === 1 ? winners[0]! : null;
}

export interface LudoSummary {
  headline: string;
  detail: string;
  tone: 'win' | 'loss' | 'draw' | 'neutral';
  winner: LudoColour | null;
}

const OUTCOME_HEADLINE: Partial<Record<PlayerOutcome, { headline: string; tone: LudoSummary['tone'] }>> = {
  win: { headline: 'You won', tone: 'win' },
  loss: { headline: 'You lost', tone: 'loss' },
  abandoned: { headline: 'You left this game', tone: 'loss' },
};

/**
 * The final result as the server recorded it. Only the winner is named: the
 * server records win or loss per player, not finishing places, so no ranking
 * is shown. An account holding every colour (practice) is told which colour
 * won, never "you won".
 */
export function summariseLudoResult(session: LudoSession, viewerId: string): LudoSummary | null {
  const play = session.play;
  if (session.status !== 'finished' || !play?.result) return null;
  const { reason, outcomes } = play.result;
  const winner = ludoWinner(session);
  const winnerName = winner ? who(session, winner, viewerId) : null;
  const detailFor = (): string => {
    switch (reason) {
      case 'all-tokens-home':
        return winner ? `${winnerName === 'You' ? 'You' : winnerName} brought all four tokens home first.` : 'A player brought all four tokens home.';
      case 'last-player-standing':
        return winner ? `Every other player left the game or ran out of time, so ${winnerName === 'You' ? 'you were' : `${winnerName} was`} the last player standing.` : 'Only one player was left in the game.';
      case 'resignation':
        return winner ? `The other player resigned, so ${winnerName === 'You' ? 'you win' : `${winnerName} wins`}.` : 'A player resigned.';
      case 'timeout':
        return winner ? `The other player ran out of time, so ${winnerName === 'You' ? 'you win' : `${winnerName} wins`}.` : 'A player ran out of time.';
      case 'abandoned':
        return 'A player left the game and did not come back in time.';
      case 'resigned':
        return 'This practice game was ended before a result.';
      default:
        return 'The game has finished.';
    }
  };
  const detail = detailFor();
  if (isPractice(session)) {
    if (reason === 'resigned') return { headline: 'Practice game ended', detail, tone: 'neutral', winner: null };
    return { headline: winner ? `${COLOUR_LABEL[winner]} wins` : 'Game over', detail, tone: 'neutral', winner };
  }
  const mine = outcomes[viewerId];
  const knockedOut = viewerColours(session).some((c) => play.out[c]);
  if (mine === 'loss' && knockedOut) return { headline: 'You were out of this game', detail: `You resigned or ran out of time before the end. ${winner ? `${winnerName} won.` : ''}`.trim(), tone: 'loss', winner };
  const known = mine ? OUTCOME_HEADLINE[mine] : undefined;
  if (known) return { ...known, detail, winner };
  return { headline: winner ? `${winnerName} won` : 'Game over', detail, tone: 'neutral', winner };
}

/** Outcome badge text per colour once finished (no places: the server records none). */
export function colourOutcomeText(session: LudoSession, colour: LudoColour): string | null {
  switch (colourStatus(session, colour)) {
    case 'won':
      return 'Winner';
    case 'out':
      return 'Out';
    case 'left':
      return 'Left the game';
    case 'lost':
      return session.status === 'finished' ? 'Did not win' : null;
    default:
      return null;
  }
}
