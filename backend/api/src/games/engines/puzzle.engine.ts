import { z } from 'zod';
import { Applied, EngineResult, GameEngine, IllegalMoveError, Seat } from './engine';

/**
 * "Grooveli Movers": a single-player box-pushing puzzle with our own levels.
 * Push every crate onto a delivery spot. You can push one crate at a time and
 * never pull. The server replays every step, so a solve can't be faked.
 *
 * Level symbols: "#" wall, " " floor, "." delivery spot, "$" crate,
 * "*" crate on a spot, "@" mover, "+" mover on a spot.
 * Steps: "U" "D" "L" "R" (case doesn't matter).
 *
 * A session plays the levels in order; solving the last one wins the game.
 */

export interface PuzzleLevel { name: string; rows: string[] }

/** Every level was checked solvable by a full search (shortest solutions are in test/puzzle.e2e-spec.ts). */
export const PUZZLE_LEVELS: PuzzleLevel[] = [
  { name: 'First Delivery', rows: ['#######', '#     #', '# @$ .#', '#     #', '#######'] },
  { name: 'Two Crates', rows: ['########', '#   .  #', '# $ #  #', '# @$  .#', '#      #', '########'] },
  { name: 'Loading Bay', rows: ['#######', '#.  ..#', '# $$  #', '#  #$ #', '# @   #', '#######'] },
  { name: 'Corner Office', rows: ['########', '#  #   #', '# $  $ #', '#.# @#.#', '#   $  #', '#  .## #', '########'] },
  { name: 'Back Room', rows: [' ######', ' #    #', '##$## #', '# . $ ##', '# .@$. #', '#  #   #', '########'] },
  { name: 'Market Day', rows: ['#########', '#   #   #', '# $ . $ #', '#.  @  .#', '# $ . $ #', '#   #   #', '#########'] },
];

export interface PuzzleState {
  /** Index of the level being played. */
  level: number;
  /** Steps taken on this level so far: lower case = walk, upper case = push. Replayed to rebuild the board. */
  steps: string;
  /** Levels finished, in order, with their step and push counts. */
  solved: { level: number; steps: number; pushes: number }[];
}

export const PuzzleMove = z.discriminatedUnion('action', [
  z.object({ action: z.literal('steps'), steps: z.string().regex(/^[UDLRudlr]{1,500}$/, 'Use up to 500 of U, D, L, R') }).strict(),
  z.object({ action: z.literal('undo'), count: z.number().int().min(1).max(500).optional() }).strict(),
  z.object({ action: z.literal('restart') }).strict(),
]);
export type PuzzleMove = z.infer<typeof PuzzleMove>;

const SEATS = ['p'] as const;
const DIRS: Record<string, [number, number]> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };

interface Board { walls: Set<string>; goals: Set<string>; boxes: Set<string>; x: number; y: number; width: number; height: number }
const k = (x: number, y: number) => `${x},${y}`;

function load(level: PuzzleLevel): Board {
  const b: Board = { walls: new Set(), goals: new Set(), boxes: new Set(), x: 0, y: 0, width: Math.max(...level.rows.map((r) => r.length)), height: level.rows.length };
  level.rows.forEach((row, y) => [...row].forEach((c, x) => {
    if (c === '#') b.walls.add(k(x, y));
    if ('.*+'.includes(c)) b.goals.add(k(x, y));
    if ('$*'.includes(c)) b.boxes.add(k(x, y));
    if ('@+'.includes(c)) { b.x = x; b.y = y; }
  }));
  return b;
}

/** Applies one step; returns "u"/"U" etc. (upper case when a crate moved). Throws on walls and blocked crates. */
function step(b: Board, dir: string, n: number): string {
  const [dx, dy] = DIRS[dir]!;
  const nx = b.x + dx, ny = b.y + dy;
  if (b.walls.has(k(nx, ny))) throw new IllegalMoveError(`Step ${n} (${dir}) walks into a wall`);
  let pushed = false;
  if (b.boxes.has(k(nx, ny))) {
    const bx = nx + dx, by = ny + dy;
    if (b.walls.has(k(bx, by)) || b.boxes.has(k(bx, by))) throw new IllegalMoveError(`Step ${n} (${dir}) pushes a crate that can't move`);
    b.boxes.delete(k(nx, ny));
    b.boxes.add(k(bx, by));
    pushed = true;
  }
  b.x = nx;
  b.y = ny;
  return pushed ? dir : dir.toLowerCase();
}

function replay(state: PuzzleState): Board {
  const b = load(PUZZLE_LEVELS[state.level]!);
  [...state.steps].forEach((s, i) => step(b, s.toUpperCase(), i + 1));
  return b;
}

const isSolved = (b: Board) => [...b.boxes].every((x) => b.goals.has(x));
const pushes = (steps: string) => [...steps].filter((c) => c === c.toUpperCase()).length;

function render(b: Board): string[] {
  const rows: string[] = [];
  for (let y = 0; y < b.height; y++) {
    let row = '';
    for (let x = 0; x < b.width; x++) {
      const key = k(x, y), goal = b.goals.has(key);
      if (b.walls.has(key)) row += '#';
      else if (b.x === x && b.y === y) row += goal ? '+' : '@';
      else if (b.boxes.has(key)) row += goal ? '*' : '$';
      else row += goal ? '.' : ' ';
    }
    rows.push(row.replace(/\s+$/, ''));
  }
  return rows;
}

const finishedAll = (s: PuzzleState) => s.solved.length >= PUZZLE_LEVELS.length;

export const puzzleEngine: GameEngine<PuzzleState, PuzzleMove> = {
  seats: SEATS,
  moveSchema: PuzzleMove,
  drawsAllowed: false,

  start() {
    return { level: 0, steps: '', solved: [] };
  },

  toMove(state) {
    return finishedAll(state) ? [] : ['p'];
  },

  apply(state, _seat, move): Applied<PuzzleState> {
    if (finishedAll(state)) throw new IllegalMoveError('Every level is already solved');
    if (move.action === 'restart') {
      return { state: { ...state, steps: '' }, record: { action: 'restart', level: state.level + 1 } };
    }
    if (move.action === 'undo') {
      const count = Math.min(move.count ?? 1, state.steps.length);
      if (count === 0) throw new IllegalMoveError('Nothing to undo');
      return { state: { ...state, steps: state.steps.slice(0, -count) }, record: { action: 'undo', count, level: state.level + 1 } };
    }
    const b = replay(state);
    let taken = '';
    for (const s of move.steps.toUpperCase()) {
      if (isSolved(b)) throw new IllegalMoveError('This level was solved before all the steps were used: send only the steps you need');
      taken += step(b, s, state.steps.length + taken.length + 1);
    }
    const steps = state.steps + taken;
    const record = { action: 'steps', level: state.level + 1, steps: taken, solved: isSolved(b) };
    if (!isSolved(b)) return { state: { ...state, steps }, record };
    // Solved: note it and move on to the next level.
    const solved = [...state.solved, { level: state.level + 1, steps: steps.length, pushes: pushes(steps) }];
    const level = Math.min(state.level + 1, PUZZLE_LEVELS.length - 1);
    return { state: { level, steps: '', solved }, record };
  },

  result(state): EngineResult | null {
    return finishedAll(state) ? { outcomes: { p: 'win' }, reason: 'all-levels-solved' } : null;
  },

  timeoutResult(_state, seat: Seat) {
    return { outcomes: { [seat]: 'loss' }, reason: 'timeout' };
  },

  view(state) {
    const done = finishedAll(state);
    const level = PUZZLE_LEVELS[state.level]!;
    const b = replay(state);
    return {
      level: state.level + 1,
      levelCount: PUZZLE_LEVELS.length,
      levelName: level.name,
      board: done ? [] : render(b),
      mover: done ? null : { x: b.x, y: b.y },
      steps: state.steps.length,
      pushes: pushes(state.steps),
      solved: state.solved,
    };
  },
};
