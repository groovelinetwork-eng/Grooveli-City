import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/query-core';
import {
  ApiError,
  GAME_RULES,
  GAMES_REALTIME_PATH,
  adaptGameSession,
  availableModes,
  chessPromotionChoices,
  chessTargets,
  clearSessionScopedQueries,
  connectGameRealtime,
  createApiClient,
  createGameActionRunner,
  createGamesService,
  createPollBackoff,
  draughtsMustCapture,
  draughtsRoutes,
  draughtsSquareToCell,
  gameActions,
  gamePollInterval,
  gameQueryKeys,
  isStaleSession,
  ludoTokenPlace,
  parseChessFen,
  parseDraughtsFen,
  parseGameInviteLink,
  parsePuzzleBoard,
  parseRealtimeOrigin,
  pickNewerSession,
  resolveGameAvailability,
  sessionNeedsPolling,
  validateTimeControl,
  type GameSession,
  type RealtimeSocket,
} from '../src/api';
import { createApiProxy } from '../src/api/proxy';
import { OPERATIONS } from '../src/api/generated/operations';
import { BARE_RESPONSE_OPERATIONS } from '../src/api/generated/bare-responses';

// ── synthetic fixtures (shapes from backend play.service view() + engine views) ──
const ME = 'user-me';
const THEM = 'user-them';
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const referee = (over: Record<string, unknown> = {}) => ({
  seats: { w: ME, b: THEM },
  toMove: ['w'],
  yourSeats: ['w'],
  clocksMs: { w: 600_000, b: 600_000 },
  incrementMs: 0,
  drawOfferBy: null,
  seq: 0,
  ...over,
});
const players = [
  { playerId: THEM, displayName: 'Ada' },
  { playerId: ME, displayName: 'Me' },
];
const chessDto = (over: Record<string, unknown> = {}, state: Record<string, unknown> = {}) => ({
  sessionId: 's-chess',
  gameId: 'chess',
  status: 'active',
  players,
  state: {
    fen: START_FEN,
    turn: 'w',
    check: false,
    san: [],
    legalMoves: [
      { from: 'e2', to: 'e4' },
      { from: 'e2', to: 'e3' },
      { from: 'g1', to: 'f3' },
    ],
    ...referee(),
    ...state,
  },
  ...over,
});
const draughtsDto = (state: Record<string, unknown> = {}) => ({
  sessionId: 's-dr',
  gameId: 'checkers',
  status: 'active',
  players,
  state: {
    fen: 'W:W31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50:B1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20',
    turn: 'w',
    notation: [],
    legalMoves: [
      { from: 31, to: 26, takes: [] },
      { from: 31, to: 27, takes: [] },
    ],
    ...referee(),
    ...state,
  },
});
const ludoDto = (state: Record<string, unknown> = {}) => ({
  sessionId: 's-ludo',
  gameId: 'ludo',
  status: 'active',
  players,
  state: {
    colours: ['red', 'yellow'],
    turn: 'red',
    dice: 6,
    tokens: { red: [-1, -1, -1, -1], yellow: [-1, -1, -1, 3] },
    squares: { red: [null, null, null, null], yellow: [null, null, null, 29] },
    movableTokens: [0, 1, 2, 3],
    sixesInARow: 1,
    outColours: [],
    last: { seat: 'red', roll: 6 },
    board: { loop: 52, homeColumn: 5, home: 56, startSquares: { red: 0, green: 13, yellow: 26, blue: 39 }, safeSquares: [0, 8, 13, 21, 26, 34, 39, 47] },
    ...referee({ seats: { red: ME, yellow: THEM }, toMove: ['red'], yourSeats: ['red'], clocksMs: { red: 300_000, yellow: 300_000 }, incrementMs: 5000 }),
    ...state,
  },
});
const puzzleDto = (state: Record<string, unknown> = {}) => ({
  sessionId: 's-pz',
  gameId: 'puzzle',
  status: 'active',
  players: [{ playerId: ME, displayName: 'Me' }],
  state: {
    level: 1,
    levelCount: 6,
    levelName: 'First Delivery',
    board: ['#######', '#     #', '# @$ .#', '#     #', '#######'],
    mover: { x: 2, y: 2 },
    steps: 0,
    pushes: 0,
    solved: [],
    ...referee({ seats: { p: ME }, toMove: ['p'], yourSeats: ['p'], clocksMs: null, incrementMs: undefined }),
    ...state,
  },
});

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function fakeFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return handler(String(input), init);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const fail = (status: number, code: string, headers: Record<string, string> = {}) => json({ success: false, message: code, error: { code } }, status, headers);
const health = (url: string) => url.endsWith('/health');
function service(handler: Handler) {
  const f = fakeFetch((url, init) => (health(url) ? json({ success: true, data: { status: 'ok' }, message: 'OK' }) : handler(url, init)));
  return { svc: createGamesService(createApiClient({ baseUrl: '/api/v1', fetch: f.fetch })), calls: f.calls, writes: () => f.calls.filter((c) => !health(c.url)) };
}
const bodyOf = (c: { init: RequestInit }) => JSON.parse(String(c.init.body)) as unknown;

afterEach(() => {
  vi.useRealTimers();
});

// ── G02-01 contract ──────────────────────────────────────────────────────
describe('games contract', () => {
  const GAME_OPS = [
    'GET /games',
    'POST /games/{gameId}/sessions',
    'POST /games/{gameId}/matchmaking',
    'POST /games/sessions/{sessionId}/invitations',
    'GET /games/invitations',
    'POST /games/invitations/{inviteId}/decline',
    'GET /games/sessions',
    'POST /games/sessions/{sessionId}/leave',
    'POST /games/sessions/{sessionId}/join',
    'GET /games/sessions/{sessionId}',
    'GET /games/sessions/{sessionId}/result',
    'GET /games/sessions/{sessionId}/moves',
    'POST /games/sessions/{sessionId}/moves',
    'POST /games/sessions/{sessionId}/start',
    'POST /games/sessions/{sessionId}/resign',
    'POST /games/sessions/{sessionId}/draw',
  ];
  it('documents every game operation as bare, and the realtime ticket as enveloped', () => {
    const keys = new Set(OPERATIONS.map((o) => `${o.method} ${o.path}`));
    for (const op of GAME_OPS) {
      expect(keys.has(op), op).toBe(true);
      expect(BARE_RESPONSE_OPERATIONS.has(op), op).toBe(true);
    }
    expect(BARE_RESPONSE_OPERATIONS.size).toBe(GAME_OPS.length);
    expect(OPERATIONS.find((o) => o.method === 'POST' && o.path === '/realtime/tickets')).toMatchObject({ response: 'envelope', auth: 'session' });
    expect(BARE_RESPONSE_OPERATIONS.has('POST /realtime/tickets')).toBe(false);
  });

  it('the same-origin proxy recognises the new game and ticket endpoints', async () => {
    const f = fakeFetch(() => json({}));
    const proxy = createApiProxy({ target: 'https://api.example.test', fetch: f.fetch });
    const o = { origin: 'http://localhost:3000' };
    const reqs = [
      new Request('http://localhost:3000/api/v1/games/sessions?status=waiting,active'),
      new Request('http://localhost:3000/api/v1/games/invitations'),
      new Request('http://localhost:3000/api/v1/games/invitations/inv-1/decline', { method: 'POST', headers: o }),
      new Request('http://localhost:3000/api/v1/games/sessions/s-1/leave', { method: 'POST', headers: o }),
      new Request('http://localhost:3000/api/v1/realtime/tickets', { method: 'POST', headers: o, body: '{"channel":"games"}' }),
    ];
    for (const r of reqs) expect((await proxy(r)).status, r.url).toBe(200);
    expect(f.calls).toHaveLength(reqs.length);
    // The live channel itself is not an HTTP operation: the proxy never tunnels it.
    expect((await proxy(new Request('http://localhost:3000/api/v1/realtime/games?sessionId=s-1'))).status).toBe(404);
  });

  it('reads a bare game session and an enveloped ticket, and unwraps enveloped game errors', async () => {
    const { svc } = service((url) => {
      if (url.includes('/realtime/tickets')) return json({ success: true, data: { ticket: 't'.repeat(43), expiresAt: '2026-12-10T12:00:00.000Z' }, message: 'OK' }, 201);
      if (url.endsWith('/games/sessions/missing')) return fail(404, 'NOT_FOUND');
      return json(chessDto());
    });
    expect((await svc.getSession('s-chess')).gameId).toBe('chess');
    expect(await svc.createRealtimeTicket()).toEqual({ ticket: 't'.repeat(43), expiresAt: '2026-12-10T12:00:00.000Z' });
    await expect(svc.getSession('missing')).rejects.toMatchObject({ category: 'not-found', code: 'NOT_FOUND' });
    // An enveloped success where a bare one is documented is a contract violation, never silently accepted.
    const { svc: wrapped } = service(() => json({ success: true, data: chessDto(), message: 'OK' }));
    await expect(wrapped.getSession('s-chess')).rejects.toMatchObject({ category: 'unexpected-response' });
  });
});

// ── G02-03 domain models ─────────────────────────────────────────────────
describe('game session models', () => {
  it('maps chess: referee fields, viewer seats, turn and legal moves', () => {
    const s = adaptGameSession(chessDto(), 'test');
    expect(s.gameId).toBe('chess');
    if (s.gameId !== 'chess') throw new Error('narrowing');
    expect(s.kind).toBe('multiplayer');
    expect(s.play).toMatchObject({ seq: 0, yourSeats: ['w'], myTurn: true, controlsEverySeat: false, clocksMs: { w: 600_000, b: 600_000 }, incrementMs: 0, result: null });
    expect(s.board!.turn).toBe('w');
    expect(chessTargets(s.board!, 'e2')).toEqual(['e4', 'e3']);
    expect(gameActions(s, ME)).toMatchObject({ move: true, resign: true, offerDraw: true, answerDraw: false, leave: false });
  });

  it('chess: promotion choices come from the server list; older backends without legalMoves still parse', () => {
    const promo = adaptGameSession(chessDto({}, { legalMoves: ['q', 'r', 'b', 'n'].map((p) => ({ from: 'a7', to: 'a8', promotion: p })) }), 'test');
    if (promo.gameId !== 'chess') throw new Error('narrowing');
    expect(chessPromotionChoices(promo.board!, 'a7', 'a8')).toEqual(['q', 'r', 'b', 'n']);
    expect(chessPromotionChoices(promo.board!, 'e2', 'e4')).toEqual([]);
    const { legalMoves: _drop, ...rest } = chessDto().state;
    const old = adaptGameSession({ ...chessDto(), state: rest }, 'test');
    if (old.gameId !== 'chess') throw new Error('narrowing');
    expect(old.board!.legalMoves).toBeUndefined();
    expect(chessTargets(old.board!, 'e2')).toEqual([]);
  });

  it('infers practice (one player holds every seat, no clocks) and disables draws there', () => {
    const s = adaptGameSession(chessDto({}, { seats: { w: ME, b: ME }, yourSeats: ['w', 'b'], clocksMs: null, incrementMs: undefined }), 'test');
    expect(s.kind).toBe('practice');
    expect(s.play!.controlsEverySeat).toBe(true);
    expect(gameActions(s, ME)).toMatchObject({ offerDraw: false, answerDraw: false });
    expect(sessionNeedsPolling(s)).toBe(false);
  });

  it('maps waiting lobbies: matchmaking (no state) and invite-friend (pending time control)', () => {
    const mm = adaptGameSession({ sessionId: 's-w', gameId: 'ludo', status: 'waiting', players: [players[1]] }, 'test');
    expect(mm).toMatchObject({ status: 'waiting', kind: 'multiplayer', play: null, board: null, pendingTimeControl: null });
    expect(gameActions(mm, ME)).toMatchObject({ leave: true, start: false, move: false });
    const inv = adaptGameSession({ sessionId: 's-i', gameId: 'chess', status: 'waiting', players, state: { timeControl: { initialSeconds: 300, incrementSeconds: 2 } } }, 'test');
    expect(inv.pendingTimeControl).toEqual({ initialSeconds: 300, incrementSeconds: 2 });
    const ludo2 = adaptGameSession({ sessionId: 's-l', gameId: 'ludo', status: 'waiting', players }, 'test');
    expect(gameActions(ludo2, ME).start).toBe(true);
  });

  it('maps finished and cancelled sessions with results by player', () => {
    const fin = adaptGameSession(chessDto({ status: 'finished' }, { toMove: [], legalMoves: [], result: { outcomes: { [ME]: 'win', [THEM]: 'loss' }, reason: 'checkmate' } }), 'test');
    expect(fin.play).toMatchObject({ myTurn: false, result: { outcomes: { [ME]: 'win' }, reason: 'checkmate' } });
    expect(gameActions(fin, ME)).toMatchObject({ move: false, resign: false, leave: false });
    expect(sessionNeedsPolling(fin)).toBe(false);
    const cancelled = adaptGameSession({ sessionId: 's-c', gameId: 'chess', status: 'cancelled', players: [players[1]], state: { timeControl: { initialSeconds: 600, incrementSeconds: 0 } } }, 'test');
    expect(cancelled).toMatchObject({ status: 'cancelled', play: null });
    expect(sessionNeedsPolling(cancelled)).toBe(false);
  });

  it('maps draughts (squares 1–50, compulsory captures, capture routes) from both FEN styles', () => {
    const s = adaptGameSession(draughtsDto(), 'test');
    if (s.gameId !== 'checkers') throw new Error('narrowing');
    const parsed = parseDraughtsFen(s.board!.fen)!;
    expect(parsed.turn).toBe('w');
    expect(parsed.pieces.size).toBe(40);
    expect(parsed.pieces.get(31)).toEqual({ colour: 'w', king: false });
    expect(parseDraughtsFen('W:W31-50:B1-20')!.pieces.size).toBe(40);
    expect(parseDraughtsFen('B:WK46,31:B5,K10')!.pieces.get(10)).toEqual({ colour: 'b', king: true });
    expect(parseDraughtsFen('W:W31,31:B1')).toBeNull();
    expect(parseDraughtsFen('X:W1:B2')).toBeNull();
    expect(draughtsSquareToCell(1)).toEqual({ row: 0, col: 1 });
    expect(draughtsSquareToCell(6)).toEqual({ row: 1, col: 0 });
    expect(draughtsSquareToCell(50)).toEqual({ row: 9, col: 8 });
    const twoRoutes = adaptGameSession(draughtsDto({ legalMoves: [{ from: 28, to: 39, takes: [33, 34] }, { from: 28, to: 39, takes: [32, 43] }] }), 'test');
    if (twoRoutes.gameId !== 'checkers') throw new Error('narrowing');
    expect(draughtsMustCapture(twoRoutes.board!)).toBe(true);
    expect(draughtsRoutes(twoRoutes.board!, 28, 39)).toHaveLength(2);
  });

  it('maps Ludo (colours, dice, tokens, square mapping, movable tokens, eliminations) and the puzzle', () => {
    const l = adaptGameSession(ludoDto({ out: { blue: 'abandoned' } }), 'test');
    if (l.gameId !== 'ludo') throw new Error('narrowing');
    expect(l.board).toMatchObject({ colours: ['red', 'yellow'], dice: 6, movableTokens: [0, 1, 2, 3], sixesInARow: 1 });
    expect(l.play!.out).toEqual({ blue: 'abandoned' });
    expect(l.play!.incrementMs).toBe(5000);
    expect([-1, 0, 50, 51, 55, 56].map(ludoTokenPlace)).toEqual([{ kind: 'yard' }, { kind: 'loop', step: 0 }, { kind: 'loop', step: 50 }, { kind: 'home-column', step: 1 }, { kind: 'home-column', step: 5 }, { kind: 'home' }]);
    expect(gameActions(l, ME).offerDraw).toBe(false); // Ludo has no draws

    const p = adaptGameSession(puzzleDto(), 'test');
    if (p.gameId !== 'puzzle') throw new Error('narrowing');
    expect(p.kind).toBe('single-player');
    expect(p.play!.clocksMs).toBeNull();
    expect(sessionNeedsPolling(p)).toBe(false);
    const grid = parsePuzzleBoard(p.board!.board)!;
    expect(grid[2]![2]).toMatchObject({ mover: true });
    expect(grid[2]![3]).toMatchObject({ crate: true, goal: false });
    expect(grid[2]![5]).toMatchObject({ goal: true });
    expect(parsePuzzleBoard(['#x#'])).toBeNull();
  });

  it('rejects malformed payloads as contract violations (never renders a guessed board)', () => {
    for (const bad of [
      chessDto({}, { fen: '' }),
      chessDto({}, { seq: -1 }),
      chessDto({}, { legalMoves: [{ from: 'z9', to: 'e4' }] }),
      draughtsDto({ legalMoves: [{ from: 0, to: 51, takes: [] }] }),
      ludoDto({ dice: 7 }),
      { ...chessDto(), gameId: 'poker' },
      { ...chessDto(), state: undefined },
      { ...chessDto(), sessionId: '../etc' },
    ])
      expect(() => adaptGameSession(bad, 'test')).toThrow(ApiError);
    expect(parseChessFen(START_FEN)!.filter((c) => c.piece)).toHaveLength(32);
    expect(parseChessFen(START_FEN)![0]).toEqual({ square: 'a8', piece: { colour: 'b', type: 'r' } });
    expect(parseChessFen('8/8/8')).toBeNull();
  });

  it('modes: no computer opponents; puzzle is single-player; time-control bounds', () => {
    expect(availableModes('chess')).toEqual(['practice', 'matchmaking', 'invite-friend']);
    expect(availableModes('puzzle')).toEqual(['solo-challenge', 'practice']);
    for (const g of ['chess', 'checkers', 'ludo'] as const) expect(GAME_RULES[g].modes).not.toContain('solo-challenge');
    expect(validateTimeControl({ initialSeconds: 60, incrementSeconds: 0 })).toBeNull();
    expect(validateTimeControl({ initialSeconds: 59, incrementSeconds: 61 })).toEqual({ initialSeconds: expect.any(String), incrementSeconds: expect.any(String) });
    expect(validateTimeControl({ initialSeconds: 120.5, incrementSeconds: 0 })).toMatchObject({ initialSeconds: expect.any(String) });
  });
});

// ── G02-04 services ──────────────────────────────────────────────────────
describe('games service', () => {
  it('discovers sessions and invitations, and declines an invitation', async () => {
    const { svc, writes } = service((url) => {
      if (url.includes('/games/sessions?')) return json({ sessions: [chessDto(), puzzleDto()] });
      if (url.endsWith('/games/invitations')) return json({ invitations: [{ inviteId: 'inv-1', sessionId: 's-1', gameId: 'chess', from: { playerId: THEM, displayName: 'Ada' }, players: 1, maxPlayers: 2, createdAt: '2026-12-10T10:00:00.000Z' }] });
      if (url.endsWith('/decline')) return json({ inviteId: 'inv-1', declined: true });
      return fail(500, 'INTERNAL');
    });
    expect((await svc.listMySessions()).map((s) => s.gameId)).toEqual(['chess', 'puzzle']);
    expect(writes()[0]!.url).toBe('/api/v1/games/sessions?status=waiting%2Cactive');
    await svc.listMySessions(['finished', 'cancelled', 'finished']);
    expect(writes()[1]!.url).toBe('/api/v1/games/sessions?status=finished%2Ccancelled');
    expect((await svc.listInvitations())[0]).toMatchObject({ inviteId: 'inv-1', from: { displayName: 'Ada' } });
    await svc.declineInvitation('inv-1');
    expect(writes()[3]).toMatchObject({ url: '/api/v1/games/invitations/inv-1/decline', init: { method: 'POST' } });
  });

  it('creates only supported modes, sends a time control only for invite-friend', async () => {
    const { svc, writes } = service(() => json(chessDto({ status: 'waiting', state: undefined }), 201));
    await svc.createSession('chess', { mode: 'invite-friend', timeControl: { initialSeconds: 300, incrementSeconds: 2 } });
    await svc.createSession('chess', { mode: 'practice' });
    expect(writes().map(bodyOf)).toEqual([{ mode: 'invite-friend', timeControl: { initialSeconds: 300, incrementSeconds: 2 } }, { mode: 'practice' }]);
    await expect(svc.createSession('chess', { mode: 'solo-challenge' })).rejects.toMatchObject({ category: 'invalid-request' });
    await expect(svc.createSession('chess', { mode: 'invite-friend', timeControl: { initialSeconds: 10, incrementSeconds: 0 } })).rejects.toMatchObject({ category: 'invalid-request' });
    expect(writes()).toHaveLength(2);
  });

  it('moves carry expectedSeq; invalid moves and ids are never sent', async () => {
    const { svc, writes } = service(() => json(chessDto({}, { seq: 1 })));
    const s = await svc.move('s-chess', 'chess', { from: 'e2', to: 'e4' }, 0);
    expect(s.play!.seq).toBe(1);
    expect(bodyOf(writes()[0]!)).toEqual({ move: { from: 'e2', to: 'e4' }, expectedSeq: 0 });
    await expect(svc.move('s-chess', 'chess', { from: 'e2', to: 'e9' } as never, 1)).rejects.toMatchObject({ category: 'invalid-request' });
    await expect(svc.move('s-chess', 'chess', { from: 'e2', to: 'e4' }, -1)).rejects.toMatchObject({ category: 'invalid-request' });
    await expect(svc.move('s/../x', 'chess', { from: 'e2', to: 'e4' }, 1)).rejects.toMatchObject({ category: 'invalid-request' });
    await expect(svc.join('a b')).rejects.toMatchObject({ category: 'invalid-request' });
    expect(writes()).toHaveLength(1);
  });

  it('sends the documented bodies for every game action and refuses answers for another session', async () => {
    const { svc, writes } = service((url) => {
      if (url.endsWith('/leave')) return json({ sessionId: 's-chess', status: 'cancelled' });
      if (url.endsWith('/invitations')) return json({ inviteId: 'inv-9' }, 201);
      if (url.endsWith('/s-other/join')) return json(chessDto());
      return json(chessDto());
    });
    // A move shaped for another game is refused locally, never sent.
    await expect(svc.move('s-chess', 'chess', { action: 'roll' } as never, 0)).rejects.toMatchObject({ category: 'invalid-request' });
    await svc.draw('s-chess', 'offer');
    await svc.resign('s-chess');
    await svc.join('s-chess');
    await svc.start('s-chess');
    expect(await svc.leave('s-chess')).toEqual({ sessionId: 's-chess', status: 'cancelled' });
    expect(await svc.invite('s-chess', 'user-friend')).toEqual({ inviteId: 'inv-9' });
    expect(writes().map((c) => `${c.init.method} ${c.url.replace('/api/v1', '')} ${c.init.body ?? ''}`)).toEqual([
      'POST /games/sessions/s-chess/draw {"action":"offer"}',
      'POST /games/sessions/s-chess/resign ',
      'POST /games/sessions/s-chess/join ',
      'POST /games/sessions/s-chess/start ',
      'POST /games/sessions/s-chess/leave ',
      'POST /games/sessions/s-chess/invitations {"connectionId":"user-friend"}',
    ]);
    await expect(svc.join('s-other')).rejects.toMatchObject({ category: 'unexpected-response' });
  });

  it('never retries a write: one request per action, even on timeouts and 5xx', async () => {
    let n = 0;
    const { svc, writes } = service(() => {
      n += 1;
      return fail(502, 'SERVICE_UNAVAILABLE');
    });
    await expect(svc.move('s-chess', 'chess', { from: 'e2', to: 'e4' }, 0)).rejects.toMatchObject({ category: 'unavailable' });
    expect(n).toBe(1);
    expect(writes()).toHaveLength(1);
  });

  it('query keys are user-scoped and cleared with the session (logout, account switch)', async () => {
    expect(gameQueryKeys.session(ME, 's-1')).toEqual(['grooveli', 'api', 'user', ME, 'game-session', { sessionId: 's-1' }]);
    expect(gameQueryKeys.session('user-b', 's-1')).not.toEqual(gameQueryKeys.session(ME, 's-1'));
    const qc = new QueryClient();
    qc.setQueryData(gameQueryKeys.session(ME, 's-1'), adaptGameSession(chessDto(), 't'));
    qc.setQueryData(gameQueryKeys.invitations(ME), []);
    await clearSessionScopedQueries(qc);
    expect(qc.getQueryData(gameQueryKeys.session(ME, 's-1'))).toBeUndefined();
    expect(qc.getQueryData(gameQueryKeys.invitations(ME))).toBeUndefined();
  });
});

// ── G02-05/06 synchronisation ────────────────────────────────────────────
describe('game synchronisation', () => {
  const at = (seq: number, status = 'active') => adaptGameSession(chessDto({ status }, { seq, ...(status === 'finished' ? { toMove: [], result: { outcomes: { [ME]: 'win' }, reason: 'resignation' } } : {}) }), 't');

  it('never lets an older poll overwrite newer state (seq and status are monotonic)', () => {
    const s3 = at(3);
    expect(pickNewerSession(s3, at(2))).toBe(s3);
    expect(isStaleSession(s3, at(2))).toBe(true);
    const s4 = at(4);
    expect(pickNewerSession(s3, s4)).toBe(s4);
    const same = at(3);
    expect(pickNewerSession(s3, same)).toBe(same); // fresher clocks at the same position
    const done = at(5, 'finished');
    expect(pickNewerSession(done, at(9))).toBe(done);
    const lobby = adaptGameSession({ sessionId: 's-chess', gameId: 'chess', status: 'waiting', players }, 't');
    expect(pickNewerSession(s3, lobby)).toBe(s3);
    expect(pickNewerSession(undefined, s3)).toBe(s3);
  });

  it('polls only waiting/active multiplayer sessions, every 2.5 s, and backs off on failures and 429', () => {
    const b = createPollBackoff();
    const active = at(1);
    expect(gamePollInterval(active, b)).toBe(2500);
    expect(gamePollInterval(active, b, true)).toBe(15_000);
    expect(gamePollInterval(adaptGameSession(puzzleDto(), 't'), b)).toBe(false);
    expect(gamePollInterval(at(1, 'finished'), b)).toBe(false);
    b.failure(new ApiError({ category: 'network', operation: 'GET /games/sessions/{sessionId}', message: 'x' }));
    expect(gamePollInterval(active, b)).toBe(5000);
    b.failure(new ApiError({ category: 'rate-limited', operation: 'GET /games/sessions/{sessionId}', message: 'x', retryAfterMs: 20_000 }));
    expect(gamePollInterval(active, b)).toBe(20_000);
    for (let i = 0; i < 10; i++) b.failure(new ApiError({ category: 'unavailable', operation: 'GET x', message: 'x' }));
    expect(gamePollInterval(active, b)).toBe(30_000);
    b.success();
    expect(gamePollInterval(active, b)).toBe(2500);
    expect(b.failure(new ApiError({ category: 'aborted', operation: 'GET x', message: 'x' }))).toBe(true);
    expect(b.failures).toBe(0);
    expect(b.failure(new ApiError({ category: 'unauthenticated', operation: 'GET x', message: 'x', status: 401 }))).toBe(false);
    expect(gamePollInterval(active, b)).toBe(false);
  });

  it('action runner: duplicate actions are refused synchronously; nothing is retried', async () => {
    const reconcile = vi.fn(async () => undefined);
    const runner = createGameActionRunner({ reconcile });
    let release!: (v: string) => void;
    const send = vi.fn(() => new Promise<string>((r) => (release = r)));
    const first = runner.run(send);
    expect(runner.busy).toBe(true);
    expect(await runner.run(send)).toEqual({ status: 'busy' });
    release('ok');
    expect(await first).toEqual({ status: 'applied', value: 'ok' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(runner.busy).toBe(false);
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('action runner: seq conflict and uncertain outcomes refresh state and are never resent', async () => {
    const reconcile = vi.fn(async () => undefined);
    const beforeSend = vi.fn();
    const runner = createGameActionRunner({ reconcile, beforeSend });
    const err = (category: ConstructorParameters<typeof ApiError>[0]['category'], status: number) => new ApiError({ category, operation: 'POST /games/sessions/{sessionId}/moves', message: 'x', status });
    const conflictSend = vi.fn(async () => Promise.reject(err('conflict', 409)));
    expect(await runner.run(conflictSend)).toMatchObject({ status: 'conflict' });
    const timeoutSend = vi.fn(async () => Promise.reject(err('timeout', 0)));
    expect(await runner.run(timeoutSend)).toMatchObject({ status: 'uncertain' });
    const gatewaySend = vi.fn(async () => Promise.reject(err('unavailable', 504)));
    expect(await runner.run(gatewaySend)).toMatchObject({ status: 'uncertain' });
    const illegal = vi.fn(async () => Promise.reject(err('validation', 400)));
    expect(await runner.run(illegal)).toMatchObject({ status: 'rejected' });
    const limited = vi.fn(async () => Promise.reject(new ApiError({ category: 'rate-limited', operation: 'POST x', message: 'x', status: 429, retryAfterMs: 5000 })));
    expect(await runner.run(limited)).toMatchObject({ status: 'rejected', error: { retryAfterMs: 5000 } });
    expect(await runner.run(async () => Promise.reject(new ApiError({ category: 'aborted', operation: 'session-changed', message: 'x' })))).toEqual({ status: 'aborted' });
    for (const f of [conflictSend, timeoutSend, gatewaySend, illegal, limited]) expect(f).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(4); // conflict, timeout, 504, illegal move
    expect(beforeSend).toHaveBeenCalledTimes(6);
  });
});

// ── G02-07 realtime ──────────────────────────────────────────────────────
class FakeSocket implements RealtimeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closedWith: number | null = null;
  onopen: RealtimeSocket['onopen'] = null;
  onmessage: RealtimeSocket['onmessage'] = null;
  onclose: RealtimeSocket['onclose'] = null;
  onerror: RealtimeSocket['onerror'] = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close(code?: number) {
    this.closedWith = code ?? null;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(msg: unknown) {
    this.onmessage?.({ data: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

describe('games realtime', () => {
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const setup = (over: Partial<Parameters<typeof connectGameRealtime>[0]> = {}) => {
    FakeSocket.all = [];
    let n = 0;
    const getTicket = vi.fn(async () => ({ ticket: `ticket-${++n}-${'x'.repeat(20)}`, expiresAt: '2026-12-10T12:00:00.000Z' }));
    const sessions: GameSession[] = [];
    const statuses: string[] = [];
    const conn = connectGameRealtime({
      sessionId: 's-chess',
      origin: 'wss://api.example.test',
      getTicket,
      createSocket: (url) => new FakeSocket(url),
      onSession: (s) => sessions.push(s),
      onStatus: (s) => statuses.push(s),
      backoffMs: () => 1000,
      ...over,
    });
    return { conn, getTicket, sessions, statuses };
  };

  it('validates the configured origin (wss only; ws only for local development; origin only)', () => {
    expect(parseRealtimeOrigin(undefined, { production: true })).toBeNull();
    expect(parseRealtimeOrigin('wss://grooveli-api.example.test', { production: true })).toEqual({ ok: true, origin: 'wss://grooveli-api.example.test' });
    expect(parseRealtimeOrigin('ws://localhost:4000', { production: false })).toEqual({ ok: true, origin: 'ws://localhost:4000' });
    for (const [raw, production] of [['ws://localhost:4000', true], ['ws://api.example.test', false], ['https://api.example.test', false], ['wss://u:p@api.example.test', false], ['wss://api.example.test/api/v1', false], ['wss://api.example.test?x=1', false], ['nonsense', false]] as const)
      expect(parseRealtimeOrigin(raw, { production }), raw).toMatchObject({ ok: false });
  });

  it('connects directly with a fresh ticket, delivers validated sessions, and only ever sends sync', async () => {
    const { conn, getTicket, sessions, statuses } = setup();
    await flush();
    expect(getTicket).toHaveBeenCalledTimes(1);
    const ws = FakeSocket.all[0]!;
    expect(ws.url).toBe(`wss://api.example.test${GAMES_REALTIME_PATH}?sessionId=s-chess&ticket=ticket-1-${'x'.repeat(20)}`);
    ws.open();
    ws.receive({ type: 'state', session: chessDto() });
    ws.receive({ type: 'update', action: { seq: 1 }, session: chessDto({}, { seq: 1 }) });
    ws.receive({ type: 'state', session: { ...chessDto(), sessionId: 's-other' } }); // other session: ignored
    ws.receive({ type: 'update', session: { nonsense: true } }); // invalid: ignored
    ws.receive('not json');
    expect(sessions.map((s) => s.play!.seq)).toEqual([0, 1]);
    expect(conn.status).toBe('open');
    expect(conn.requestSync()).toBe(true);
    expect(ws.sent).toEqual(['{"type":"sync"}']);
    expect(statuses).toEqual(['open']);
    conn.close();
    expect(ws.closedWith).toBe(1000);
    expect(conn.status).toBe('closed');
  });

  it('reconnects with a NEW ticket per attempt, ignores obsolete sockets, and gives up after bounded attempts', async () => {
    vi.useFakeTimers();
    const { conn, getTicket, sessions } = setup({ maxAttempts: 3 });
    await flush();
    const first = FakeSocket.all[0]!;
    first.drop();
    expect(conn.status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1000);
    expect(getTicket).toHaveBeenCalledTimes(2);
    const second = FakeSocket.all[1]!;
    expect(second.url).toContain('ticket-2-');
    // A late message on the dead socket is ignored.
    first.receive({ type: 'state', session: chessDto() });
    expect(sessions).toHaveLength(0);
    second.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(3);
    FakeSocket.all[2]!.drop(); // third failed attempt: give up (HTTP polling carries on)
    expect(conn.status).toBe('failed');
    expect(getTicket).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(3);
    expect(FakeSocket.all.filter((s) => s.readyState === 1)).toHaveLength(0); // never two live sockets
  });

  it('a received state resets the attempt budget; close() during a ticket request opens nothing', async () => {
    vi.useFakeTimers();
    const { conn, getTicket } = setup({ maxAttempts: 2 });
    await flush();
    FakeSocket.all[0]!.open();
    FakeSocket.all[0]!.receive({ type: 'state', session: chessDto() });
    FakeSocket.all[0]!.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(2);

    let resolve!: (t: { ticket: string; expiresAt: string }) => void;
    const slow = setup({ getTicket: vi.fn(() => new Promise<{ ticket: string; expiresAt: string }>((r) => (resolve = r))) });
    slow.conn.close();
    resolve({ ticket: 'y'.repeat(30), expiresAt: 'x' });
    await flush();
    expect(FakeSocket.all).toHaveLength(0);
    expect(slow.conn.status).toBe('closed');
    conn.close();
    expect(getTicket).toHaveBeenCalledTimes(2);
  });

  it('stops without retrying when signed out (401) or when the ticket endpoint is not deployed (404)', async () => {
    const signedOut = setup({ getTicket: vi.fn(async () => Promise.reject(new ApiError({ category: 'unauthenticated', operation: 'POST /realtime/tickets', message: 'x', status: 401 }))) });
    await flush();
    expect(signedOut.conn.status).toBe('signed-out');
    const missing = setup({ getTicket: vi.fn(async () => Promise.reject(new ApiError({ category: 'not-found', operation: 'POST /realtime/tickets', message: 'x', status: 404 }))) });
    await flush();
    expect(missing.conn.status).toBe('unavailable');
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('never exposes the ticket through callbacks', async () => {
    const seen: unknown[] = [];
    const { conn } = setup({ onStatus: (s) => seen.push(s), onServerError: (e) => seen.push(e), onConnection: (e) => seen.push(e) });
    await flush();
    const ws = FakeSocket.all[0]!;
    ws.receive({ type: 'connection', playerId: THEM, connected: false });
    ws.receive({ type: 'error', code: 'VALIDATION_FAILED', message: 'Invalid message' });
    expect(JSON.stringify(seen)).not.toContain('ticket-1');
    expect(seen).toContainEqual({ playerId: THEM, connected: false });
    conn.close();
  });
});

// ── G02-08 availability, G02-09 notification links ──────────────────────
describe('game availability and links', () => {
  const ok = (availability: string, message?: string) => ({ status: 'success' as const, games: [{ id: 'chess', availability, ...(message ? { message } : {}) }, { id: 'pool', availability: 'available' }] });
  it('is backend-controlled; pool stays coming soon; mock mode never pretends to play', () => {
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: ok('available'), signedIn: true })).toEqual({ kind: 'available' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: ok('available'), signedIn: false })).toEqual({ kind: 'sign-in-required' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: ok('available'), signedIn: null })).toEqual({ kind: 'checking' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: ok('maintenance', ' Back at noon '), signedIn: true })).toEqual({ kind: 'disabled', reason: 'maintenance', message: 'Back at noon' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: ok('coming-soon'), signedIn: true })).toEqual({ kind: 'disabled', reason: 'coming-soon' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: ok('beta'), signedIn: true })).toEqual({ kind: 'unsupported' });
    expect(resolveGameAvailability({ gameId: 'ludo', dataMode: 'api', catalogue: ok('available'), signedIn: true })).toEqual({ kind: 'unsupported' });
    expect(resolveGameAvailability({ gameId: 'pool', dataMode: 'api', catalogue: ok('available'), signedIn: true })).toEqual({ kind: 'disabled', reason: 'coming-soon' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: { status: 'error' }, signedIn: true })).toEqual({ kind: 'service-unavailable' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'api', catalogue: { status: 'pending' }, signedIn: true })).toEqual({ kind: 'checking' });
    expect(resolveGameAvailability({ gameId: 'chess', dataMode: 'mock', catalogue: ok('available'), signedIn: true })).toEqual({ kind: 'mock-mode' });
  });

  it('treats the invite notification link as untrusted input (validated ids, no action)', () => {
    expect(parseGameInviteLink('?gameSession=s-1&invite=inv-1')).toEqual({ sessionId: 's-1', inviteId: 'inv-1' });
    expect(parseGameInviteLink('gameSession=s-1')).toEqual({ sessionId: 's-1', inviteId: null });
    expect(parseGameInviteLink('?gameSession=s-1&invite=<script>')).toEqual({ sessionId: 's-1', inviteId: null });
    expect(parseGameInviteLink('?gameSession=../../x')).toBeNull();
    expect(parseGameInviteLink(new URLSearchParams({ gameSession: 'a'.repeat(65) }))).toBeNull();
  });
});
