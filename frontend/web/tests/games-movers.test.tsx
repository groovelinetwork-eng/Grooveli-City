/**
 * Grooveli Movers (G03): board mapping against real engine output, input
 * handling, HTTP synchronisation through the G02 hooks, progress, completion,
 * availability and error states. The games service is a fake; every board it
 * returns is a view the backend puzzle engine actually produced
 * (tests/fixtures/movers-engine.json, generated read-only from
 * backend/api/src/games/engines/puzzle.engine.ts at 6eafbcd).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, adaptGameSession, createSessionEpoch, type GameSession, type GamesService, type PuzzleBoardView } from '@grooveli/frontend-domain/api';
import fixture from './fixtures/movers-engine.json';

// ── Controlled mode, account, catalogue and games service ────────────────
const state = vi.hoisted(() => ({
  dataMode: 'api' as 'api' | 'mock',
  userId: 'user-me' as string,
  authStatus: 'authenticated' as string,
  catalogue: { data: [{ id: 'puzzle', availability: 'available' }] as { id: string; availability: string; message?: string }[] | undefined, isError: false },
}));
vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: new Proxy(actual.config, { get: (t, k) => (k === 'dataMode' ? state.dataMode : t[k as keyof typeof t]) }) };
});
const epoch = createSessionEpoch();
const refreshAuth = vi.fn(async () => {});
vi.mock('@/lib/auth/api-auth', () => ({
  useOptionalAuth: () =>
    state.dataMode === 'api' ? { status: state.authStatus, epoch, session: state.authStatus === 'authenticated' ? { user: { id: state.userId } } : null, refresh: refreshAuth } : null,
}));
const svc = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock('@/lib/api/runtime', () => ({
  getGamesService: () => {
    if (state.dataMode !== 'api') throw new Error('Playable games need the live Grooveli Games service (API mode).');
    return svc as unknown as GamesService;
  },
}));
const refetchCatalogue = vi.fn();
vi.mock('@/lib/api/hooks', () => ({
  useGamesCatalogue: () => ({ data: state.catalogue.data, isError: state.catalogue.isError, isFetching: false, refetch: refetchCatalogue }),
}));
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/games/grooveli-movers',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
}));

const { MoversGame } = await import('@/components/games/movers/movers-game');
const { MoversEntry } = await import('@/components/games/movers/movers-entry');
const { GamesCatalogue } = await import('@/components/games/games-catalogue');
const { MoversBoard } = await import('@/components/games/movers/movers-board');
const movers = await import('@/lib/games/movers');
const { gameIdFromSlug, gamePlayPath } = await import('@/lib/games/catalogue');
const { routeIntegration } = await import('@/lib/integration/registry');

// ── Real engine views as backend sessions ────────────────────────────────
const ME = 'user-me';
const VIEWS = fixture.views as PuzzleBoardView[];
const LAST = VIEWS.length - 1;
const LEVEL_START = [0, 2, 13, 30, 55, 80];
/** The session after `i` single-step moves along the shortest solutions (seq = i). */
function wire(i: number, sessionId = 'sess-1', view: PuzzleBoardView = VIEWS[i]!) {
  const finished = i === LAST;
  return {
    sessionId,
    gameId: 'puzzle',
    status: finished ? 'finished' : 'active',
    players: [{ playerId: ME, displayName: 'Me' }],
    state: {
      ...view,
      seats: { p: ME },
      toMove: finished ? [] : ['p'],
      yourSeats: ['p'],
      clocksMs: null,
      drawOfferBy: null,
      seq: i,
      ...(finished ? { result: { outcomes: { [ME]: 'win' }, reason: 'all-levels-solved' } } : {}),
    },
  };
}
const at = (i: number, sessionId?: string): GameSession => adaptGameSession(wire(i, sessionId), 'test');
const withView = (seq: number, view: PuzzleBoardView) => adaptGameSession(wire(seq, 'sess-1', view), 'test');
const err = (category: ApiError['category'], message = 'x', extra: Partial<{ retryAfterMs: number; status: number }> = {}) =>
  new ApiError({ category, operation: 'POST /games/sessions/{sessionId}/moves', message, ...extra });

let qc: QueryClient;
const renderWith = (ui: ReactNode) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const board = () => screen.getByTestId('movers-board');
const pieces = (name: string) => board().querySelectorAll(`[data-piece="${name}"]`).length;
const key = (k: string, init: KeyboardEventInit = {}) => act(async () => void fireEvent.keyDown(window, { key: k, ...init }));

beforeEach(() => {
  state.dataMode = 'api';
  state.userId = ME;
  state.authStatus = 'authenticated';
  state.catalogue = { data: [{ id: 'puzzle', availability: 'available' }], isError: false };
  for (const k of Object.keys(svc)) delete svc[k];
  push.mockReset();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => qc.clear());

// ── Board mapping (pure) ─────────────────────────────────────────────────
describe('board mapping against real engine output', () => {
  it('reads every view of a full six-level run with the right size and pieces', () => {
    const seen = new Set<string>();
    VIEWS.forEach((v, i) => {
      v.board.forEach((r) => [...r].forEach((c) => seen.add(c)));
      const model = movers.buildMoversBoard(v);
      if (i === LAST) return expect(model).toBeNull(); // finished: the server sends no board
      expect(model).not.toBeNull();
      expect(model!.height).toBe(v.board.length);
      expect(model!.width).toBe(Math.max(...v.board.map((r) => r.length)));
      expect(model!.cells).toHaveLength(model!.width * model!.height);
      expect(model!.crates).toBe(model!.targets); // every level has one spot per crate
      expect(model!.mover).toEqual(v.mover);
      const moverCell = model!.cells.find((c) => c.mover)!;
      expect({ x: moverCell.x, y: moverCell.y }).toEqual(v.mover);
    });
    expect([...seen].sort()).toEqual([' ', '#', '$', '*', '+', '.', '@'].sort()); // all seven symbols occur
  });

  it('keeps irregular outlines: spaces outside the walls are not drawn as floor', () => {
    const backRoom = movers.buildMoversBoard(VIEWS[LEVEL_START[4]!]!)!; // " ######" rows
    expect(backRoom.cells.find((c) => c.x === 0 && c.y === 0)!.tile).toBe('outside');
    expect(backRoom.cells.find((c) => c.x === 0 && c.y === 2)!.tile).toBe('wall');
    expect(backRoom.cells.filter((c) => c.tile === 'floor').every((c) => !c.wall)).toBe(true);
  });

  it('rejects unreadable rows instead of guessing', () => {
    expect(movers.buildMoversBoard({ board: ['#X#'], mover: null })).toBeNull();
    expect(movers.buildMoversBoard({ board: [], mover: null })).toBeNull();
  });

  it.each(LEVEL_START.map((i, n) => [n + 1, i] as const))('renders level %i from its real starting board', (_level, i) => {
    const v = VIEWS[i]!;
    const model = movers.buildMoversBoard(v)!;
    render(<MoversBoard view={v} model={model} description={movers.describeMoversBoard(v, model)} />);
    const rows = v.board.join('');
    const count = (chars: string) => [...rows].filter((c) => chars.includes(c)).length;
    expect(pieces('crate')).toBe(count('$'));
    expect(pieces('crate-on-target')).toBe(count('*'));
    expect(pieces('target')).toBe(count('.*+'));
    expect(pieces('mover')).toBe(1);
    expect(board().getAttribute('viewBox')).toBe(`0 0 ${model.width * 64} ${model.height * 64}`);
    expect(screen.getByText(new RegExp(`Level ${v.level} of 6: ${v.levelName}`))).toBeInTheDocument();
  });

  it('draws a crate on a spot with a check badge and the mover standing on a spot over its marker', () => {
    const star = VIEWS[7]!; // Two Crates, one crate delivered
    const m1 = movers.buildMoversBoard(star)!;
    const { unmount } = render(<MoversBoard view={star} model={m1} description="" />);
    expect(pieces('crate-on-target')).toBe(1);
    expect(board().querySelectorAll('.mv-check')).toHaveLength(1);
    unmount();
    const plus = VIEWS[18]!; // Loading Bay, mover on a spot ("+")
    expect(plus.board.join('')).toContain('+');
    const m2 = movers.buildMoversBoard(plus)!;
    render(<MoversBoard view={plus} model={m2} description="" />);
    const cell = board().querySelector(`[data-cell="${plus.mover!.x},${plus.mover!.y}"] [data-piece="target"]`);
    expect(cell).not.toBeNull();
  });
});

describe('input and copy helpers', () => {
  it('maps arrows and W A S D, and ignores repeats, modifiers and typing targets', () => {
    expect(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 's', 'a', 'd', 'W', 'D'].map((k) => movers.directionForKey({ key: k }))).toEqual(['U', 'D', 'L', 'R', 'U', 'D', 'L', 'R', 'U', 'R']);
    expect(movers.directionForKey({ key: 'ArrowUp', repeat: true })).toBeNull();
    expect(movers.directionForKey({ key: 'ArrowUp', ctrlKey: true })).toBeNull();
    expect(movers.directionForKey({ key: 'a', metaKey: true })).toBeNull();
    expect(movers.directionForKey({ key: 'Enter' })).toBeNull();
    const input = document.createElement('input');
    expect(movers.directionForKey({ key: 'w', target: input })).toBeNull();
  });

  it('turns engine refusals into one-step feedback', () => {
    expect(movers.illegalMoveText(fixture.errors.wall.replace('Step 2 (U)', 'Step 1 (U)'))).toBe('Blocked: there is a wall above.');
    expect(movers.illegalMoveText(fixture.errors.blockedCrate)).toBe("Blocked: that crate can't move that way.");
    expect(movers.illegalMoveText(fixture.errors.nothingToUndo)).toBe('Nothing to undo on this level.');
  });

  it('asks before a restart only when it throws away real work', () => {
    expect(movers.restartNeedsConfirmation({ steps: 2, pushes: 0 })).toBe(false);
    expect(movers.restartNeedsConfirmation({ steps: 5, pushes: 0 })).toBe(true);
    expect(movers.restartNeedsConfirmation({ steps: 1, pushes: 1 })).toBe(true);
  });

  it('spots the level the server just solved', () => {
    expect(movers.newlySolvedLevel(VIEWS[1], VIEWS[2])).toEqual({ level: 1, steps: 2, pushes: 2 });
    expect(movers.newlySolvedLevel(VIEWS[2], VIEWS[3])).toBeNull();
    expect(movers.newlySolvedLevel(null, VIEWS[2])).toBeNull();
  });
});

// ── Routes ───────────────────────────────────────────────────────────────
describe('routes', () => {
  it('maps slugs and registers /games as integrated', () => {
    expect(gameIdFromSlug('grooveli-movers')).toBe('puzzle');
    expect(gameIdFromSlug('international-draughts')).toBe('checkers');
    expect(gameIdFromSlug('sokoban')).toBeNull();
    expect(gamePlayPath('puzzle', 'abc')).toBe('/games/grooveli-movers/play/abc');
    expect(routeIntegration('/games').status).toBe('integrated');
    expect(routeIntegration('/games/grooveli-movers/play/abc').status).toBe('integrated');
  });

  it('404s unknown games, other games’ play URLs and malformed session ids without any request', async () => {
    const play = (await import('@/app/(public)/games/[gameSlug]/play/[sessionId]/page')).default;
    const page = (await import('@/app/(public)/games/[gameSlug]/page')).default;
    svc.getSession = vi.fn();
    // G04: Chess and International Draughts have boards; G05: Ludo too. Pool still doesn't.
    await expect(play({ params: Promise.resolve({ gameSlug: 'pool', sessionId: 'abc' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(play({ params: Promise.resolve({ gameSlug: 'chess', sessionId: '../x' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(play({ params: Promise.resolve({ gameSlug: 'grooveli-movers', sessionId: '../etc' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(page({ params: Promise.resolve({ gameSlug: 'sokoban' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(await play({ params: Promise.resolve({ gameSlug: 'grooveli-movers', sessionId: 'sess-1' }) })).toBeTruthy();
    expect(svc.getSession).not.toHaveBeenCalled();
  });
});

// ── Gameplay ─────────────────────────────────────────────────────────────
async function openAt(i: number) {
  svc.getSession = vi.fn(async () => at(i));
  const r = renderWith(<MoversGame sessionId="sess-1" />);
  await screen.findByTestId('movers-board');
  return r;
}

describe('gameplay', () => {
  it('loads the authoritative board and sends one step with the seq it was looking at', async () => {
    await openAt(0);
    expect(screen.getByText('First Delivery')).toBeInTheDocument();
    expect(screen.getByTestId('movers-steps')).toHaveTextContent('0');
    svc.move = vi.fn(async () => at(1));
    await key('ArrowRight');
    expect(svc.move).toHaveBeenCalledTimes(1);
    expect(svc.move).toHaveBeenCalledWith('sess-1', 'puzzle', { action: 'steps', steps: 'R' }, 0);
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('1'));
    expect(screen.getByTestId('movers-pushes')).toHaveTextContent('1');
    expect(screen.getByRole('status', { name: '' })).toBeDefined();
  });

  it('sends the on-screen arrows and W A S D the same way', async () => {
    await openAt(2); // Two Crates start
    svc.move = vi.fn(async () => at(3));
    fireEvent.click(screen.getByRole('button', { name: 'Move up' }));
    await waitFor(() => expect(svc.move).toHaveBeenCalledWith('sess-1', 'puzzle', { action: 'steps', steps: 'U' }, 2));
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('1'));
    svc.move = vi.fn(async () => at(4));
    await key('a');
    expect(svc.move).toHaveBeenCalledWith('sess-1', 'puzzle', { action: 'steps', steps: 'L' }, 3);
  });

  it('never queues or repeats: held keys and presses during a pending step send nothing', async () => {
    await openAt(0);
    const d = deferred<GameSession>();
    svc.move = vi.fn(() => d.promise);
    await key('ArrowRight');
    await key('ArrowRight', { repeat: true });
    await key('ArrowRight');
    fireEvent.click(screen.getByRole('button', { name: 'Move right' }));
    expect(svc.move).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(at(1)));
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('1'));
    expect(svc.move).toHaveBeenCalledTimes(1);
  });

  it('ignores keys typed into fields, with modifiers, or while a dialog is open', async () => {
    await openAt(0);
    svc.move = vi.fn(async () => at(1));
    const input = document.createElement('input');
    document.body.appendChild(input);
    await act(async () => void fireEvent.keyDown(input, { key: 'ArrowRight' }));
    await key('ArrowRight', { ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    expect(await screen.findByRole('heading', { name: 'How to play Grooveli Movers' })).toBeInTheDocument();
    await key('ArrowRight');
    expect(svc.move).not.toHaveBeenCalled();
    input.remove();
  });

  it('reports a wall without changing the board, and refreshes from the server', async () => {
    await openAt(0);
    svc.move = vi.fn(async () => {
      throw err('validation', 'Step 1 (U) walks into a wall', { status: 400 });
    });
    svc.getSession = vi.fn(async () => at(0));
    await key('w');
    expect((await screen.findAllByText('Blocked: there is a wall above.'))[0]).toBeInTheDocument();
    expect(svc.getSession).toHaveBeenCalled(); // reconcile, never a resend
    expect(svc.move).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('movers-steps')).toHaveTextContent('0');
  });

  it('on a stale seq it shows the newer board from the server and does not replay the step', async () => {
    await openAt(2);
    svc.move = vi.fn(async () => {
      throw err('conflict', 'Out of date: the game is at action 5. Reload and try again.', { status: 409 });
    });
    svc.getSession = vi.fn(async () => at(5)); // another tab played on
    await key('ArrowUp');
    expect((await screen.findAllByText(/changed in another tab or device/))[0]).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('3'));
    expect(svc.move).toHaveBeenCalledTimes(1);
  });

  it('on an unconfirmed result (network loss) refreshes instead of retrying', async () => {
    await openAt(0);
    svc.move = vi.fn(async () => {
      throw err('network', 'lost');
    });
    svc.getSession = vi.fn(async () => at(1)); // it did apply
    await key('ArrowRight');
    expect(await screen.findByText(/could not confirm that action/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('1'));
    expect(svc.move).toHaveBeenCalledTimes(1);
  });

  it('a late, older board never replaces a newer one', async () => {
    await openAt(4);
    svc.move = vi.fn(async () => at(5));
    await key('ArrowRight');
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('3'));
    svc.getSession = vi.fn(async () => at(3)); // a stale refresh answer
    await act(async () => void (await qc.refetchQueries()));
    expect(screen.getByTestId('movers-steps')).toHaveTextContent('3');
  });

  it('pauses controls when rate limited', async () => {
    await openAt(0);
    svc.move = vi.fn(async () => {
      throw err('rate-limited', 'slow down', { status: 429, retryAfterMs: 30_000 });
    });
    await key('ArrowRight');
    expect(await screen.findByText(/moving faster than Grooveli allows/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move right' })).toBeDisabled();
    await key('ArrowRight');
    expect(svc.move).toHaveBeenCalledTimes(1);
  });

  it('undo and restart are off with nothing to take back', async () => {
    await openAt(2); // Two Crates, untouched
    expect(screen.getByRole('button', { name: 'Undo step' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart level' })).toBeDisabled();
  });

  it('undo sends the backend undo action, once', async () => {
    await openAt(4); // Two Crates, 2 steps in
    svc.move = vi.fn(async () => withView(5, VIEWS[3]!)); // the undo is action 5; the board is the one after step 1
    fireEvent.click(screen.getByRole('button', { name: 'Undo step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo step' }));
    await waitFor(() => expect(svc.move).toHaveBeenCalledWith('sess-1', 'puzzle', { action: 'undo' }, 4));
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('1'));
    expect(svc.move).toHaveBeenCalledTimes(1);
  });

  it('restart asks first when work would be lost, and restarts the same game', async () => {
    await openAt(7); // Two Crates, 5 steps and 3 pushes in
    svc.move = vi.fn(async () => withView(8, VIEWS[2]!));
    svc.createSession = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: 'Restart level' }));
    const dialog = await screen.findByRole('heading', { name: 'Restart this level?' });
    expect(svc.move).not.toHaveBeenCalled();
    expect(dialog.closest('dialog')).toHaveTextContent('clears your 5 steps');
    fireEvent.click(screen.getByRole('button', { name: 'Restart level 2' }));
    await waitFor(() => expect(svc.move).toHaveBeenCalledWith('sess-1', 'puzzle', { action: 'restart' }, 7));
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('0'));
    expect(svc.createSession).not.toHaveBeenCalled();
  });

  it('restart without meaningful progress goes straight through', async () => {
    await openAt(14); // Loading Bay after one walking step ("u")
    expect(VIEWS[14]).toMatchObject({ level: 3, steps: 1, pushes: 0 });
    svc.move = vi.fn(async () => withView(15, VIEWS[13]!));
    fireEvent.click(screen.getByRole('button', { name: 'Restart level' }));
    await waitFor(() => expect(svc.move).toHaveBeenCalledWith('sess-1', 'puzzle', { action: 'restart' }, 14));
    expect(screen.queryByRole('heading', { name: 'Restart this level?' })).toBeNull();
  });

  it('shows the server’s automatic move to the next level when a level is solved', async () => {
    await openAt(1);
    svc.move = vi.fn(async () => at(2));
    await key('ArrowRight');
    const done = await screen.findByTestId('movers-level-done');
    expect(done).toHaveTextContent('Level 1 complete: First Delivery');
    expect(done).toHaveTextContent('Delivered in 2 steps with 2 pushes');
    expect(done).toHaveTextContent('moved you on to level 2: Two Crates');
    expect(screen.getByText('Two Crates')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Solved levels' })).toHaveTextContent('Level 1: 2 steps, 2 pushes');
  });

  it('shows the final result from the server after the last level', async () => {
    await openAt(LAST - 1);
    svc.move = vi.fn(async () => at(LAST));
    await key('ArrowRight');
    const result = await screen.findByTestId('movers-result');
    expect(result).toHaveTextContent('All 6 levels solved');
    const rows = within(result).getAllByRole('row');
    expect(rows).toHaveLength(8); // header, six levels, total
    expect(rows.at(-1)).toHaveTextContent('Total10636');
    expect(screen.queryByTestId('movers-board')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move up' })).toBeNull();
    expect(result).not.toHaveTextContent(/score|xp|reward|star|rank/i);
  });

  it('opening a finished game shows its result, not a board', async () => {
    svc.getSession = vi.fn(async () => at(LAST));
    renderWith(<MoversGame sessionId="sess-1" />);
    expect(await screen.findByTestId('movers-result')).toHaveTextContent('All 6 levels solved');
  });

  it('removes its key listener when it leaves the page', async () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = await openAt(0);
    svc.move = vi.fn();
    unmount();
    expect(remove).toHaveBeenCalledWith('keydown', expect.any(Function));
    await key('ArrowRight');
    expect(svc.move).not.toHaveBeenCalled();
    remove.mockRestore();
  });
});

describe('gameplay states', () => {
  it('mock mode shows an honest notice and makes no requests', async () => {
    state.dataMode = 'mock';
    svc.getSession = vi.fn();
    renderWith(<MoversGame sessionId="sess-1" />);
    expect(screen.getByText(/no game server, so no board is shown/)).toBeInTheDocument();
    expect(screen.queryByTestId('movers-board')).toBeNull();
    expect(svc.getSession).not.toHaveBeenCalled();
  });

  it('asks signed-out visitors to sign in and returns them to the game', async () => {
    state.authStatus = 'anonymous';
    svc.getSession = vi.fn();
    renderWith(<MoversGame sessionId="sess-1" />);
    expect(screen.getByRole('link', { name: 'Sign in to play' })).toHaveAttribute('href', '/login?next=%2Fgames%2Fgrooveli-movers%2Fplay%2Fsess-1');
    expect(svc.getSession).not.toHaveBeenCalled();
  });

  it('treats another account’s game as not found', async () => {
    svc.getSession = vi.fn(async () => {
      throw new ApiError({ category: 'not-found', operation: 'GET /games/sessions/{sessionId}', message: 'Not found', status: 404 });
    });
    renderWith(<MoversGame sessionId="sess-9" />);
    expect(await screen.findByText(/couldn.t find this game/)).toBeInTheDocument();
    expect(screen.queryByTestId('movers-board')).toBeNull();
  });

  it('a network failure on load offers a retry', async () => {
    svc.getSession = vi.fn(async () => {
      throw new ApiError({ category: 'unavailable', operation: 'GET /games/sessions/{sessionId}', message: 'This service is temporarily unavailable.', status: 503 });
    });
    renderWith(<MoversGame sessionId="sess-1" />);
    expect(await screen.findByText('We couldn’t load your game'.replace('’', "'"))).toBeInTheDocument();
    svc.getSession = vi.fn(async () => at(0));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('movers-board')).toBeInTheDocument();
  });

  it('respects the platform switching the game off', async () => {
    state.catalogue = { data: [{ id: 'puzzle', availability: 'maintenance', message: 'Back at 3pm.' }], isError: false };
    svc.getSession = vi.fn(async () => at(0));
    renderWith(<MoversGame sessionId="sess-1" />);
    expect(screen.getByText(/down for maintenance/)).toBeInTheDocument();
    expect(screen.getByText(/Back at 3pm/)).toBeInTheDocument();
    expect(screen.queryByTestId('movers-board')).toBeNull();
  });

  it('does not draw another game’s session', async () => {
    svc.getSession = vi.fn(async () =>
      adaptGameSession({ sessionId: 'sess-1', gameId: 'ludo', status: 'waiting', players: [{ playerId: ME, displayName: 'Me' }] }, 'test'),
    );
    renderWith(<MoversGame sessionId="sess-1" />);
    expect(await screen.findByText(/game of Ludo, not Grooveli Movers/)).toBeInTheDocument();
  });

  it('keeps each account’s games apart: a new account loads its own copy', async () => {
    svc.getSession = vi.fn(async () => at(4));
    const { rerender } = renderWith(<MoversGame sessionId="sess-1" />);
    await waitFor(() => expect(screen.getByTestId('movers-steps')).toHaveTextContent('2'));
    state.userId = 'user-other';
    svc.getSession = vi.fn(async () => {
      throw new ApiError({ category: 'not-found', operation: 'GET /games/sessions/{sessionId}', message: 'Not found', status: 404 });
    });
    rerender(<QueryClientProvider client={qc}>{<MoversGame sessionId="sess-1" />}</QueryClientProvider>);
    expect(await screen.findByText(/couldn.t find this game/)).toBeInTheDocument();
    expect(screen.queryByTestId('movers-board')).toBeNull();
  });
});

// ── Entry page and catalogue ─────────────────────────────────────────────
describe('entry page', () => {
  it('starts exactly one game per click, even when clicked repeatedly, then opens it', async () => {
    svc.listMySessions = vi.fn(async () => []);
    svc.listInvitations = vi.fn(async () => []);
    const d = deferred<GameSession>();
    svc.createSession = vi.fn(() => d.promise);
    renderWith(<MoversEntry />);
    const start = await screen.findByRole('button', { name: 'Start a game' });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    fireEvent.click(start);
    fireEvent.click(start);
    await waitFor(() => expect(svc.createSession).toHaveBeenCalledTimes(1));
    fireEvent.click(start);
    expect(svc.createSession).toHaveBeenCalledWith('puzzle', { mode: 'solo-challenge' });
    await act(async () => d.resolve(at(0, 'sess-new')));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/games/grooveli-movers/play/sess-new'));
    expect(svc.createSession).toHaveBeenCalledTimes(1);
  });

  it('offers to continue a game in progress', async () => {
    svc.listMySessions = vi.fn(async () => [at(20, 'sess-old')]);
    renderWith(<MoversEntry />);
    const link = await screen.findByRole('link', { name: 'Continue' });
    expect(link).toHaveAttribute('href', '/games/grooveli-movers/play/sess-old');
    expect(screen.getByText(/Level 3 of 6: Loading Bay/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a new game' })).toBeInTheDocument();
  });

  it('never starts a game by itself when looking up games fails', async () => {
    svc.listMySessions = vi.fn(async () => {
      throw new ApiError({ category: 'unavailable', operation: 'GET /games/sessions', message: 'down', status: 503 });
    });
    svc.createSession = vi.fn();
    renderWith(<MoversEntry />);
    expect(await screen.findByText(/couldn.t check for a game in progress/)).toBeInTheDocument();
    expect(svc.createSession).not.toHaveBeenCalled();
  });

  it('an unconfirmed start refreshes the list instead of retrying', async () => {
    svc.listMySessions = vi.fn(async () => []);
    svc.listInvitations = vi.fn(async () => []);
    svc.createSession = vi.fn(async () => {
      throw new ApiError({ category: 'timeout', operation: 'POST /games/{gameId}/sessions', message: 'slow' });
    });
    renderWith(<MoversEntry />);
    const start = await screen.findByRole('button', { name: 'Start a game' });
    await waitFor(() => expect(start).toBeEnabled());
    const before = svc.listMySessions.mock.calls.length;
    fireEvent.click(start);
    expect(await screen.findByText(/couldn.t confirm whether a new game was started/)).toBeInTheDocument();
    expect(svc.createSession).toHaveBeenCalledTimes(1);
    expect(svc.listMySessions.mock.calls.length).toBeGreaterThan(before);
    expect(push).not.toHaveBeenCalled();
  });

  it('signed out: sign in, returning here', () => {
    state.authStatus = 'anonymous';
    renderWith(<MoversEntry />);
    expect(screen.getByRole('link', { name: 'Sign in to play' })).toHaveAttribute('href', '/login?next=%2Fgames%2Fgrooveli-movers');
    expect(screen.queryByRole('button', { name: /Start/ })).toBeNull();
  });

  it.each([
    ['coming-soon', /Coming soon/],
    ['maintenance', /Down for maintenance/],
  ])('platform %s: no start button', (availability, text) => {
    state.catalogue = { data: [{ id: 'puzzle', availability }], isError: false };
    renderWith(<MoversEntry />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start/ })).toBeNull();
  });

  it('catalogue failure: unavailable with retry, nothing started', () => {
    state.catalogue = { data: undefined, isError: true };
    renderWith(<MoversEntry />);
    expect(screen.getByText('Games are unavailable right now')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetchCatalogue).toHaveBeenCalled();
  });

  it('mock mode: instructions but no start', () => {
    state.dataMode = 'mock';
    renderWith(<MoversEntry />);
    expect(screen.getByRole('heading', { name: 'How to play' })).toBeInTheDocument();
    expect(screen.getByText(/starting a game is switched off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start/ })).toBeNull();
  });
});

describe('catalogue', () => {
  it('lists every game and links only to games with a web board', () => {
    renderWith(<GamesCatalogue />);
    const items = within(screen.getByRole('list', { name: 'Games' })).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(screen.getByRole('link', { name: 'Grooveli Movers' })).toHaveAttribute('href', '/games/grooveli-movers');
    expect(screen.getByRole('link', { name: 'Chess' })).toHaveAttribute('href', '/games/chess');
    expect(screen.getByRole('link', { name: 'International Draughts' })).toHaveAttribute('href', '/games/international-draughts');
    expect(screen.getByRole('link', { name: 'Ludo' })).toHaveAttribute('href', '/games/ludo'); // G05
    expect(screen.queryByRole('link', { name: 'Pool' })).toBeNull();
    expect(screen.queryAllByText('Web board coming later')).toHaveLength(0); // Pool is "Coming soon" on the platform
  });
});
