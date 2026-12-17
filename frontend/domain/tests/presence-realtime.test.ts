import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  adaptGameSession,
  adaptLivePlayer,
  ApiError,
  connectLivePresence,
  createPollBackoff,
  GAME_POLL_MS,
  GAME_POLL_OPPONENT_MS,
  gamePollInterval,
  PRESENCE_REALTIME_PATH,
  type LivePresenceState,
  type RealtimeSocket,
} from '../src/api';
import { DEFAULT_AVATAR } from '../src/avatar';
import { buildWebUrl } from '../src/navigation';
import type { PresenceProjection } from '../src/types';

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
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const AVATAR = { body: 1, skin: 2, hair: 1, hairColor: 0, outfit: 1, outfitColor: 2, accessory: 0 };
const ada = { id: 'user-ada', displayName: 'Ada Obi', avatar: AVATAR, district: 'tech', position: { x: 4, z: -2 }, status: 'exploring' };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('live presence: players', () => {
  it('adapts a server player; unknown avatars, districts and statuses fall back safely', () => {
    expect(adaptLivePlayer(ada)).toEqual({ ...ada, source: 'live' });
    const odd = adaptLivePlayer({ ...ada, avatar: { body: 9 }, district: 'moon', status: 'dancing', displayName: '  ' });
    expect(odd).toMatchObject({ avatar: DEFAULT_AVATAR, district: 'plaza', status: 'exploring', displayName: 'Grooveli member' });
    expect(adaptLivePlayer({ ...ada, id: 'bad id!' })).toBeNull();
    expect(adaptLivePlayer({ ...ada, position: { x: Number.NaN, z: 0 } })).toBeNull();
    expect(adaptLivePlayer('nope')).toBeNull();
  });
});

describe('live presence: channel', () => {
  afterEach(() => {
    FakeSocket.all = [];
    vi.useRealTimers();
  });

  function start(over: Partial<Parameters<typeof connectLivePresence>[0]> = {}) {
    const seen: PresenceProjection[][] = [];
    const states: LivePresenceState[] = [];
    let t = 10_000;
    const getTicket = vi.fn(async () => ({ ticket: 'ticket-abcdefghijklmnop', expiresAt: '2026-12-17T00:00:00Z' }));
    const conn = connectLivePresence({
      origin: 'wss://api.example',
      getTicket,
      createSocket: (url) => new FakeSocket(url),
      onPeople: (p) => seen.push(p),
      onState: (s) => states.push(s),
      backoffMs: () => 1,
      now: () => t,
      ...over,
    });
    return { conn, seen, states, getTicket, advance: (ms: number) => (t += ms) };
  }

  it('connects with a one-time ticket to the presence path and tracks snapshot, presence and leave', async () => {
    const { conn, seen, states } = start();
    await flush();
    const ws = FakeSocket.all[0]!;
    expect(ws.url).toBe(`wss://api.example${PRESENCE_REALTIME_PATH}?ticket=ticket-abcdefghijklmnop`);
    ws.open();
    ws.receive({ type: 'snapshot', players: [ada, { junk: true }] });
    expect(states).toContain('open');
    expect(seen.at(-1)!.map((p) => p.id)).toEqual(['user-ada']);
    ws.receive({ type: 'presence', player: { ...ada, id: 'user-ben', displayName: 'Ben' } });
    expect(seen.at(-1)!.map((p) => p.id)).toEqual(['user-ada', 'user-ben']);
    ws.receive({ type: 'presence', player: { ...ada, position: { x: 9, z: 9 } } });
    expect(seen.at(-1)!.find((p) => p.id === 'user-ada')!.position).toEqual({ x: 9, z: 9 });
    ws.receive({ type: 'leave', id: 'user-ada' });
    expect(seen.at(-1)!.map((p) => p.id)).toEqual(['user-ben']);
    ws.receive('not json');
    ws.receive({ type: 'error', message: 'Invalid message' });
    conn.close();
    expect(ws.closedWith).toBe(1000);
    expect(seen.at(-1)).toEqual([]);
    expect(conn.state).toBe('closed');
  });

  it('sends updates at most every 550 ms (latest wins) and skips unchanged positions until the keepalive', async () => {
    vi.useFakeTimers();
    const { conn, advance } = start();
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeSocket.all[0]!;
    conn.update({ district: 'plaza', position: { x: 1, z: 1 }, status: 'idle' }); // not open yet: kept
    expect(ws.sent).toEqual([]);
    ws.open();
    expect(ws.sent.map((s) => JSON.parse(s))).toEqual([{ type: 'update', district: 'plaza', position: { x: 1, z: 1 }, status: 'idle' }]);
    conn.update({ district: 'plaza', position: { x: 2, z: 1 }, status: 'exploring' });
    conn.update({ district: 'tech', position: { x: 3.456, z: 1 }, status: 'exploring' });
    expect(ws.sent).toHaveLength(1); // too soon
    advance(550);
    await vi.advanceTimersByTimeAsync(550);
    expect(JSON.parse(ws.sent[1]!)).toEqual({ type: 'update', district: 'tech', position: { x: 3.46, z: 1 }, status: 'exploring' });
    advance(1_000);
    conn.update({ district: 'tech', position: { x: 3.456, z: 1 }, status: 'exploring' });
    expect(ws.sent).toHaveLength(2); // unchanged
    advance(20_000);
    conn.update({ district: 'tech', position: { x: 3.456, z: 1 }, status: 'exploring' });
    expect(ws.sent).toHaveLength(3); // keepalive
    conn.close();
  });

  it('stops when the same account connects elsewhere (4000), on 401 and on 404; retries other drops a bounded number of times', async () => {
    const replaced = start();
    await flush();
    FakeSocket.all[0]!.open();
    FakeSocket.all[0]!.drop(4000);
    expect(replaced.conn.state).toBe('replaced');

    const signedOut = start({ getTicket: vi.fn(async () => Promise.reject(new ApiError({ category: 'unauthenticated', operation: 'POST /realtime/tickets', message: 'x', status: 401 }))) });
    await flush();
    expect(signedOut.conn.state).toBe('signed-out');

    const missing = start({ getTicket: vi.fn(async () => Promise.reject(new ApiError({ category: 'not-found', operation: 'POST /realtime/tickets', message: 'x', status: 404 }))) });
    await flush();
    expect(missing.conn.state).toBe('unavailable');

    FakeSocket.all = [];
    const flaky = start({ maxAttempts: 3 });
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 5));
      FakeSocket.all.at(-1)?.drop();
    }
    expect(flaky.conn.state).toBe('failed');
    expect(flaky.getTicket.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

describe('faster opponent updates', () => {
  const session = (myTurn: boolean) =>
    adaptGameSession(
      {
        sessionId: 's-chess',
        gameId: 'chess',
        status: 'active',
        players: [
          { playerId: 'user-me', displayName: 'Me' },
          { playerId: 'user-them', displayName: 'Ada' },
        ],
        state: {
          fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          turn: 'w',
          check: false,
          san: [],
          seats: { w: 'user-me', b: 'user-them' },
          toMove: [myTurn ? 'w' : 'b'],
          yourSeats: ['w'],
          clocksMs: { w: 600_000, b: 600_000 },
          incrementMs: 0,
          drawOfferBy: null,
          seq: 1,
        },
      },
      'user-me',
    );

  it("polls every 1.2 s while another player is to move, 2.5 s on your own turn, and stays within the rate limit", () => {
    const b = createPollBackoff();
    expect(gamePollInterval(session(false), b)).toBe(GAME_POLL_OPPONENT_MS);
    expect(gamePollInterval(session(true), b)).toBe(GAME_POLL_MS);
    expect(gamePollInterval(session(false), b, true)).toBe(15_000);
    expect((60_000 / GAME_POLL_OPPONENT_MS) * 2).toBeLessThan(120); // two tabs on one game stay under 120/min
  });
});

describe('invite a city player', () => {
  it('links to the Games Hub with a validated id and a cleaned name', () => {
    const url = new URL(buildWebUrl('https://web.example', { type: 'invitePlayer', profileId: 'user-ada', name: ' Ada\u0007 Obi ' }));
    expect(url.pathname).toBe('/games');
    expect(url.searchParams.get('invite')).toBe('user-ada');
    expect(url.searchParams.get('name')).toBe('Ada Obi');
    expect(url.searchParams.get('from')).toBe('city');
    expect(() => buildWebUrl('https://web.example', { type: 'invitePlayer', profileId: '../x', name: 'x' })).toThrow();
  });
});
