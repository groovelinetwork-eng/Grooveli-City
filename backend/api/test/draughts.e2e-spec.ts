import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp, ORIGIN, signUp } from './helpers';

const API = '/api/v1';
type Agent = ReturnType<typeof request.agent>;
type U = { agent: Agent; userId: string; email: string; cookie: string };
type Session = { sessionId: string; status: string; state: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Played = { from: number; to: number; takes: number[] };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Games phase 2 — draughts (e2e)', () => {
  let app: NestExpressApplication;
  const prisma = new PrismaClient();
  const send = (agent: Agent, method: 'post' | 'put', url: string, body?: object) => agent[method](`${API}${url}`).set('Origin', ORIGIN).send(body);

  async function player(name: string): Promise<U> {
    const u = await signUp(app, { name });
    const login = await request(app.getHttpServer()).post(`${API}/auth/login`).set('Origin', ORIGIN).send({ email: u.email, password: 'Test-Password-123' });
    return { ...u, cookie: String(login.headers['set-cookie']).split(';')[0]! };
  }

  async function match() {
    const [p1, p2] = [await player('Draughts One'), await player('Draughts Two')];
    expect((await send(p1.agent, 'post', '/games/checkers/matchmaking')).body.status).toBe('waiting');
    const s = (await send(p2.agent, 'post', '/games/checkers/matchmaking')).body as Session;
    const white = s.state.seats.w === p1.userId ? p1 : p2;
    return { id: s.sessionId, white, black: white === p1 ? p2 : p1, session: s };
  }
  const move = (u: U, id: string, m: { from: number; to: number; takes?: number[] }) => send(u.agent, 'post', `/games/sessions/${id}/moves`, { move: m });

  beforeAll(async () => {
    app = await createApp();
    await app.listen(0);
    const staff = await signUp(app, { name: 'Draughts Admin' });
    await prisma.user.update({ where: { id: staff.userId }, data: { platformRole: 'admin' } });
    expect((await send(staff.agent, 'put', '/platform/games/checkers', { availability: 'available' })).status).toBe(200);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  }, 120_000);

  it('starts a 10×10 game: white to move, 9 legal opening moves, 10-minute clocks', async () => {
    const { session, white, black } = await match();
    expect(session.status).toBe('active');
    expect(session.state).toMatchObject({ turn: 'w', toMove: ['w'], notation: [], seq: 0, seats: { w: white.userId, b: black.userId } });
    expect(session.state.fen).toBe(`W:W${Array.from({ length: 20 }, (_, i) => i + 31).join(',')}:B${Array.from({ length: 20 }, (_, i) => i + 1).join(',')}`);
    expect(session.state.legalMoves).toHaveLength(9);
    expect(session.state.clocksMs.b).toBe(600_000);
  });

  it('enforces turns, legal moves and compulsory captures', async () => {
    const { id, white, black } = await match();
    expect((await move(black, id, { from: 19, to: 23 })).status).toBe(409);
    expect((await move(white, id, { from: 37, to: 32 })).status).toBe(400); // own piece there
    expect((await move(white, id, { from: 0, to: 51 } as never)).status).toBe(400);
    expect((await send(white.agent, 'post', `/games/sessions/${id}/moves`, { move: { from: '32', to: '28' } })).status).toBe(400); // numbers only

    await move(white, id, { from: 32, to: 28 });
    await move(black, id, { from: 19, to: 23 });
    const quiet = await move(white, id, { from: 34, to: 29 });
    expect(quiet.status).toBe(400);
    expect(quiet.body.message).toMatch(/must capture/);
    const cap = await move(white, id, { from: 28, to: 19 });
    expect(cap.status).toBe(200);
    expect(cap.body.state).toMatchObject({ notation: ['32-28', '19-23', '28x19'], lastMove: { from: 28, to: 19, takes: [23] }, turn: 'b' });
    // Black must now recapture.
    expect(cap.body.state.legalMoves.every((m: Played) => m.takes.length > 0)).toBe(true);

    const log = (await white.agent.get(`${API}/games/sessions/${id}/moves`)).body;
    expect(log.moves.map((m: { data: { notation: string } }) => m.data.notation)).toEqual(['32-28', '19-23', '28x19']);
  });

  it('plays a whole game to the end; a player who cannot move loses', async () => {
    const { id, white, black } = await match();
    let s = (await white.agent.get(`${API}/games/sessions/${id}`)).body as Session;
    let plies = 0;
    while (s.status === 'active') {
      const mover = s.state.toMove[0] === 'w' ? white : black;
      const res = await move(mover, id, s.state.legalMoves[0]);
      expect(res.status).toBe(200);
      s = res.body;
      plies++;
    }
    // Always playing the first legal move gives a fixed game: black wins after 98 plies when white has no moves left.
    expect(plies).toBe(98);
    expect(s.status).toBe('finished');
    expect(s.state.result).toEqual({ outcomes: { [white.userId]: 'loss', [black.userId]: 'win' }, reason: 'no-moves' });
    expect(s.state.legalMoves).toEqual([]);
    expect((await black.agent.get(`${API}/games/sessions/${id}/result`)).body).toMatchObject({ outcome: 'win' });
  }, 120_000);

  it('sends draughts moves to both players over the live channel', async () => {
    const g = await match();
    const port = (app.getHttpServer().address() as { port: number }).port;
    const open = (u: U) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${API}/realtime/games?sessionId=${g.id}`, { headers: { Cookie: u.cookie, Origin: ORIGIN } });
      const inbox: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
      ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
      return { ws, inbox, opened: new Promise((r) => ws.once('open', r)) };
    };
    const [w, b] = [open(g.white), open(g.black)];
    await Promise.all([w.opened, b.opened]);
    await sleep(200);
    expect(w.inbox[0]).toMatchObject({ type: 'state', session: { state: { yourSeats: ['w'], legalMoves: expect.any(Array) } } });

    w.ws.send(JSON.stringify({ type: 'move', move: { from: 33, to: 29 }, expectedSeq: 0 }));
    await sleep(400);
    for (const c of [w, b]) {
      const update = c.inbox.find((m) => m.type === 'update');
      expect(update).toMatchObject({ action: { seq: 1, kind: 'move', data: { from: 33, to: 29, takes: [], notation: '33-29', seat: 'w' } }, session: { state: { turn: 'b', seq: 1 } } });
    }
    w.ws.close();
    b.ws.close();
  });
});
