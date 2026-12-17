/**
 * Ludo (G05): board topology and token mapping against real engine output,
 * two-, three- and four-player and practice boards, seat ownership, the
 * server-rolled die, token selection and payloads, shared squares, HTTP
 * synchronisation through the G02 hooks, the waiting lobby and manual start,
 * resignation, elimination, results, entry page and routes.
 *
 * The games service is a fake. Every board it returns is a view the backend
 * Ludo engine actually produced (tests/fixtures/ludo-engine.json, generated
 * read-only from backend/api/src/games/engines/ludo.engine.ts at 6eafbcd with
 * the dice scripted through the engine's `random` argument). Seats, seq,
 * clocks, `out` and results around those views are a simulated lifecycle,
 * built the way backend play.service.ts and games.service.ts build them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, adaptGameSession, createSessionEpoch, type GameSession, type GamesService, type LudoBoardView, type LudoSession } from '@grooveli/frontend-domain/api';
import fixture from './fixtures/ludo-engine.json';

// ── Controlled mode, account, catalogue and games service ────────────────
const state = vi.hoisted(() => ({
  dataMode: 'api' as 'api' | 'mock',
  userId: 'user-me' as string,
  authStatus: 'authenticated' as string,
  catalogue: { data: undefined as { id: string; availability: string; message?: string }[] | undefined, isError: false },
}));
vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: new Proxy(actual.config, { get: (t, k) => (k === 'dataMode' ? state.dataMode : t[k as keyof typeof t]) }) };
});
const epoch = createSessionEpoch();
vi.mock('@/lib/auth/api-auth', () => ({
  useOptionalAuth: () =>
    state.dataMode === 'api' ? { status: state.authStatus, epoch, session: state.authStatus === 'authenticated' ? { user: { id: state.userId } } : null, refresh: vi.fn() } : null,
}));
const svc = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock('@/lib/api/runtime', () => ({
  getGamesService: () => {
    if (state.dataMode !== 'api') throw new Error('Playable games need the live Grooveli Games service (API mode).');
    return svc as unknown as GamesService;
  },
}));
vi.mock('@/lib/api/hooks', () => ({
  useGamesCatalogue: () => ({ data: state.catalogue.data, isError: state.catalogue.isError, isFetching: false, refetch: vi.fn() }),
}));
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/games/ludo',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
}));

const { MatchGame } = await import('@/components/games/multiplayer/match-game');
const { MultiplayerEntry } = await import('@/components/games/multiplayer/multiplayer-entry');
const L = await import('@/lib/games/ludo');

// ── Engine views ─────────────────────────────────────────────────────────
type Step = { seat: string; kind: 'move' | 'resign'; move?: { action: 'roll' } | { action: 'move'; token: number }; roll?: number };
type Run = { name: string; seats: string[]; steps: Step[]; views: LudoBoardView[]; firstView?: number; result: { outcomes: Record<string, string>; reason: string } | null; snapshots?: Record<string, LudoBoardView>; midView?: number };
const RUNS = Object.fromEntries((fixture.runs as unknown as Run[]).map((r) => [r.name, r]));
const INITIAL = fixture.initial as unknown as Record<string, { seats: string[]; view: LudoBoardView }>;
const TWO = RUNS['two-player']!;
const FOUR = RUNS['four-player']!;
const HOME = RUNS['home-run']!;
const THREE = RUNS['three-player']!;
const allViews = (): LudoBoardView[] => [
  ...Object.values(INITIAL).map((i) => i.view),
  ...Object.values(RUNS).flatMap((r) => [...r.views, ...Object.values(r.snapshots ?? {})]),
];
const topo = () => {
  const t = L.ludoTopology(fixture.board as LudoBoardView['board']);
  if (!t.ok) throw new Error(t.reason);
  return t.topology;
};

const ME = 'user-me';
const ADA = 'user-ada';
const GRACE = 'user-grace';
const LIN = 'user-lin';
const SID = 'sess-1';
const NAMES: Record<string, string> = { [ME]: 'Me', [ADA]: 'Ada', [GRACE]: 'Grace', [LIN]: 'Lin' };

interface WireOpts {
  seq?: number;
  status?: 'waiting' | 'active' | 'finished' | 'cancelled';
  seats?: Record<string, string>;
  players?: string[];
  clocks?: boolean;
  out?: Record<string, 'loss' | 'abandoned'>;
  result?: { outcomes: Record<string, string>; reason: string };
}
/** A session around an engine view, built like backend play.service view() + games.service toApi(). */
function wire(view: LudoBoardView | null, o: WireOpts = {}) {
  const status = o.status ?? 'active';
  const players = (o.players ?? [ME, ADA]).map((p) => ({ playerId: p, displayName: NAMES[p] ?? p }));
  if (!view || status === 'waiting' || status === 'cancelled') return { sessionId: SID, gameId: 'ludo', status, players };
  const seats = o.seats ?? { red: ME, yellow: ADA };
  const clocks = o.clocks ?? true;
  const toMove = status === 'active' && view.turn ? [view.turn] : [];
  return {
    sessionId: SID,
    gameId: 'ludo',
    status,
    players,
    state: {
      ...view,
      seats,
      toMove,
      yourSeats: ['red', 'green', 'yellow', 'blue'].filter((s) => seats[s] === ME),
      ...(o.out ? { out: o.out } : {}),
      clocksMs: clocks ? Object.fromEntries(Object.keys(seats).map((s) => [s, 300_000])) : null,
      ...(clocks ? { incrementMs: 5000 } : {}),
      drawOfferBy: null,
      seq: o.seq ?? 1,
      ...(o.result ? { result: o.result } : {}),
    },
  };
}
const session = (view: LudoBoardView | null, o: WireOpts = {}) => adaptGameSession(wire(view, o), 'test') as LudoSession;
const PRACTICE_SEATS = { red: ME, green: ME, yellow: ME, blue: ME };
const practice = (view: LudoBoardView, o: WireOpts = {}) => session(view, { seats: PRACTICE_SEATS, clocks: false, players: [ME], ...o });
const err = (category: ApiError['category'], message = 'x', extra: Partial<{ retryAfterMs: number; status: number }> = {}) =>
  new ApiError({ category, operation: 'POST /games/sessions/{sessionId}/moves', message, ...extra });

let qc: QueryClient;
const renderWith = (ui: ReactNode) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
async function open(s: GameSession) {
  svc.getSession = vi.fn(async () => s);
  const r = renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
  await screen.findByTestId('ludo-board');
  return r;
}
const announcer = () => document.querySelector('.game-page > p[role="status"]')!;
const token = (key: string) => document.querySelector<HTMLElement>(`[data-token="${key}"]`)!;
const press = (el: Element) => act(async () => void fireEvent.click(el));

beforeEach(() => {
  state.dataMode = 'api';
  state.userId = ME;
  state.authStatus = 'authenticated';
  state.catalogue = { data: [{ id: 'ludo', availability: 'available' }], isError: false };
  for (const k of Object.keys(svc)) delete svc[k];
  push.mockReset();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => qc.clear());

// ── Topology and mapping ─────────────────────────────────────────────────
describe('board topology from the real engine', () => {
  it('accepts the server topology and refuses shapes this board cannot draw', () => {
    const t = topo();
    expect(t.loop).toBe(52);
    expect(t.lastLoopStep).toBe(50);
    expect(t.quarter).toEqual({ red: 0, green: 1, yellow: 2, blue: 3 });
    const board = fixture.board as LudoBoardView['board'];
    expect(L.ludoTopology({ ...board, loop: 40 })).toEqual({ ok: false, reason: 'a 40-square loop' });
    expect(L.ludoTopology({ ...board, homeColumn: 6, home: 57 })).toMatchObject({ ok: false });
    expect(L.ludoTopology({ ...board, startSquares: { ...board.startSquares, green: 12 } })).toMatchObject({ ok: false, reason: 'the green start square' });
  });

  it('draws the 52 loop squares as one closed path of neighbouring cells (diagonal only at the four inner corners)', () => {
    const t = topo();
    const cells = Array.from({ length: 52 }, (_, s) => L.loopPoint(s));
    expect(new Set(cells.map((p) => `${p.x},${p.y}`)).size).toBe(52);
    let diagonals = 0;
    for (let s = 0; s < 52; s++) {
      const a = cells[s]!;
      const b = cells[(s + 1) % 52]!;
      expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBe(1); // next square touches this one, including 51 → 0
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 2) diagonals++;
    }
    expect(diagonals).toBe(4); // the classic cross turns each inner corner diagonally
    // Start squares sit next to their own yard; home columns lead from the last loop square to the centre.
    for (const c of ['red', 'green', 'yellow', 'blue'] as const) {
      const lastLoop = L.loopPoint((t.starts[c] + t.lastLoopStep) % 52);
      const first = L.lanePoint(t, c, 1);
      expect(Math.abs(lastLoop.x - first.x) + Math.abs(lastLoop.y - first.y)).toBe(1);
      const top = L.lanePoint(t, c, 5);
      expect(Math.abs(top.x - 7.5) + Math.abs(top.y - 7.5)).toBe(2); // the step before the centre triangle
    }
    expect(L.loopPoint(0)).toEqual({ x: 1.5, y: 6.5 });
    expect(L.loopPoint(13)).toEqual({ x: 8.5, y: 1.5 });
  });

  it('places every token category and refuses positions off the board or squares that disagree', () => {
    const t = topo();
    expect(L.tokenPlace(t, 'red', -1, null)).toEqual({ kind: 'yard' });
    expect(L.tokenPlace(t, 'green', 0, 13)).toEqual({ kind: 'loop', step: 0, square: 13 });
    expect(L.tokenPlace(t, 'blue', 50, 37)).toEqual({ kind: 'loop', step: 50, square: 37 });
    expect(L.tokenPlace(t, 'yellow', 51, null)).toEqual({ kind: 'column', step: 1 });
    expect(L.tokenPlace(t, 'yellow', 55, null)).toEqual({ kind: 'column', step: 5 });
    expect(L.tokenPlace(t, 'red', 56, null)).toEqual({ kind: 'home' });
    expect(() => L.tokenPlace(t, 'red', 57, null)).toThrow(RangeError);
    expect(() => L.tokenPlace(t, 'red', 4, 5)).toThrow(/disagrees/);
    expect(L.placeText({ kind: 'loop', step: 8, square: 8 }, t)).toBe('on the track, 8 steps from start, a safe square');
  });

  it('agrees with the server’s own squares for every token in every engine view', () => {
    const t = topo();
    let checked = 0;
    for (const v of allViews()) {
      for (const c of v.colours) {
        v.tokens[c]!.forEach((p, i) => {
          const place = L.tokenPlace(t, c, p, v.squares[c]![i]); // throws on any disagreement
          expect(place.kind === 'loop' ? place.square : null).toBe(v.squares[c]![i]);
          checked++;
        });
      }
    }
    expect(checked).toBeGreaterThan(400);
  });

  it('fans out tokens that share a square, leaves colours out of the game off, and turns your yard to the bottom left', () => {
    const t = topo();
    const shared = FOUR.views.find((v) => v.squares.red?.[0] === 13 && v.squares.green?.[1] === 13)!;
    const placed = L.placeTokens(t, shared, 0);
    const red0 = placed.find((p) => p.colour === 'red' && p.token === 0)!;
    const green1 = placed.find((p) => p.colour === 'green' && p.token === 1)!;
    expect(red0.sharing).toBe(1);
    expect(green1.sharing).toBe(1);
    expect(red0.at).not.toEqual(green1.at);
    const stacked = TWO.views.find((v) => v.tokens.red![0] === 0 && v.tokens.red![1] === 0)!;
    const own = L.placeTokens(t, stacked, 0).filter((p) => p.colour === 'red' && p.place.kind === 'loop');
    expect(own).toHaveLength(2);
    expect(own[0]!.at).not.toEqual(own[1]!.at);
    const outView = THREE.views[THREE.midView!]!;
    expect(L.placeTokens(t, outView, 0).some((p) => p.colour === 'green')).toBe(false);
    for (const c of ['red', 'green', 'yellow', 'blue'] as const) {
      const yard = L.rotate(L.yardPoint(t, c, 0), L.viewTurns(t, c));
      expect(yard.x).toBeLessThan(6);
      expect(yard.y).toBeGreaterThan(9);
    }
  });

  it('puts the last action into words from the server’s `last` field', () => {
    const t = topo();
    const s = (v: LudoBoardView, seats = { red: ME, yellow: ADA }) => session(v, { seats });
    expect(L.lastActionText(s(TWO.views[1]!), ME, t)).toBe('You rolled 3, but no token could move, so the turn passed.');
    expect(L.lastActionText(s(TWO.views[3]!), ME, t)).toBe('Ada (Yellow) rolled 6 and brought token 1 out of the yard.');
    const three = TWO.views.findIndex((v) => v.last?.passed === 'three-sixes');
    expect(L.lastActionText(s(TWO.views[three]!), ME, t)).toBe('You rolled a third 6 in a row, so the turn ended.');
    const four = (v: LudoBoardView) => session(v, { seats: PRACTICE_SEATS, clocks: false, players: [ME] });
    const capture = FOUR.views.find((v) => v.last?.captured)!;
    expect(L.lastActionText(four(capture), ME, t)).toBe('Red rolled 3 and moved token 1 forward 3 squares, sending Green token 1 back to the yard.');
    const homeLast = HOME.snapshots!.firstHome!;
    expect(L.lastActionText(session(homeLast, { seats: { red: ME, yellow: ADA } }), ADA, t)).toBe('Me (Red) rolled 5 and moved token 1 home.');
    const col = HOME.snapshots!.homeColumn!;
    expect(L.lastActionText(session(col, { seats: { red: ME, yellow: ADA } }), ME, t)).toMatch(/up the home column \(step 1 of 5\)\.$/);
  });
});

// ── Board screen ─────────────────────────────────────────────────────────
describe('ludo screen', () => {
  it('draws a two-player board: red and yellow in play, green and blue drawn as unused', async () => {
    await open(session(INITIAL['2']!.view, { seq: 0 }));
    expect(document.querySelectorAll('[data-token]')).toHaveLength(8);
    expect(document.querySelector('[data-yard="green"]')!.getAttribute('class')).toContain('is-unused');
    expect(document.querySelector('[data-yard="blue"]')!.getAttribute('class')).toContain('is-unused');
    expect(document.querySelector('[data-yard="red"]')!.getAttribute('class')).toContain('is-red');
    expect(screen.getByTestId('player-red')).toHaveTextContent('Me');
    expect(screen.getByTestId('player-red')).toHaveTextContent('Red · you');
    expect(screen.getByTestId('player-yellow')).toHaveTextContent('Ada');
    expect(screen.queryByTestId('player-green')).toBeNull();
    expect(screen.getByTestId('turn-status')).toHaveTextContent('Your turn (Red): roll the dice');
  });

  it('draws three- and four-player boards from the server’s colours and seat map, not the order of players', async () => {
    const r = await open(session(INITIAL['3']!.view, { seq: 0, seats: { red: GRACE, green: ME, yellow: ADA }, players: [ADA, ME, GRACE] }));
    expect(document.querySelectorAll('[data-token]')).toHaveLength(12);
    expect(document.querySelector('[data-yard="blue"]')!.getAttribute('class')).toContain('is-unused');
    expect(screen.getByTestId('player-red')).toHaveTextContent('Grace');
    expect(screen.getByTestId('player-green')).toHaveTextContent('Green · you');
    expect(screen.getByTestId('turn-status')).toHaveTextContent('Grace (Red) is playing');
    expect(screen.queryByTestId('roll-dice')).toBeNull();
    r.unmount();
    qc.clear();
    await open(session(INITIAL['4']!.view, { seq: 0, seats: { red: ADA, green: GRACE, yellow: LIN, blue: ME }, players: [ME, ADA, GRACE, LIN] }));
    expect(document.querySelectorAll('[data-token]')).toHaveLength(16);
    expect(document.querySelectorAll('.is-unused')).toHaveLength(0);
    for (const c of ['red', 'green', 'yellow', 'blue']) expect(screen.getByTestId(`player-${c}`)).toBeInTheDocument();
    expect(screen.getByTestId('player-blue')).toHaveTextContent('Blue · you');
  });

  it('rolls only on the viewer’s turn, once, with the seq on screen, and shows the server’s die', async () => {
    const before = session(TWO.views[5]!, { seq: 5 }); // red to roll
    expect(before.board!.turn).toBe('red');
    let release!: (s: GameSession) => void;
    svc.move = vi.fn(() => new Promise<GameSession>((r) => (release = r)));
    await open(before);
    const roll = screen.getByTestId('roll-dice');
    fireEvent.click(roll);
    fireEvent.click(roll);
    await waitFor(() => expect(svc.move).toHaveBeenCalledTimes(1));
    expect(svc.move).toHaveBeenCalledWith(SID, 'ludo', { action: 'roll' }, 5);
    expect(screen.getByTestId('ludo-die')).toHaveAttribute('aria-label', 'Rolling the die');
    expect(screen.getByTestId('ludo-die')).toHaveAttribute('data-value', '');
    await act(async () => release(session(TWO.views[6]!, { seq: 6 })));
    expect(screen.getByTestId('ludo-die')).toHaveAttribute('data-value', '6');
    expect(screen.getByTestId('dice-caption')).toHaveTextContent('You rolled 6');
    expect(screen.queryByTestId('roll-dice')).toBeNull(); // a token must move first
    expect(announcer()).toHaveTextContent('You rolled 6.');
  });

  it('marks only the server’s movable tokens, selects then moves, and sends the token index', async () => {
    const rolled = session(TWO.views[6]!, { seq: 6 }); // red rolled 6, every token in the yard can move
    expect(rolled.board!.movableTokens).toEqual([0, 1, 2, 3]);
    svc.move = vi.fn(async () => session(TWO.views[7]!, { seq: 7 }));
    await open(rolled);
    expect(document.querySelectorAll('button[data-token^="red-"]')).toHaveLength(4);
    expect(document.querySelectorAll('button[data-token^="yellow-"]')).toHaveLength(0);
    await press(token('red-2'));
    expect(token('red-2')).toHaveAttribute('aria-pressed', 'true');
    expect(svc.move).not.toHaveBeenCalled();
    await press(token('red-2'));
    expect(svc.move).toHaveBeenCalledTimes(1);
    expect(svc.move).toHaveBeenCalledWith(SID, 'ludo', { action: 'move', token: 2 }, 6);
  });

  it('offers large token buttons as the alternative to the board and keeps unmovable tokens unclickable', async () => {
    // Red rolled 5 with tokens 0 and 1 out: only those can move.
    const idx = TWO.views.findIndex((v) => v.turn === 'red' && v.dice === 5);
    const v = TWO.views[idx]!;
    expect(v.movableTokens).toEqual([0, 1]);
    svc.move = vi.fn(async () => session(TWO.views[idx + 1]!, { seq: idx + 1 }));
    await open(session(v, { seq: idx }));
    const picker = screen.getByTestId('token-picker');
    expect(within(picker).getByTestId('move-token-2')).toBeDisabled();
    expect(within(picker).getByTestId('move-token-2')).toHaveTextContent('Can’t move');
    // Tokens 0 and 1 share red's start square: both selectable, fanned apart and named as sharing.
    expect(token('red-0')).toHaveAccessibleName(/^Red token 1, on its start square, a safe square, sharing its square with 1 other token\. Can move\./);
    expect(token('red-0').style.left).not.toBe(token('red-1').style.left);
    await press(within(picker).getByTestId('move-token-1'));
    expect(svc.move).toHaveBeenCalledWith(SID, 'ludo', { action: 'move', token: 1 }, idx);
  });

  it('waits on another player’s turn: no die to roll, no token buttons, nothing sent', async () => {
    svc.move = vi.fn();
    await open(session(TWO.views[4]!, { seq: 4 })); // yellow (Ada) rolled 4 and must move
    expect(screen.queryByTestId('roll-dice')).toBeNull();
    expect(document.querySelectorAll('button[data-token]')).toHaveLength(0);
    expect(screen.getByText('Waiting for Ada (Yellow) to move.')).toBeInTheDocument();
    expect(svc.move).not.toHaveBeenCalled();
  });

  it('shows the server passing the turn when no token can move, and three sixes ending a turn', async () => {
    const r = await open(session(TWO.views[1]!, { seq: 1 }));
    expect(screen.getByText('You rolled 3, but no token could move, so the turn passed.')).toBeInTheDocument();
    expect(screen.getByTestId('turn-status')).toHaveTextContent('Ada (Yellow) is playing');
    r.unmount();
    qc.clear();
    const two = TWO.views.findIndex((v) => v.sixesInARow === 2 && v.turn === 'red' && v.dice === null);
    await open(session(TWO.views[two]!, { seq: two }));
    expect(screen.getByTestId('sixes')).toHaveTextContent('Two 6s in a row this turn. A third ends the turn.');
  });

  it('shows an opponent’s action from a poll, announces it, and never goes back to an older position', async () => {
    const s3 = session(TWO.views[4]!, { seq: 4 });
    await open(s3);
    svc.getSession = vi.fn(async () => session(TWO.views[6]!, { seq: 6 }));
    await act(async () => void (await qc.refetchQueries()));
    await waitFor(() => expect(screen.getByTestId('ludo-die')).toHaveAttribute('data-value', '6'));
    expect(announcer()).toHaveTextContent(/You rolled 6\. Your turn \(Red\): you rolled 6, choose a token\./);
    svc.getSession = vi.fn(async () => s3);
    await act(async () => void (await qc.refetchQueries()));
    expect(screen.getByTestId('ludo-die')).toHaveAttribute('data-value', '6');
  });

  it('walks a moved token square by square to where the server put it, then settles', async () => {
    await open(session(TWO.views[4]!, { seq: 4 }));
    const before = token('yellow-0').style.left + token('yellow-0').style.top;
    svc.getSession = vi.fn(async () => session(TWO.views[5]!, { seq: 5 })); // yellow 0 → 4
    await act(async () => void (await qc.refetchQueries()));
    expect(token('yellow-0')).toHaveClass('is-stepping');
    const midway = token('yellow-0').style.left + token('yellow-0').style.top;
    await waitFor(() => expect(token('yellow-0')).not.toHaveClass('is-stepping'), { timeout: 3000 });
    const final = token('yellow-0').style.left + token('yellow-0').style.top;
    expect(final).not.toBe(before);
    expect(midway).not.toBe(final); // it was still on its way, not already at the destination
  });

  it('clears a selection made on an older position when a newer one arrives', async () => {
    await open(session(TWO.views[6]!, { seq: 6 }));
    await press(token('red-0'));
    expect(token('red-0')).toHaveAttribute('aria-pressed', 'true');
    svc.getSession = vi.fn(async () => session(TWO.views[6]!, { seq: 7 })); // same board, newer seq
    await act(async () => void (await qc.refetchQueries()));
    await waitFor(() => expect(token('red-0')).toHaveAttribute('aria-pressed', 'false'));
    await press(token('red-1'));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(token('red-1')).toHaveAttribute('aria-pressed', 'false'));
  });

  it('refreshes after a conflict, never re-rolls after an unconfirmed roll, and pauses on a rate limit', async () => {
    const s4 = session(TWO.views[5]!, { seq: 5 });
    svc.move = vi.fn(async () => {
      throw err('conflict', 'Out of date');
    });
    await open(s4);
    const loads = svc.getSession!.mock.calls.length;
    await press(screen.getByTestId('roll-dice'));
    expect((await screen.findAllByText(/game moved on before your roll arrived/)).length).toBeGreaterThan(0);
    expect(svc.getSession!.mock.calls.length).toBeGreaterThan(loads);

    svc.move = vi.fn(async () => {
      throw err('unavailable', 'Bad gateway', { status: 502 });
    });
    await press(screen.getByTestId('roll-dice'));
    expect(await screen.findAllByText(/couldn't confirm whether your roll was saved/)).not.toHaveLength(0);
    expect(svc.move).toHaveBeenCalledTimes(1);

    svc.move = vi.fn(async () => {
      throw err('rate-limited', 'Slow down', { retryAfterMs: 30_000 });
    });
    await press(screen.getByTestId('roll-dice'));
    expect(await screen.findByText('Actions are paused for a moment because of the request limit.')).toBeInTheDocument();
    expect(screen.getByTestId('roll-dice')).toBeDisabled();
  });

  it('explains a refused move with the server’s reason', async () => {
    svc.move = vi.fn(async () => {
      throw new ApiError({ category: 'validation', operation: 'POST', message: fixture.errors.needSix });
    });
    await open(session(TWO.views[6]!, { seq: 6 }));
    await press(screen.getByTestId('move-token-0'));
    expect(await screen.findAllByText('That move was not accepted: A token needs a 6 to leave the yard')).not.toHaveLength(0);
  });

  it('practice: one account plays every colour in turn, with no clock and no claim of an opponent', async () => {
    const p = practice(FOUR.views[0]!, { seq: 0 });
    expect(p.kind).toBe('practice');
    await open(p);
    expect(screen.getByTestId('roll-dice')).toHaveTextContent('Roll for Red');
    expect(screen.getByText(/you play every colour, with no clock\. There is no computer opponent/)).toBeInTheDocument();
    expect(screen.queryByTestId('clock-red')).toBeNull();
    expect(screen.getByTestId('player-green')).toHaveTextContent('You play this colour');
    expect(screen.getByRole('button', { name: 'End practice game' })).toBeInTheDocument();
  });

  it('confirms resignation with the right consequence for two players and for more', async () => {
    svc.resign = vi.fn(async () => session(TWO.views[4]!, { seq: 5, status: 'finished', result: { outcomes: { [ME]: 'loss', [ADA]: 'win' }, reason: 'resignation' } }));
    const r = await open(session(TWO.views[4]!, { seq: 4 }));
    await press(screen.getByRole('button', { name: 'Resign' }));
    expect(screen.getByText('The other player wins this game. This cannot be undone.')).toBeInTheDocument();
    await press(screen.getByTestId('confirm-resign'));
    expect(svc.resign).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('match-result')).toHaveTextContent('You lost');
    r.unmount();
    qc.clear();
    await open(session(INITIAL['3']!.view, { seq: 0, seats: { red: ME, green: ADA, yellow: GRACE }, players: [ME, ADA, GRACE] }));
    await press(screen.getByRole('button', { name: 'Resign' }));
    expect(screen.getByText(/You are out of this game; the other players carry on without you\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /draw/i })).toBeNull();
  });

  it('keeps a player who was taken out watching, without actions, and shows who is out', async () => {
    const mid = THREE.views[THREE.midView!]!;
    await open(session(mid, { seq: 20, seats: { red: ADA, green: ME, yellow: GRACE }, players: [ME, ADA, GRACE], out: { green: 'loss' } }));
    expect(screen.getByText('You are out of this game. You can keep watching while the others play on.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resign' })).toBeNull();
    expect(screen.getByTestId('player-green')).toHaveTextContent('Out');
    expect(document.querySelectorAll('[data-token^="green-"]')).toHaveLength(0);
  });
});

// ── Results ──────────────────────────────────────────────────────────────
describe('results', () => {
  const final = HOME.views.at(-1)!;
  const finished = (viewer: string) => {
    state.userId = viewer;
    return session(final, { seq: 100, status: 'finished', result: { outcomes: { [ME]: 'win', [ADA]: 'loss' }, reason: 'all-tokens-home' } });
  };

  it('shows the authoritative winner to each player without inventing places', async () => {
    const r = await open(finished(ME));
    expect(screen.getByTestId('match-result')).toHaveTextContent('You won');
    expect(screen.getByTestId('match-result')).toHaveTextContent('You brought all four tokens home first.');
    expect(screen.getByTestId('result-players')).toHaveTextContent('Winner');
    expect(screen.getByTestId('result-players')).not.toHaveTextContent(/2nd|second|place/i);
    expect(screen.queryByTestId('dice-panel')).toBeNull();
    expect(screen.getByTestId('player-red')).toHaveTextContent('4 of 4 home');
    expect(screen.queryByTestId('ludo-fireworks')).toBeNull(); // opened after the end: no replay
    r.unmount();
    qc.clear();
    expect(L.summariseLudoResult(finished(ADA), ADA)).toMatchObject({ headline: 'You lost', detail: 'Me (Red) brought all four tokens home first.', winner: 'red' });
  });

  it('sets off fireworks for the winner when the game ends while the board is open, once', async () => {
    state.userId = ME;
    await open(session(HOME.views.at(-2)!, { seq: 99 }));
    expect(screen.queryByTestId('ludo-fireworks')).toBeNull();
    svc.getSession = vi.fn(async () => finished(ME));
    await act(async () => void (await qc.refetchQueries()));
    const fw = await screen.findByTestId('ludo-fireworks');
    expect(fw).toHaveTextContent('You win!');
    expect(fw).toHaveTextContent('Red brought every token home');
    expect(fw).toHaveAttribute('aria-hidden', 'true');
    await waitFor(() => expect(screen.queryByTestId('ludo-fireworks')).toBeNull(), { timeout: 6000 });
  });

  it('names the winning colour in practice, explains last player standing, and a practice game ended early', () => {
    const p = practice(final, { status: 'finished', result: { outcomes: { [ME]: 'draw' }, reason: 'all-tokens-home' } });
    expect(L.summariseLudoResult(p, ME)).toMatchObject({ headline: 'Red wins', tone: 'neutral' });
    const ended = practice(FOUR.views[3]!, { status: 'finished', result: { outcomes: { [ME]: 'draw' }, reason: 'resigned' } });
    expect(L.summariseLudoResult(ended, ME)).toMatchObject({ headline: 'Practice game ended' });
    const last = THREE.views.at(-1)!;
    const standing = session(last, {
      status: 'finished',
      seats: { red: ME, green: ADA, yellow: GRACE },
      players: [ME, ADA, GRACE],
      out: { green: 'loss', yellow: 'loss' },
      result: { outcomes: { [ME]: 'win', [ADA]: 'loss', [GRACE]: 'loss' }, reason: 'last-player-standing' },
    });
    expect(L.summariseLudoResult(standing, ME)).toMatchObject({ headline: 'You won', winner: 'red' });
    expect(L.summariseLudoResult(standing, ME)!.detail).toMatch(/you were the last player standing/);
    state.userId = ADA;
    expect(L.summariseLudoResult(standing, ADA)).toMatchObject({ headline: 'You lost' });
  });
});

// ── Lobby, lifecycle and gates ───────────────────────────────────────────
describe('lobby and lifecycle', () => {
  it('lists the players who joined and offers no start until a second player is in', async () => {
    svc.getSession = vi.fn(async () => session(null, { status: 'waiting', players: [ME] }));
    renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    expect(await screen.findByTestId('lobby-count')).toHaveTextContent('1 player has joined. A Ludo table seats up to 4');
    expect(screen.queryByTestId('start-game')).toBeNull();
    expect(screen.getByText('You can start the game yourself once a second player has joined.')).toBeInTheDocument();
    expect(screen.queryByText(/host/i)).toBeNull();
  });

  it('starts only when pressed, with neutral wording, and turns into the board', async () => {
    svc.getSession = vi.fn(async () => session(null, { status: 'waiting', players: [ADA, ME] }));
    svc.start = vi.fn(async () => session(INITIAL['2']!.view, { seq: 0, seats: { red: ADA, yellow: ME } }));
    renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    const start = await screen.findByTestId('start-game');
    expect(svc.start).not.toHaveBeenCalled(); // opening the page never starts a game
    expect(within(screen.getByTestId('lobby-players')).getAllByRole('listitem')).toHaveLength(2);
    expect(start).toHaveTextContent('Start now with 2 players');
    expect(screen.getByText(/At a table a friend set up, only they can\. Grooveli checks this when you press Start\./)).toBeInTheDocument();
    await press(start);
    expect(svc.start).toHaveBeenCalledWith(SID);
    expect(await screen.findByTestId('ludo-board')).toBeInTheDocument();
    expect(screen.getByTestId('player-yellow')).toHaveTextContent('Yellow · you');
  });

  it('explains a refused start and refreshes the lobby', async () => {
    svc.getSession = vi.fn(async () => session(null, { status: 'waiting', players: [ADA, ME] }));
    svc.start = vi.fn(async () => {
      throw new ApiError({ category: 'forbidden', operation: 'POST', message: 'Only the host can start this game', status: 403 });
    });
    renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    await press(await screen.findByTestId('start-game'));
    expect(await screen.findByText(/Only the player who set up this table can start it\./)).toBeInTheDocument();
    await waitFor(() => expect(svc.getSession!.mock.calls.length).toBeGreaterThan(1));
  });

  it('turns into the board by itself when the server starts the table (fourth player joined)', async () => {
    svc.getSession = vi.fn(async () => session(null, { status: 'waiting', players: [ME, ADA, GRACE] }));
    renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    await screen.findByTestId('waiting-lobby');
    svc.getSession = vi.fn(async () => session(INITIAL['4']!.view, { seq: 0, seats: { red: GRACE, green: ME, yellow: ADA, blue: LIN }, players: [ME, ADA, GRACE, LIN] }));
    await act(async () => void (await qc.refetchQueries()));
    expect(await screen.findByTestId('ludo-board')).toBeInTheDocument();
    expect(screen.getByText('The game has started.')).toBeInTheDocument();
    expect(screen.getByText(/You play Green\./)).toBeInTheDocument();
  });

  it('leaves a waiting table, and gives mock mode and signed-out visitors no board and no requests', async () => {
    svc.getSession = vi.fn(async () => session(null, { status: 'waiting', players: [ME] }));
    svc.leave = vi.fn(async () => ({ sessionId: SID, status: 'cancelled' }));
    const r = renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    await press(await screen.findByTestId('leave-lobby'));
    expect(push).toHaveBeenCalledWith('/games/ludo');
    r.unmount();
    qc.clear();
    svc.getSession = vi.fn();
    state.dataMode = 'mock';
    const r2 = renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    expect(screen.getByText(/This demo build has no game server/)).toBeInTheDocument();
    r2.unmount();
    state.dataMode = 'api';
    state.authStatus = 'anonymous';
    renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    expect(screen.getByRole('link', { name: 'Sign in to play' })).toHaveAttribute('href', `/login?next=${encodeURIComponent('/games/ludo/play/sess-1')}`);
    expect(svc.getSession).not.toHaveBeenCalled();
  });

  it('reports a board shape it cannot draw instead of drawing it wrongly', async () => {
    const odd = { ...INITIAL['2']!.view, board: { ...INITIAL['2']!.view.board, loop: 40 } };
    svc.getSession = vi.fn(async () => session(odd, { seq: 0 }));
    renderWith(<MatchGame gameId="ludo" sessionId={SID} />);
    expect(await screen.findByText(/This Ludo board can't be drawn here: Grooveli sent a 40-square loop/)).toBeInTheDocument();
  });
});

// ── Entry page and routes ────────────────────────────────────────────────
describe('entry page and routes', () => {
  it('explains the verified rules and ways to play, with no player-count choice, computer opponent or invites', async () => {
    svc.listMySessions = vi.fn(async () => []);
    renderWith(<MultiplayerEntry gameId="ludo" />);
    expect(screen.getByRole('heading', { name: 'Ludo' })).toBeInTheDocument();
    expect(screen.getByText(/You need a 6 to bring a token out of the yard/)).toBeInTheDocument();
    expect(screen.getByText(/A third 6 in a row ends your turn/)).toBeInTheDocument();
    expect(screen.getByText(/starts by itself when the fourth player joins; with two or three players, anyone at the table can start it/)).toBeInTheDocument();
    await screen.findByTestId('find-opponent');
    expect(screen.getByTestId('find-opponent')).toHaveTextContent('Find players');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button', { name: /computer|invite|solo|players:/i })).toBeNull();
    expect(screen.getByText(/choose Invite friends in the/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Games Hub' })).toHaveAttribute('href', '/games');
  });

  it('matchmakes once, blocks a second lobby while one waits, restores open games and starts practice', async () => {
    svc.listMySessions = vi.fn(async () => []);
    let release!: (s: GameSession) => void;
    svc.matchmake = vi.fn(() => new Promise<GameSession>((r) => (release = r)));
    const r = renderWith(<MultiplayerEntry gameId="ludo" />);
    const find = await screen.findByTestId('find-opponent');
    await waitFor(() => expect(find).not.toBeDisabled());
    fireEvent.click(find);
    fireEvent.click(find);
    await waitFor(() => expect(svc.matchmake).toHaveBeenCalledTimes(1));
    expect(svc.matchmake).toHaveBeenCalledWith('ludo');
    await act(async () => release(session(null, { status: 'waiting', players: [ME] })));
    expect(push).toHaveBeenCalledWith('/games/ludo/play/sess-1');
    r.unmount();
    qc.clear();
    push.mockReset();

    svc.listMySessions = vi.fn(async () => [session(null, { status: 'waiting', players: [ME, ADA] }), { ...session(TWO.views[5]!, { seq: 5 }), sessionId: 'sess-2' }]);
    svc.createSession = vi.fn(async () => practice(INITIAL.practice!.view, { seq: 0 }));
    renderWith(<MultiplayerEntry gameId="ludo" />);
    expect(await screen.findByText('Waiting for players (2 joined)')).toBeInTheDocument();
    expect(screen.getByText('Your turn as Red')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/games/ludo/play/sess-2');
    expect(screen.getByTestId('find-opponent')).toBeDisabled();
    expect(screen.getByText(/already waiting at a Ludo table/)).toBeInTheDocument();
    await press(screen.getByTestId('start-practice'));
    expect(svc.createSession).toHaveBeenCalledWith('ludo', { mode: 'practice' });
  });

  it('follows the platform switch and demo mode', () => {
    state.catalogue = { data: [{ id: 'ludo', availability: 'maintenance', message: 'Back soon.' }], isError: false };
    const r = renderWith(<MultiplayerEntry gameId="ludo" />);
    expect(screen.getByText('Down for maintenance.')).toBeInTheDocument();
    expect(screen.queryByTestId('find-opponent')).toBeNull();
    r.unmount();
    state.dataMode = 'mock';
    renderWith(<MultiplayerEntry gameId="ludo" />);
    expect(screen.getByText(/starting a game is switched off and nothing is simulated/)).toBeInTheDocument();
  });

  it('serves the Ludo game and play pages; Pool and bad ids stay 404', async () => {
    const play = (await import('@/app/(public)/games/[gameSlug]/play/[sessionId]/page')).default;
    const page = (await import('@/app/(public)/games/[gameSlug]/page')).default;
    svc.getSession = vi.fn();
    expect(await play({ params: Promise.resolve({ gameSlug: 'ludo', sessionId: 'sess-1' }) })).toBeTruthy();
    expect(await page({ params: Promise.resolve({ gameSlug: 'ludo' }) })).toBeTruthy();
    await expect(play({ params: Promise.resolve({ gameSlug: 'pool', sessionId: 'sess-1' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(play({ params: Promise.resolve({ gameSlug: 'ludo', sessionId: '../x' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(svc.getSession).not.toHaveBeenCalled();
  });
});
