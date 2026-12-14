import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { ApiError, adaptGameSession, createSessionEpoch, gameQueryKeys, type GameSession, type GamesService } from '@grooveli/frontend-domain/api';

// ── API mode, a controllable signed-in account and a fake games service ──
const state = vi.hoisted(() => ({ dataMode: 'api' as 'api' | 'mock', userId: 'user-me', realtimeOrigin: null as string | null }));
vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return {
    config: new Proxy(actual.config, {
      get: (t, k) => (k === 'dataMode' ? state.dataMode : k === 'gamesRealtime' ? { origin: state.realtimeOrigin, error: null } : t[k as keyof typeof t]),
    }),
  };
});
const epoch = createSessionEpoch();
vi.mock('@/lib/auth/api-auth', () => ({
  // A fresh object every render on purpose: the hooks must not depend on its identity.
  useOptionalAuth: () => (state.dataMode === 'api' ? { epoch, session: state.userId ? { user: { id: state.userId } } : null } : null),
}));
const svc = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock('@/lib/api/runtime', () => ({
  getGamesService: () => {
    if (state.dataMode !== 'api') throw new Error('Playable games need the live Grooveli Games service (API mode).');
    return svc as unknown as GamesService;
  },
}));

const { useGameSession, useGameActions, useGameLobby, useGameRealtime, useGameInvitations } = await import('@/lib/games/hooks');

const ME = 'user-me';
const chess = (seq: number, over: Record<string, unknown> = {}, state: Record<string, unknown> = {}): GameSession =>
  adaptGameSession(
    {
      sessionId: 's-1',
      gameId: 'chess',
      status: 'active',
      players: [{ playerId: ME, displayName: 'Me' }, { playerId: 'user-them', displayName: 'Ada' }],
      state: { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', turn: 'w', check: false, san: [], legalMoves: [], seats: { w: ME, b: 'user-them' }, toMove: ['w'], yourSeats: ['w'], clocksMs: { w: 1, b: 1 }, incrementMs: 0, drawOfferBy: null, seq, ...state },
      ...over,
    },
    'test',
  );

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  state.dataMode = 'api';
  state.userId = ME;
  state.realtimeOrigin = null;
  for (const k of Object.keys(svc)) delete svc[k];
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  focusManager.setFocused(true);
});
afterEach(() => {
  qc.clear();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('useGameSession: HTTP synchronisation', () => {
  it('polls an active multiplayer game every 2.5 s, without overlap, and stops when it finishes', async () => {
    let seq = 0;
    svc.getSession = vi.fn(async () => chess(++seq));
    const { result } = renderHook(() => useGameSession('s-1'), { wrapper });
    await tick(0);
    expect(svc.getSession).toHaveBeenCalledTimes(1);
    await tick(2400);
    expect(svc.getSession).toHaveBeenCalledTimes(1); // not before 2.5 s
    await tick(200);
    expect(svc.getSession).toHaveBeenCalledTimes(2);
    await tick(2600);
    expect(result.current.data?.play?.seq).toBe(3);
    svc.getSession = vi.fn(async () => chess(4, { status: 'finished' }, { toMove: [], result: { outcomes: { [ME]: 'win' }, reason: 'checkmate' } }));
    await tick(2600);
    expect(result.current.data?.status).toBe('finished');
    await tick(20_000);
    expect(svc.getSession).toHaveBeenCalledTimes(1); // no polling after the game is over
  });

  it('never polls practice or the single-player puzzle', async () => {
    svc.getSession = vi.fn(async () => chess(0, {}, { seats: { w: ME, b: ME }, yourSeats: ['w', 'b'], clocksMs: null, incrementMs: undefined }));
    renderHook(() => useGameSession('s-1'), { wrapper });
    await tick(0);
    await tick(30_000);
    expect(svc.getSession).toHaveBeenCalledTimes(1);
  });

  it('an older poll never overwrites a newer position', async () => {
    const answers = [chess(5), chess(3)];
    svc.getSession = vi.fn(async () => answers.shift() ?? chess(3));
    const { result } = renderHook(() => useGameSession('s-1'), { wrapper });
    await tick(0);
    await tick(2500);
    expect(result.current.data?.play?.seq).toBe(5);
  });

  it('pauses while the tab is hidden and reconciles when it is visible again', async () => {
    svc.getSession = vi.fn(async () => chess(1));
    renderHook(() => useGameSession('s-1'), { wrapper });
    await tick(0);
    act(() => focusManager.setFocused(false));
    await tick(20_000);
    expect(svc.getSession).toHaveBeenCalledTimes(1);
    act(() => focusManager.setFocused(true));
    await tick(0);
    expect(svc.getSession).toHaveBeenCalledTimes(2);
  });

  it('backs off on 429 honouring Retry-After, and stops polling when signed out', async () => {
    svc.getSession = vi.fn(async () => chess(1));
    renderHook(() => useGameSession('s-1'), { wrapper });
    await tick(0);
    svc.getSession = vi.fn(async () => Promise.reject(new ApiError({ category: 'rate-limited', operation: 'GET /games/sessions/{sessionId}', message: 'x', status: 429, retryAfterMs: 20_000 })));
    await tick(2500);
    expect(svc.getSession).toHaveBeenCalledTimes(1);
    await tick(10_000);
    expect(svc.getSession).toHaveBeenCalledTimes(1); // waiting out Retry-After
    svc.getSession = vi.fn(async () => Promise.reject(new ApiError({ category: 'unauthenticated', operation: 'GET /games/sessions/{sessionId}', message: 'x', status: 401 })));
    await tick(10_000);
    expect(svc.getSession).toHaveBeenCalledTimes(1);
    await tick(60_000);
    expect(svc.getSession).toHaveBeenCalledTimes(1); // stopped
  });

  it('is isolated per account: a result that lands after an account change is discarded', async () => {
    let release!: (s: GameSession) => void;
    svc.getSession = vi.fn(() => new Promise<GameSession>((r) => (release = r)));
    renderHook(() => useGameSession('s-1'), { wrapper });
    await tick(0);
    epoch.advance(); // sign-out / account switch
    release(chess(9));
    await tick(0);
    expect(qc.getQueryData(gameQueryKeys.session(ME, 's-1'))).toBeUndefined();
    expect(gameQueryKeys.session('user-b', 's-1')).not.toEqual(gameQueryKeys.session(ME, 's-1'));
  });

  it('mock mode: no requests at all, and invalid ids are never requested', async () => {
    state.dataMode = 'mock';
    svc.getSession = vi.fn();
    renderHook(() => useGameSession('s-1'), { wrapper });
    const inv = renderHook(() => useGameInvitations(), { wrapper });
    await tick(5000);
    expect(svc.getSession).not.toHaveBeenCalled();
    expect(inv.result.current.fetchStatus).toBe('idle');
    state.dataMode = 'api';
    renderHook(() => useGameSession('../x'), { wrapper });
    await tick(5000);
    expect(svc.getSession).not.toHaveBeenCalled();
  });
});

describe('useGameActions and useGameLobby', () => {
  it('sends a move once, ignores a double submit, and applies the answer', async () => {
    svc.getSession = vi.fn(async () => chess(0));
    let release!: (s: GameSession) => void;
    svc.move = vi.fn(() => new Promise<GameSession>((r) => (release = r)));
    const { result } = renderHook(() => ({ s: useGameSession('s-1'), a: useGameActions('s-1') }), { wrapper });
    await tick(0);
    let first!: Promise<unknown>;
    let second!: unknown;
    await act(async () => {
      first = result.current.a.move('chess', { from: 'e2', to: 'e4' }, 0);
      second = await result.current.a.move('chess', { from: 'e2', to: 'e4' }, 0);
    });
    expect(second).toEqual({ status: 'busy' });
    release(chess(1));
    await act(async () => {
      expect(await first).toMatchObject({ status: 'applied' });
    });
    expect(svc.move).toHaveBeenCalledTimes(1);
    expect(svc.move).toHaveBeenCalledWith('s-1', 'chess', { from: 'e2', to: 'e4' }, 0);
    expect(result.current.s.data?.play?.seq).toBe(1);
  });

  it('a seq conflict or an unknown outcome refreshes the board and is never resent', async () => {
    let seq = 0;
    svc.getSession = vi.fn(async () => chess(seq));
    const { result } = renderHook(() => ({ s: useGameSession('s-1'), a: useGameActions('s-1') }), { wrapper });
    await tick(0);
    seq = 2; // the opponent moved meanwhile
    svc.move = vi.fn(async () => Promise.reject(new ApiError({ category: 'conflict', operation: 'POST /games/sessions/{sessionId}/moves', message: 'Out of date', status: 409, code: 'CONFLICT' })));
    let out: unknown;
    await act(async () => {
      out = await result.current.a.move('chess', { from: 'e2', to: 'e4' }, 0);
    });
    expect(out).toMatchObject({ status: 'conflict' });
    expect(result.current.s.data?.play?.seq).toBe(2);
    svc.move = vi.fn(async () => Promise.reject(new ApiError({ category: 'timeout', operation: 'POST /games/sessions/{sessionId}/moves', message: 'x' })));
    seq = 3;
    await act(async () => {
      out = await result.current.a.move('chess', { from: 'e2', to: 'e4' }, 2);
    });
    expect(out).toMatchObject({ status: 'uncertain' });
    expect(svc.move).toHaveBeenCalledTimes(1);
    expect(result.current.s.data?.play?.seq).toBe(3);
  });

  it('an uncertain create refreshes the session list instead of creating a second game', async () => {
    svc.listMySessions = vi.fn(async () => []);
    svc.listInvitations = vi.fn(async () => []);
    svc.createSession = vi.fn(async () => Promise.reject(new ApiError({ category: 'network', operation: 'POST /games/{gameId}/sessions', message: 'x' })));
    const { result } = renderHook(() => useGameLobby(), { wrapper });
    let out: unknown;
    await act(async () => {
      out = await result.current.create('chess', { mode: 'practice' });
    });
    expect(out).toMatchObject({ status: 'uncertain' });
    expect(svc.createSession).toHaveBeenCalledTimes(1);
  });
});

describe('useGameRealtime', () => {
  it('stays off (HTTP only) unless an origin is configured and the caller enables it', async () => {
    svc.createRealtimeTicket = vi.fn();
    const WS = vi.fn();
    vi.stubGlobal('WebSocket', WS);
    const { result } = renderHook(() => useGameRealtime(chess(0), true), { wrapper });
    await tick(0);
    expect(result.current).toMatchObject({ status: 'off', configured: false });
    expect(svc.createRealtimeTicket).not.toHaveBeenCalled();
    expect(WS).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('connects with a ticket when configured, and closes on unmount (exit) and account change', async () => {
    state.realtimeOrigin = 'wss://api.example.test';
    const sockets: { url: string; close: ReturnType<typeof vi.fn> }[] = [];
    vi.stubGlobal(
      'WebSocket',
      vi.fn((url: string) => {
        const s = { url, readyState: 0, close: vi.fn(), send: vi.fn(), onopen: null, onmessage: null, onclose: null, onerror: null };
        sockets.push(s);
        return s;
      }),
    );
    svc.createRealtimeTicket = vi.fn(async () => ({ ticket: 'k'.repeat(43), expiresAt: '2026-12-10T12:00:00.000Z' }));
    const { rerender, unmount } = renderHook(({ uid }) => {
      state.userId = uid;
      return useGameRealtime(chess(0), true);
    }, { wrapper, initialProps: { uid: ME } });
    await tick(0);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toBe(`wss://api.example.test/api/v1/realtime/games?sessionId=s-1&ticket=${'k'.repeat(43)}`);
    rerender({ uid: 'user-b' }); // account change
    await tick(0);
    expect(sockets[0]!.close).toHaveBeenCalledWith(1000, 'closed');
    unmount();
    expect(sockets.at(-1)!.close).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
