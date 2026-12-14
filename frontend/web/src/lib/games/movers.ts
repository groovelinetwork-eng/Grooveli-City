/**
 * Grooveli Movers presentation helpers. Display and input only: the backend
 * puzzle engine (backend/api/src/games/engines/puzzle.engine.ts) decides every
 * step, push, solve and level change. Nothing here predicts a move's outcome.
 */
import { parsePuzzleBoard, type GameActionOutcome, type PuzzleBoardView, type PuzzleCell } from '@grooveli/frontend-domain/api';

export type MoverDirection = 'U' | 'D' | 'L' | 'R';

export const DIRECTION_LABELS: Record<MoverDirection, string> = { U: 'up', D: 'down', L: 'left', R: 'right' };

/** Arrow keys and W A S D (either case). */
const KEY_DIRECTIONS: Record<string, MoverDirection> = {
  ArrowUp: 'U',
  ArrowDown: 'D',
  ArrowLeft: 'L',
  ArrowRight: 'R',
  w: 'U',
  W: 'U',
  s: 'D',
  S: 'D',
  a: 'L',
  A: 'L',
  d: 'R',
  D: 'R',
};

export interface KeyLike {
  key: string;
  repeat?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
}

/** True for elements that take typing or their own arrow keys. */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  return !!el.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="listbox"], [role="menu"], [role="slider"], [role="tablist"], dialog');
}

/**
 * The direction a key press asks for, or null when the game must not react:
 * held-down auto-repeat (one press = one step), modifier shortcuts (browser and
 * assistive-technology commands), presses already handled, and presses inside
 * form fields, menus or dialogs.
 */
export function directionForKey(e: KeyLike): MoverDirection | null {
  if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return null;
  const dir = KEY_DIRECTIONS[e.key];
  if (!dir) return null;
  return isTypingTarget(e.target) ? null : dir;
}

export type MoversTile = 'outside' | 'floor' | 'wall';

export interface MoversCellView extends PuzzleCell {
  x: number;
  y: number;
  tile: MoversTile;
}

export interface MoversBoardModel {
  width: number;
  height: number;
  cells: MoversCellView[];
  mover: { x: number; y: number } | null;
  crates: number;
  cratesOnTarget: number;
  targets: number;
}

/**
 * Board rows → drawable cells. Floor reachable from the mover (crates don't
 * block this, walls do) is the warehouse; other spaces are outside it and are
 * not drawn, so irregular levels keep their real outline. Returns null for an
 * empty or unreadable board (the game is over, or the payload is malformed).
 */
export function buildMoversBoard(view: Pick<PuzzleBoardView, 'board' | 'mover'>): MoversBoardModel | null {
  if (!view.board.length) return null;
  const grid = parsePuzzleBoard(view.board);
  if (!grid) return null;
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const inside = new Set<string>();
  const start = view.mover ?? findMover(grid);
  if (start && grid[start.y]?.[start.x] && !grid[start.y]![start.x]!.wall) {
    const queue: [number, number][] = [[start.x, start.y]];
    inside.add(`${start.x},${start.y}`);
    while (queue.length) {
      const [x, y] = queue.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        const key = `${nx},${ny}`;
        const cell = grid[ny]?.[nx];
        if (!cell || cell.wall || inside.has(key)) continue;
        inside.add(key);
        queue.push([nx, ny]);
      }
    }
  }
  const cells: MoversCellView[] = [];
  let crates = 0;
  let cratesOnTarget = 0;
  let targets = 0;
  grid.forEach((row, y) =>
    row.forEach((c, x) => {
      // Anything with a piece on it is part of the warehouse even if the flood fill missed it.
      const tile: MoversTile = c.wall ? 'wall' : inside.has(`${x},${y}`) || c.goal || c.crate || c.mover ? 'floor' : 'outside';
      cells.push({ ...c, x, y, tile });
      if (c.crate) crates++;
      if (c.goal) targets++;
      if (c.crate && c.goal) cratesOnTarget++;
    }),
  );
  return { width, height, cells, mover: view.mover ?? start, crates, cratesOnTarget, targets };
}

function findMover(grid: PuzzleCell[][]): { x: number; y: number } | null {
  for (let y = 0; y < grid.length; y++) {
    const x = grid[y]!.findIndex((c) => c.mover);
    if (x >= 0) return { x, y };
  }
  return null;
}

/** Plain-language board summary for assistive technology. */
export function describeMoversBoard(view: PuzzleBoardView, model: MoversBoardModel | null): string {
  const head = `Level ${view.level} of ${view.levelCount}: ${view.levelName}.`;
  if (!model) return `${head} No board to show.`;
  const mover = model.mover ? ` Mover at column ${model.mover.x + 1}, row ${model.mover.y + 1}.` : '';
  return `${head} ${model.width} columns by ${model.height} rows.${mover} ${model.cratesOnTarget} of ${model.crates} crate${model.crates === 1 ? '' : 's'} on delivery spots.`;
}

/**
 * Restart asks first when it would throw away real work: any crate pushed, or
 * five or more steps walked. A couple of exploratory steps restart directly.
 */
export const restartNeedsConfirmation = (view: Pick<PuzzleBoardView, 'steps' | 'pushes'>) => view.pushes > 0 || view.steps >= 5;

/** The level the backend just recorded as solved, when `next` solved one more than `prev`. */
export function newlySolvedLevel(prev: PuzzleBoardView | null | undefined, next: PuzzleBoardView | null | undefined) {
  if (!prev || !next || next.solved.length <= prev.solved.length) return null;
  return next.solved[next.solved.length - 1] ?? null;
}

/** What the player is told after a move, undo or restart that didn't apply. */
export function moversOutcomeMessage(outcome: GameActionOutcome<unknown>): { tone: 'info' | 'error'; text: string } | null {
  switch (outcome.status) {
    case 'applied':
    case 'busy':
    case 'aborted':
      return null;
    case 'conflict':
      return { tone: 'info', text: 'This game changed in another tab or device. The latest board is shown; nothing was sent twice.' };
    case 'uncertain':
      return { tone: 'error', text: 'We could not confirm that action. The board below has been refreshed from the server; check it before moving again.' };
    case 'rejected': {
      const e = outcome.error;
      switch (e.category) {
        case 'validation':
          return { tone: 'info', text: illegalMoveText(e.message) };
        case 'invalid-state':
          return { tone: 'info', text: e.message || 'This game is over, so nothing more can be played.' };
        case 'not-found':
          return { tone: 'error', text: 'This game could not be found. It may belong to another account.' };
        case 'unauthenticated':
          return { tone: 'error', text: 'Your session has ended. Sign in again to keep playing.' };
        case 'forbidden':
          return { tone: 'error', text: 'You do not have permission to play this game.' };
        case 'rate-limited':
          return { tone: 'error', text: 'You are moving faster than Grooveli allows. Wait a moment, then carry on.' };
        case 'unavailable':
        case 'server':
          return { tone: 'error', text: 'Grooveli Games is unavailable right now. Your board is unchanged; try again shortly.' };
        default:
          return { tone: 'error', text: e.message || 'That action could not be completed.' };
      }
    }
  }
}

const WALL_SIDE: Record<MoverDirection, string> = { U: 'above', D: 'below', L: 'to the left', R: 'to the right' };

/** Server illegal-move messages ("Step 1 (U) walks into a wall") as one-step feedback. */
export function illegalMoveText(message: string): string {
  const m = /^Step \d+ \(([UDLR])\) (walks into a wall|pushes a crate that can't move)$/.exec(message);
  if (m) return m[2] === 'walks into a wall' ? `Blocked: there is a wall ${WALL_SIDE[m[1] as MoverDirection]}.` : "Blocked: that crate can't move that way.";
  if (message === 'Nothing to undo') return 'Nothing to undo on this level.';
  return message || 'That move is not allowed.';
}
