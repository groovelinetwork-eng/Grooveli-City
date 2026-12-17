/**
 * Chess and International Draughts (G04): board mapping against real engine
 * output, seat ownership and orientation, move input and payloads, promotion
 * and capture-route choices, HTTP synchronisation through the G02 hooks,
 * clocks, draw/resign, results, entry pages, routes and the dialog centring
 * rule. The games service is a fake; every position it returns is a view the
 * backend engines actually produced (tests/fixtures/chess-engine.json and
 * draughts-engine.json, generated read-only from backend/api/src/games/engines
 * at 6eafbcd). Seats, clocks, seq and results around those views are a
 * simulated lifecycle, built the way backend play.service.ts builds them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ApiError,
  adaptGameSession,
  createSessionEpoch,
  gameQueryKeys,
  parseChessFen,
  parseDraughtsFen,
  draughtsSquareToCell,
  type ChessBoardView,
  type DraughtsBoardView,
  type GameSession,
  type GamesService,
} from '@grooveli/frontend-domain/api';
import chessFixture from './fixtures/chess-engine.json';
import draughtsFixture from './fixtures/draughts-engine.json';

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
  usePathname: () => '/games/chess',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
}));

const { MatchGame } = await import('@/components/games/multiplayer/match-game');
const { MultiplayerEntry } = await import('@/components/games/multiplayer/multiplayer-entry');
const mp = await import('@/lib/games/multiplayer');

// ── Engine views ─────────────────────────────────────────────────────────
type Run<V> = { name: string; moves: unknown[]; views: V[]; result: { outcomes: Record<string, string>; reason: string } | null };
const CHESS = Object.fromEntries((chessFixture.runs as Run<ChessBoardView>[]).map((r) => [r.name, r]));
const DRAUGHTS = Object.fromEntries((draughtsFixture.runs as Run<DraughtsBoardView>[]).map((r) => [r.name, r]));
/** The position where the run's feature is decided (draughts runs keep two views before it and the move played after). */
const decision = (name: string) => DRAUGHTS[name]!.views[DRAUGHTS[name]!.views.length - 2]!;

const ME = 'user-me';
const OPP = 'user-opp';
const SID = 'sess-1';

interface WireOpts {
  gameId?: 'chess' | 'checkers';
  seq?: number;
  status?: 'waiting' | 'active' | 'finished' | 'cancelled';
  seats?: Record<string, string>;
  clocksMs?: Record<string, number> | null;
  drawOfferBy?: string | null;
  result?: { outcomes: Record<string, string>; reason: string };
  players?: { playerId: string; displayName: string }[];
  incrementMs?: number;
}
/** A session around an engine view, built like backend play.service view(). */
function wire(view: ChessBoardView | DraughtsBoardView | null, o: WireOpts = {}) {
  const gameId = o.gameId ?? 'chess';
  const status = o.status ?? 'active';
  const players = o.players ?? [
    { playerId: ME, displayName: 'Me' },
    { playerId: OPP, displayName: 'Ada' },
  ];
  if (!view || status === 'waiting' || status === 'cancelled') return { sessionId: SID, gameId, status, players: players.slice(0, 1) };
  const seats = o.seats ?? { w: OPP, b: ME };
  const clocksMs = o.clocksMs === undefined ? { w: 600_000, b: 600_000 } : o.clocksMs;
  return {
    sessionId: SID,
    gameId,
    status,
    players,
    state: {
      ...view,
      seats,
      toMove: status === 'active' ? [view.turn] : [],
      yourSeats: Object.keys(seats).filter((s) => seats[s] === ME),
      clocksMs,
      ...(clocksMs ? { incrementMs: o.incrementMs ?? 0 } : {}),
      drawOfferBy: o.drawOfferBy ?? null,
      seq: o.seq ?? 1,
      ...(o.result ? { result: o.result } : {}),
    },
  };
}
const session = (view: ChessBoardView | DraughtsBoardView | null, o: WireOpts = {}): GameSession => adaptGameSession(wire(view, o), 'test');
const practice = (view: ChessBoardView | DraughtsBoardView, o: WireOpts = {}) => session(view, { seats: { w: ME, b: ME }, clocksMs: null, players: [{ playerId: ME, displayName: 'Me' }], ...o });
const err = (category: ApiError['category'], message = 'x', extra: Partial<{ retryAfterMs: number; status: number }> = {}) =>
  new ApiError({ category, operation: 'POST /games/sessions/{sessionId}/moves', message, ...extra });

let qc: QueryClient;
const renderWith = (ui: ReactNode) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
const sq = (s: string | number) => {
  const el = document.querySelector<HTMLButtonElement>(`[data-square="${s}"]`);
  if (!el) throw new Error(`no square ${s}`);
  return el;
};
const click = (s: string | number) => act(async () => void fireEvent.click(sq(s)));
async function open(gameId: 'chess' | 'checkers', s: GameSession) {
  svc.getSession = vi.fn(async () => s);
  const r = renderWith(<MatchGame gameId={gameId} sessionId={SID} />);
  await screen.findByTestId(gameId === 'chess' ? 'chess-board' : 'draughts-board');
  return r;
}
const announcer = () => document.querySelector('.game-page > p[role="status"]')!;

beforeEach(() => {
  state.dataMode = 'api';
  state.userId = ME;
  state.authStatus = 'authenticated';
  state.catalogue = {
    data: [
      { id: 'chess', availability: 'available' },
      { id: 'checkers', availability: 'available' },
      { id: 'puzzle', availability: 'available' },
    ],
    isError: false,
  };
  for (const k of Object.keys(svc)) delete svc[k];
  push.mockReset();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => qc.clear());

// ── Parsing real engine output ───────────────────────────────────────────
describe('positions from the real engines', () => {
  it('parses every chess FEN the engine produced, with one king a side', () => {
    for (const run of Object.values(CHESS)) {
      for (const v of run.views) {
        const squares = parseChessFen(v.fen)!;
        expect(squares).toHaveLength(64);
        expect(squares.filter((s) => s.piece?.type === 'k')).toHaveLength(2);
        if (v.legalMoves?.length) {
          // Every server legal move starts on a piece of the side to move.
          for (const m of v.legalMoves) expect(squares.find((s) => s.square === m.from)?.piece?.colour).toBe(v.turn);
        }
      }
    }
  });

  it('shows castling, en passant and promotion exactly as the server reports them', () => {
    const at = (run: string, square: string) => parseChessFen(CHESS[run]!.views.at(-1)!.fen)!.find((s) => s.square === square)!.piece;
    expect(at('castling', 'g1')).toEqual({ colour: 'w', type: 'k' });
    expect(at('castling', 'f1')).toEqual({ colour: 'w', type: 'r' });
    expect(at('en-passant', 'd6')).toEqual({ colour: 'w', type: 'p' });
    expect(at('en-passant', 'd5')).toBeNull(); // the captured pawn is gone because the server's FEN says so
    expect(at('promotion', 'a8')).toEqual({ colour: 'w', type: 'q' });
    expect(CHESS.check!.views.at(-1)!.check).toBe(true);
  });

  it('parses every draughts FEN, both formats, with kings and 50 distinct dark squares', () => {
    for (const run of Object.values(DRAUGHTS)) {
      for (const v of run.views) {
        const p = parseDraughtsFen(v.fen)!;
        expect(p).not.toBeNull();
        expect(p.turn).toBe(v.turn);
        expect([...p.pieces.values()].filter((x) => x.colour === 'w').length).toBeLessThanOrEqual(20);
      }
    }
    const initial = parseDraughtsFen(DRAUGHTS.opening!.views[0]!.fen)!;
    expect(initial.pieces.size).toBe(40);
    expect(initial.pieces.get(31)).toEqual({ colour: 'w', king: false });
    expect(initial.pieces.get(20)).toEqual({ colour: 'b', king: false });
    expect(parseDraughtsFen(DRAUGHTS['king-promotion']!.views.at(-1)!.fen)!.pieces.get(1)).toEqual({ colour: 'w', king: true });
    const cells = new Set<string>();
    for (let s = 1; s <= 50; s++) {
      const { row, col } = draughtsSquareToCell(s);
      expect((row + col) % 2).toBe(1); // dark squares only
      cells.add(`${row}:${col}`);
    }
    expect(cells.size).toBe(50);
  });
});

// ── Seats, orientation, clocks and results (pure) ────────────────────────
describe('seats, orientation and results', () => {
  const v = CHESS.opening!.views[1]!;
  it('orients the board to the viewer’s own seat, White for both seats, and flips on request', () => {
    expect(mp.bottomSide(session(v) as never)).toBe('b');
    expect(mp.bottomSide(session(v, { seats: { w: ME, b: OPP } }) as never)).toBe('w');
    expect(mp.bottomSide(practice(v) as never)).toBe('w');
    expect(mp.bottomSide(practice(v) as never, true)).toBe('b');
  });

  it('uses the seat map, not the order of players', () => {
    const s = session(v, { players: [{ playerId: OPP, displayName: 'Ada' }, { playerId: ME, displayName: 'Me' }], seats: { w: ME, b: OPP } }) as never;
    expect(mp.seatPlayer(s, 'w')).toEqual({ playerId: ME, name: 'Me' });
    expect(mp.viewerSides(s)).toEqual(['w']);
  });

  it('counts down only the side to move, from when the response arrived, never below zero', () => {
    const s = session(v, { clocksMs: { w: 300_000, b: 120_000 } }) as never as Parameters<typeof mp.displayClockMs>[0];
    const t = s.receivedAt;
    expect(mp.displayClockMs(s, 'b', t + 5_000)).toBe(115_000); // black to move after 1.e4
    expect(mp.displayClockMs(s, 'w', t + 5_000)).toBe(300_000);
    expect(mp.displayClockMs(s, 'b', t + 999_999)).toBe(0);
    expect(mp.displayClockMs(practice(v) as never, 'w', t)).toBeNull();
    expect(mp.formatClock(600_000)).toBe('10:00');
    expect(mp.formatClock(59_001)).toBe('1:00');
    expect(mp.formatClock(0)).toBe('0:00');
  });

  it('summarises the server’s result for a player, and by colour for an account on both sides', () => {
    const mate = CHESS.checkmate!.views.at(-1)!;
    const result = { outcomes: { [ME]: 'win', [OPP]: 'loss' }, reason: 'checkmate' };
    expect(mp.summariseResult(session(mate, { status: 'finished', result }) as never, ME)).toMatchObject({ headline: 'You won', tone: 'win', winner: 'b' });
    expect(mp.summariseResult(session(mate, { status: 'finished', result: { outcomes: { [ME]: 'loss', [OPP]: 'win' }, reason: 'checkmate' }, seats: { w: ME, b: OPP } }) as never, ME)).toMatchObject({
      headline: 'You lost',
      tone: 'loss',
    });
    // Practice: one account holds both seats; the server's outcomes collapse, so the colour comes from the position.
    const p = mp.summariseResult(practice(mate, { status: 'finished', result: { outcomes: { [ME]: 'draw' }, reason: 'checkmate' } }) as never, ME)!;
    expect(p).toMatchObject({ headline: 'Black wins', winner: 'b' });
    expect(p.headline).not.toMatch(/you/i);
    expect(mp.summariseResult(practice(mate, { status: 'finished', result: { outcomes: {}, reason: 'resigned' } }) as never, ME)!.headline).toBe('Practice game ended');
    const stale = CHESS.stalemate!.views.at(-1)!;
    expect(mp.summariseResult(session(stale, { status: 'finished', result: { outcomes: { [ME]: 'draw', [OPP]: 'draw' }, reason: 'stalemate' } }) as never, ME)).toMatchObject({ headline: 'Draw', tone: 'draw' });
    expect(mp.summariseResult(session(v, { status: 'finished', result: { outcomes: { [ME]: 'win', [OPP]: 'abandoned' }, reason: 'abandoned' } }) as never, ME)!.detail).toBe('Your opponent left the game.');
    const drawn = mp.summariseResult(session(v, { status: 'finished', result: { outcomes: { [ME]: 'draw', [OPP]: 'draw' }, reason: 'timeout-vs-insufficient-material' } }) as never, ME)!;
    expect(drawn.headline).toBe('Draw');
  });

  it('treats capture routes that take the same pieces as one choice and sends takes only when routes share squares', () => {
    const amb = decision('ambiguous-paths');
    const choices = mp.draughtsChoices(amb, 3, 5);
    expect(choices).toHaveLength(2);
    expect(mp.draughtsPayload(amb, choices[1]!)).toEqual({ from: 3, to: 5, takes: [8, 22, 10] });
    const single = decision('mandatory-capture');
    expect(mp.draughtsPayload(single, single.legalMoves[0]!)).toEqual({ from: 19, to: 28 });
    const same = DRAUGHTS['identical-route-sets']!.views.at(-1)!;
    const dup = same.legalMoves.find((m, i) => same.legalMoves.findIndex((x) => x.from === m.from && x.to === m.to) !== i)!;
    expect(mp.draughtsChoices(same, dup.from, dup.to)).toHaveLength(1);
  });

  it('explains conflicts, unconfirmed writes and refusals without claiming a move was played', () => {
    expect(mp.actionFeedback({ status: 'conflict', error: err('conflict') })!.text).toMatch(/was not played/);
    expect(mp.actionFeedback({ status: 'uncertain', error: err('unavailable', 'x', { status: 502 }) })!.text).toMatch(/couldn't confirm/);
    expect(mp.actionFeedback({ status: 'rejected', error: err('validation', 'Illegal move e2-e5') })!.text).toBe('That move was not accepted: Illegal move e2-e5');
    expect(mp.actionFeedback({ status: 'rejected', error: err('invalid-state', "It isn't your turn") })!.text).toBe("It isn't your turn");
    expect(mp.actionFeedback({ status: 'applied', value: 1 })).toBeNull();
  });
});

// ── Chess screen ─────────────────────────────────────────────────────────
describe('chess screen', () => {
  it('draws the server position from the viewer’s side with player panels and history', async () => {
    await open('chess', session(CHESS.opening!.views[1]!, { seq: 1 }));
    const board = screen.getByTestId('chess-board');
    expect(board).toHaveAttribute('data-bottom', 'b');
    expect(board.querySelectorAll('button')).toHaveLength(64);
    expect(board.querySelectorAll('button')[0]).toHaveAttribute('data-square', 'h1'); // Black's view: h1 top-left
    expect(sq('e4')).toHaveAccessibleName('e4, White pawn, last move');
    expect(sq('e2')).toHaveAccessibleName('e2, empty, last move');
    expect(screen.getByTestId('turn-status')).toHaveTextContent('Your move (Black)');
    expect(within(screen.getByTestId('player-w')).getByText('Ada')).toBeInTheDocument();
    expect(within(screen.getByTestId('player-b')).getByText('Black · you')).toBeInTheDocument();
    expect(screen.getByTestId('move-history')).toHaveTextContent('e4');
    expect(screen.getByTestId('clock-w')).toHaveTextContent('10:00');
    expect(screen.getByTestId('captured-w')).toHaveAccessibleName('White has not taken any pieces yet');
    expect(screen.getByTestId('captured-b')).toHaveTextContent('No captures');
  });

  it('marks only the server’s legal destinations and sends one move with the seq on screen', async () => {
    const next = session(CHESS.opening!.views[2]!, { seq: 2 });
    svc.move = vi.fn(async () => next);
    await open('chess', session(CHESS.opening!.views[1]!, { seq: 1 }));
    await click('e7');
    expect(sq('e7')).toHaveAttribute('aria-pressed', 'true');
    expect(sq('e6')).toHaveAccessibleName('e6, empty, legal move');
    expect(sq('e5')).toHaveAccessibleName('e5, empty, legal move');
    expect(sq('e4').className).not.toContain('is-target');
    await click('e5');
    expect(svc.move).toHaveBeenCalledTimes(1);
    expect(svc.move).toHaveBeenCalledWith(SID, 'chess', { from: 'e7', to: 'e5' }, 1);
    await waitFor(() => expect(sq('e5')).toHaveAccessibleName('e5, Black pawn, last move'));
    expect(announcer()).toHaveTextContent('Black played e5.');
  });

  it('does nothing on the opponent’s turn and never sends a move for a seat the viewer does not hold', async () => {
    svc.move = vi.fn();
    await open('chess', session(CHESS.opening!.views[2]!, { seq: 2 })); // White (Ada) to move
    expect(screen.getByTestId('turn-status')).toHaveTextContent('Ada to move (White)');
    await click('g1');
    await click('f3');
    expect(sq('g1')).toHaveAttribute('aria-pressed', 'false');
    expect(svc.move).not.toHaveBeenCalled();
    expect(screen.queryByTestId('move-list')).toBeNull();
  });

  it('asks which piece to promote to, sends the choice, and can be cancelled', async () => {
    const before = CHESS.promotion!.views[8]!;
    const after = session(CHESS.promotion!.views[9]!, { seq: 9, seats: { w: ME, b: OPP } });
    svc.move = vi.fn(async () => after);
    await open('chess', session(before, { seq: 8, seats: { w: ME, b: OPP } }));
    await click('b7');
    await click('a8');
    const dialog = await screen.findByRole('dialog', { name: 'Promote your pawn' });
    expect(within(dialog).getAllByRole('button', { name: /Queen|Rook|Bishop|Knight/ })).toHaveLength(4);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Promote your pawn' })).toBeNull());
    expect(svc.move).not.toHaveBeenCalled();
    await click('b7');
    await click('a8');
    await act(async () => void fireEvent.click(screen.getByTestId('promote-n')));
    expect(svc.move).toHaveBeenCalledWith(SID, 'chess', { from: 'b7', to: 'a8', promotion: 'n' }, 8);
  });

  it('drops an open promotion choice when a newer position arrives', async () => {
    const before = session(CHESS.promotion!.views[8]!, { seq: 8, seats: { w: ME, b: OPP } });
    svc.move = vi.fn();
    await open('chess', before);
    await click('b7');
    await click('a8');
    await screen.findByRole('dialog', { name: 'Promote your pawn' });
    // Same position, newer seq (e.g. the opponent offered a draw meanwhile): the choice is void.
    act(() => void qc.setQueryData(gameQueryKeys.session(ME, SID), session(CHESS.promotion!.views[8]!, { seq: 9, seats: { w: ME, b: OPP } })));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Promote your pawn' })).toBeNull());
    expect((await screen.findAllByText(/position changed before you chose a piece/)).length).toBeGreaterThan(0);
    expect(svc.move).not.toHaveBeenCalled();
  });

  it('shows check in text and on the king', async () => {
    await open('chess', session(CHESS.check!.views.at(-1)!, { seq: 3 }));
    expect(screen.getByTestId('chess-check')).toHaveTextContent("Check: Black's king is attacked.");
    expect(sq('e8')).toHaveAccessibleName('e8, Black king, in check');
  });

  it('refreshes after a conflict, reports an unconfirmed move without resending, and pauses on a rate limit', async () => {
    const s1 = session(CHESS.opening!.views[1]!, { seq: 1 });
    svc.move = vi.fn(async () => {
      throw err('conflict', 'The game has moved on');
    });
    await open('chess', s1);
    const loads = svc.getSession!.mock.calls.length;
    await click('e7');
    await click('e5');
    expect((await screen.findAllByText(/game moved on before your move arrived/)).length).toBeGreaterThan(0);
    expect(svc.getSession!.mock.calls.length).toBeGreaterThan(loads);

    svc.move = vi.fn(async () => {
      throw err('unavailable', 'Bad gateway', { status: 502 });
    });
    await click('d7');
    await click('d5');
    expect(await screen.findByText(/couldn't confirm whether your move was saved/)).toBeInTheDocument();
    expect(svc.move).toHaveBeenCalledTimes(1);

    svc.move = vi.fn(async () => {
      throw err('rate-limited', 'Slow down', { retryAfterMs: 30_000 });
    });
    await click('c7');
    await click('c5');
    expect(await screen.findByText('Moves are paused for a moment because of the request limit.')).toBeInTheDocument();
    await click('b7');
    expect(sq('b7')).toHaveAttribute('aria-pressed', 'false'); // locked
  });

  it('shows the opponent’s move from a poll and never goes back to an older position', async () => {
    const s1 = session(CHESS.opening!.views[1]!, { seq: 1 });
    await open('chess', s1);
    // The opponent... here, our own later position arrives (seq 3: 1.e4 e5 2.Nf3).
    svc.getSession = vi.fn(async () => session(CHESS.opening!.views[3]!, { seq: 3 }));
    await act(async () => void (await qc.refetchQueries()));
    await waitFor(() => expect(sq('f3')).toHaveAccessibleName('f3, White knight, last move'));
    expect(announcer()).toHaveTextContent('White played Nf3. Your move.');
    // A slow response carrying the older seq is ignored.
    svc.getSession = vi.fn(async () => s1);
    await act(async () => void (await qc.refetchQueries()));
    expect(sq('f3')).toHaveAccessibleName('f3, White knight, last move');
  });

  it('offers, answers and withholds draws as the rules allow, and confirms resignation once', async () => {
    const v = CHESS.opening!.views[1]!;
    svc.draw = vi.fn(async () => session(v, { seq: 2, drawOfferBy: ME }));
    svc.resign = vi.fn(async () => session(v, { seq: 3, status: 'finished', result: { outcomes: { [ME]: 'loss', [OPP]: 'win' }, reason: 'resignation' } }));
    await open('chess', session(v, { seq: 1 }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Offer a draw' })));
    expect(svc.draw).toHaveBeenCalledWith(SID, 'offer');
    expect(await screen.findByText('You offered a draw. Waiting for your opponent to answer.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Offer a draw' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Resign' }));
    const dialog = await screen.findByRole('dialog', { name: 'Resign this game?' });
    await act(async () => void fireEvent.click(within(dialog).getByTestId('confirm-resign')));
    expect(svc.resign).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('match-result')).toHaveTextContent('You lost');
    expect(screen.getByTestId('match-result')).toHaveTextContent('Black resigned.');
  });

  it('lets the player accept a draw the opponent offered', async () => {
    const v = CHESS.opening!.views[1]!;
    svc.draw = vi.fn(async () => session(v, { seq: 3, status: 'finished', result: { outcomes: { [ME]: 'draw', [OPP]: 'draw' }, reason: 'agreement' } }));
    await open('chess', session(v, { seq: 2, drawOfferBy: OPP }));
    expect(screen.getByTestId('draw-offer')).toHaveTextContent('Your opponent offers a draw.');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Accept draw' })));
    expect(svc.draw).toHaveBeenCalledWith(SID, 'accept');
    expect(await screen.findByTestId('match-result')).toHaveTextContent('Both players agreed to a draw.');
  });

  it('practice: both sides playable, no clock, no draw offers, and ending it is not a loss', async () => {
    svc.move = vi.fn(async () => practice(CHESS.opening!.views[1]!, { seq: 1 }));
    await open('chess', practice(CHESS.opening!.views[0]!, { seq: 0 }));
    expect(screen.queryByTestId('clock-w')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Offer a draw' })).toBeNull();
    expect(screen.getByRole('button', { name: 'End practice game' })).toBeInTheDocument();
    expect(screen.getByTestId('turn-status')).toHaveTextContent('White to move');
    await click('e2');
    await click('e4');
    expect(svc.move).toHaveBeenCalledWith(SID, 'chess', { from: 'e2', to: 'e4' }, 0);
    await waitFor(() => expect(screen.getByTestId('turn-status')).toHaveTextContent('Black to move'));
  });

  it('shows the authoritative final result with the final board', async () => {
    const mate = CHESS.checkmate!.views.at(-1)!;
    await open('chess', session(mate, { seq: 4, status: 'finished', result: { outcomes: { [ME]: 'win', [OPP]: 'loss' }, reason: 'checkmate' } }));
    expect(screen.getByTestId('match-result')).toHaveTextContent('You won');
    expect(screen.getByTestId('match-result')).toHaveTextContent('Black won by checkmate.');
    expect(screen.getByTestId('turn-status')).toHaveTextContent('Game over');
    expect(screen.queryByRole('button', { name: 'Resign' })).toBeNull();
  });

  it('shows a running clock at zero as waiting for the server, never as a result', async () => {
    await open('chess', session(CHESS.opening!.views[1]!, { seq: 1, clocksMs: { w: 400_000, b: 0 } }));
    expect(screen.getByTestId('clock-b')).toHaveTextContent('0:00');
    expect(screen.getByTestId('clock-b')).toHaveTextContent('Waiting for Grooveli to confirm the time');
    expect(screen.queryByTestId('match-result')).toBeNull();
  });

  it('offers a list of legal moves as an alternative to the board', async () => {
    svc.move = vi.fn(async () => session(CHESS.opening!.views[2]!, { seq: 2 }));
    await open('chess', session(CHESS.opening!.views[1]!, { seq: 1 }));
    const list = screen.getByTestId('move-list') as HTMLSelectElement;
    expect(list.options).toHaveLength(21); // prompt + 20 legal replies to 1.e4
    fireEvent.change(list, { target: { value: 'g8f6' } });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Play move' })));
    expect(svc.move).toHaveBeenCalledWith(SID, 'chess', { from: 'g8', to: 'f6' }, 1);
  });

  it('keyboard: arrows move between squares, Enter selects, Escape clears', async () => {
    await open('chess', session(CHESS.opening!.views[1]!, { seq: 1 }));
    const board = screen.getByTestId('chess-board');
    const focusable = board.querySelectorAll('button[tabindex="0"]');
    expect(focusable).toHaveLength(1);
    const start = focusable[0] as HTMLButtonElement;
    start.focus();
    fireEvent.keyDown(start, { key: 'ArrowRight' });
    expect(document.activeElement).not.toBe(start);
    expect(document.activeElement).toHaveAttribute('tabindex', '0');
    await click('e7');
    fireEvent.keyDown(sq('e7'), { key: 'Escape' });
    expect(sq('e7')).toHaveAttribute('aria-pressed', 'false');
  });
});

// ── Draughts screen ──────────────────────────────────────────────────────
describe('international draughts screen', () => {
  it('numbers the 50 playable squares and orients them to the viewer', async () => {
    await open('checkers', session(DRAUGHTS.opening!.views[0]!, { gameId: 'checkers', seq: 0, seats: { w: ME, b: OPP } }));
    const board = screen.getByTestId('draughts-board');
    expect(board).toHaveAttribute('data-bottom', 'w');
    expect(board.querySelectorAll('button')).toHaveLength(50);
    expect(board.querySelectorAll('[aria-hidden="true"].db-sq')).toHaveLength(50);
    expect(board.querySelectorAll('button')[0]).toHaveAttribute('data-square', '1'); // White's view: square 1 top row
    expect(sq(31)).toHaveAccessibleName('Square 31, White man, can move');
    expect(sq(20)).toHaveAccessibleName('Square 20, Black man');
    expect(screen.getByText('International Draughts', { selector: 'h1' })).toBeInTheDocument();
    expect(screen.getByTestId('captured-w')).toHaveAccessibleName('White has not taken any pieces yet');
  });

  it('shows Black’s side at the bottom for the Black player', async () => {
    await open('checkers', session(DRAUGHTS.opening!.views[1]!, { gameId: 'checkers', seq: 1 }));
    const board = screen.getByTestId('draughts-board');
    expect(board).toHaveAttribute('data-bottom', 'b');
    expect(board.querySelectorAll('button')[0]).toHaveAttribute('data-square', '50');
  });

  it('marks compulsory captures and sends the capture without takes when the route is unique', async () => {
    const v = decision('mandatory-capture'); // Black to move: 19x28 is the only legal move
    svc.move = vi.fn(async () => session(DRAUGHTS['mandatory-capture']!.views.at(-1)!, { gameId: 'checkers', seq: 6 }));
    await open('checkers', session(v, { gameId: 'checkers', seq: 5 }));
    expect(screen.getByTestId('draughts-must-capture')).toHaveTextContent('Capture required.');
    expect(sq(19)).toHaveAccessibleName('Square 19, Black man, must capture');
    await click(18);
    expect(sq(18)).toHaveAttribute('aria-pressed', 'false');
    await click(19);
    expect(sq(28)).toHaveAccessibleName('Square 28, empty, destination');
    await click(28);
    expect(svc.move).toHaveBeenCalledWith(SID, 'checkers', { from: 19, to: 28 }, 5);
    await waitFor(() => expect(sq(23)).toHaveAccessibleName('Square 23, empty, piece captured here on the last move'));
  });

  it('lets the player choose between capture routes that share start and end, and sends the chosen takes', async () => {
    const v = decision('ambiguous-paths'); // White to move: 3x5 two ways
    svc.move = vi.fn(async () => session(DRAUGHTS['ambiguous-paths']!.views.at(-1)!, { gameId: 'checkers', seq: 64, seats: { w: ME, b: OPP } }));
    await open('checkers', session(v, { gameId: 'checkers', seq: 63, seats: { w: ME, b: OPP } }));
    expect(sq(3)).toHaveAccessibleName('Square 3, White king, must capture');
    await click(3);
    await click(5);
    const dialog = await screen.findByRole('dialog', { name: 'Choose a capture route' });
    const routes = within(dialog).getAllByRole('button', { name: /^3x5/ });
    expect(routes).toHaveLength(2);
    fireEvent.focus(screen.getByTestId('route-8-22-10'));
    expect(sq(22).className).toContain('is-preview');
    await act(async () => void fireEvent.click(screen.getByTestId('route-8-22-10')));
    expect(svc.move).toHaveBeenCalledWith(SID, 'checkers', { from: 3, to: 5, takes: [8, 22, 10] }, 63);
  });

  it('distinguishes kings by shape and name', async () => {
    await open('checkers', session(DRAUGHTS['king-move']!.views.at(-1)!, { gameId: 'checkers', seq: 32, seats: { w: ME, b: OPP } }));
    expect(sq(1)).toHaveAccessibleName(/^Square 1, White king/);
    expect(sq(1).querySelector('.dp-crown')).not.toBeNull();
    expect(sq(26).querySelector('.dp-crown')).toBeNull();
  });

  it('shows draughts notation in order and the engine result', async () => {
    const fin = DRAUGHTS.finished!;
    await open(
      'checkers',
      session(fin.views.at(-1)!, { gameId: 'checkers', seq: 75, status: 'finished', seats: { w: ME, b: OPP }, result: { outcomes: { [ME]: 'win', [OPP]: 'loss' }, reason: 'no-moves' } }),
    );
    expect(screen.getByTestId('match-result')).toHaveTextContent('You won');
    expect(screen.getByTestId('match-result')).toHaveTextContent('Black had no legal move left');
    const history = screen.getByTestId('move-history');
    expect(history.querySelectorAll('li')).toHaveLength(Math.ceil(fin.views.at(-1)!.notation.length / 2));
    expect(history.querySelector('li')).toHaveTextContent(fin.views.at(-1)!.notation[0]!);
  });
});

// ── Lifecycle: waiting, start, leave, cancel, gates ──────────────────────
describe('lifecycle and gates', () => {
  it('waits in the lobby, then turns into the board when the server starts the game', async () => {
    svc.getSession = vi.fn(async () => session(null, { status: 'waiting' }));
    renderWith(<MatchGame gameId="chess" sessionId={SID} />);
    expect(await screen.findByTestId('waiting-lobby')).toHaveTextContent('1 of 2 players have joined.');
    svc.getSession = vi.fn(async () => session(CHESS.opening!.views[0]!, { seq: 0 }));
    await act(async () => void (await qc.refetchQueries()));
    expect(await screen.findByTestId('chess-board')).toBeInTheDocument();
    expect(screen.getByText('Your opponent has joined.')).toBeInTheDocument();
    expect(screen.getByText(/You play Black\./)).toBeInTheDocument();
  });

  it('leaves a waiting game and returns to the game page', async () => {
    svc.getSession = vi.fn(async () => session(null, { gameId: 'checkers', status: 'waiting' }));
    svc.leave = vi.fn(async () => ({ sessionId: SID, status: 'cancelled' }));
    renderWith(<MatchGame gameId="checkers" sessionId={SID} />);
    await act(async () => void fireEvent.click(await screen.findByTestId('leave-lobby')));
    expect(svc.leave).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/games/international-draughts');
  });

  it('explains a cancelled game, a missing game and a game of another kind', async () => {
    svc.getSession = vi.fn(async () => session(null, { status: 'cancelled' }));
    const r = renderWith(<MatchGame gameId="chess" sessionId={SID} />);
    expect(await screen.findByText('This game was cancelled before it started.')).toBeInTheDocument();
    r.unmount();
    qc.clear();
    svc.getSession = vi.fn(async () => {
      throw new ApiError({ category: 'not-found', operation: 'GET', message: 'Not found' });
    });
    const r2 = renderWith(<MatchGame gameId="chess" sessionId={SID} />);
    expect(await screen.findByText("We couldn't find this game.")).toBeInTheDocument();
    r2.unmount();
    qc.clear();
    svc.getSession = vi.fn(async () => session(DRAUGHTS.opening!.views[0]!, { gameId: 'checkers', seq: 0 }));
    renderWith(<MatchGame gameId="chess" sessionId={SID} />);
    expect(await screen.findByText(/This link is for a game of International Draughts/)).toBeInTheDocument();
  });

  it('mock mode and signed-out visitors get no board and no requests', async () => {
    svc.getSession = vi.fn();
    state.dataMode = 'mock';
    const r = renderWith(<MatchGame gameId="chess" sessionId={SID} />);
    expect(screen.getByText(/This demo build has no game server/)).toBeInTheDocument();
    r.unmount();
    state.dataMode = 'api';
    state.authStatus = 'anonymous';
    renderWith(<MatchGame gameId="chess" sessionId={SID} />);
    expect(screen.getByRole('link', { name: 'Sign in to play' })).toHaveAttribute('href', `/login?next=${encodeURIComponent('/games/chess/play/sess-1')}`);
    expect(svc.getSession).not.toHaveBeenCalled();
  });

  it('a different account never sees the previous account’s cached game', async () => {
    await open('chess', session(CHESS.opening!.views[1]!, { seq: 1 }));
    expect(qc.getQueryData(gameQueryKeys.session(ME, SID))).toBeTruthy();
    expect(qc.getQueryData(gameQueryKeys.session('user-other', SID))).toBeUndefined();
  });
});

// ── Entry pages ──────────────────────────────────────────────────────────
describe('entry pages', () => {
  it('finds an opponent once, even on a double click, and opens the game', async () => {
    svc.listMySessions = vi.fn(async () => []);
    let release!: (s: GameSession) => void;
    svc.matchmake = vi.fn(() => new Promise<GameSession>((r) => (release = r)));
    renderWith(<MultiplayerEntry gameId="chess" />);
    const find = await screen.findByTestId('find-opponent');
    await waitFor(() => expect(find).not.toBeDisabled());
    fireEvent.click(find);
    fireEvent.click(find);
    await waitFor(() => expect(svc.matchmake).toHaveBeenCalledTimes(1));
    await act(async () => release(session(null, { status: 'waiting' })));
    expect(push).toHaveBeenCalledWith('/games/chess/play/sess-1');
  });

  it('does not offer a second matchmaking lobby while one is waiting, and starts practice', async () => {
    svc.listMySessions = vi.fn(async () => [session(null, { gameId: 'checkers', status: 'waiting' })]);
    svc.createSession = vi.fn(async () => practice(DRAUGHTS.opening!.views[0]!, { gameId: 'checkers', seq: 0 }));
    renderWith(<MultiplayerEntry gameId="checkers" />);
    expect(await screen.findByRole('link', { name: 'Open lobby' })).toHaveAttribute('href', '/games/international-draughts/play/sess-1');
    expect(screen.getByTestId('find-opponent')).toBeDisabled();
    expect(screen.getByText(/already waiting for an opponent/)).toBeInTheDocument();
    await act(async () => void fireEvent.click(screen.getByTestId('start-practice')));
    expect(svc.createSession).toHaveBeenCalledWith('checkers', { mode: 'practice' });
    expect(push).toHaveBeenCalledWith('/games/international-draughts/play/sess-1');
  });

  it('describes International Draughts as the 10×10 game and offers no computer opponent or invite flow', async () => {
    svc.listMySessions = vi.fn(async () => []);
    renderWith(<MultiplayerEntry gameId="checkers" />);
    expect(screen.getByText(/not American Checkers/)).toBeInTheDocument();
    await screen.findByTestId('find-opponent');
    expect(screen.queryByRole('button', { name: /computer|invite|solo/i })).toBeNull();
    expect(screen.getByText(/choose Invite friends in the/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Games Hub' })).toHaveAttribute('href', '/games');
  });

  it('follows the platform switch and demo mode', () => {
    state.catalogue = { data: [{ id: 'chess', availability: 'coming-soon' }], isError: false };
    const r = renderWith(<MultiplayerEntry gameId="chess" />);
    expect(screen.getByText('Coming soon.')).toBeInTheDocument();
    expect(screen.queryByTestId('find-opponent')).toBeNull();
    r.unmount();
    state.dataMode = 'mock';
    renderWith(<MultiplayerEntry gameId="chess" />);
    expect(screen.getByText(/starting a game is switched off and nothing is simulated/)).toBeInTheDocument();
  });
});

// ── Routes and the dialog rule ───────────────────────────────────────────
describe('routes and dialogs', () => {
  it('serves Chess and International Draughts play pages and still 404s Pool and bad ids (Ludo: G05)', async () => {
    const play = (await import('@/app/(public)/games/[gameSlug]/play/[sessionId]/page')).default;
    svc.getSession = vi.fn();
    expect(await play({ params: Promise.resolve({ gameSlug: 'chess', sessionId: 'sess-1' }) })).toBeTruthy();
    expect(await play({ params: Promise.resolve({ gameSlug: 'international-draughts', sessionId: 'sess-1' }) })).toBeTruthy();
    await expect(play({ params: Promise.resolve({ gameSlug: 'pool', sessionId: 'sess-1' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(play({ params: Promise.resolve({ gameSlug: 'checkers', sessionId: 'sess-1' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(play({ params: Promise.resolve({ gameSlug: 'chess', sessionId: 'a/b' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(svc.getSession).not.toHaveBeenCalled();
  });

  it('centres every modal dialog globally and no longer needs the games-only override', () => {
    const css = readFileSync(join(__dirname, '../src/app/globals.css'), 'utf8');
    expect(css).toMatch(/\*\s*\{\s*margin:\s*0;?\s*\}/); // the reset that caused it is still there
    expect(css).toMatch(/dialog:modal\s*\{\s*margin:\s*auto;?\s*\}/);
    expect(css).not.toContain('.game-page ~ dialog');
  });
});
