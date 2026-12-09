import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { WebSocket } from 'ws';
import { GamesGateway } from '../src/games/games.gateway';
import { PlayService } from '../src/games/play.service';
import { createApp, ORIGIN, signUp } from './helpers';

const API = '/api/v1';
type Agent = ReturnType<typeof request.agent>;
type U = { agent: Agent; userId: string; email: string; cookie: string };
type Session = { sessionId: string; status: string; players: { playerId: string }[]; state: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sq = (m: string) => ({ from: m.slice(0, 2), to: m.slice(2, 4), ...(m[4] ? { promotion: m[4] } : {}) });

describe('Games phase 1 — framework + chess (e2e)', () => {
  let app: NestExpressApplication;
  const prisma = new PrismaClient();
  const send = (agent: Agent, method: 'post' | 'put', url: string, body?: object) => agent[method](`${API}${url}`).set('Origin', ORIGIN).send(body);

  async function player(name: string): Promise<U> {
    const u = await signUp(app, { name });
    const login = await request(app.getHttpServer()).post(`${API}/auth/login`).set('Origin', ORIGIN).send({ email: u.email, password: 'Test-Password-123' });
    return { ...u, cookie: String(login.headers['set-cookie']).split(';')[0]! };
  }

  /** Two players matched into a fresh chess game; returns who is white and black. */
  async function match() {
    const [p1, p2] = [await player('Player One'), await player('Player Two')];
    const first = await send(p1.agent, 'post', '/games/chess/matchmaking');
    expect(first.body.status).toBe('waiting');
    const second = await send(p2.agent, 'post', '/games/chess/matchmaking');
    expect(second.body.sessionId).toBe(first.body.sessionId);
    const s = second.body as Session;
    const white = s.state.seats.w === p1.userId ? p1 : p2;
    const black = white === p1 ? p2 : p1;
    return { id: s.sessionId, white, black, session: s };
  }
  const move = (u: U, id: string, m: string, expectedSeq?: number) =>
    send(u.agent, 'post', `/games/sessions/${id}/moves`, { move: sq(m), ...(expectedSeq !== undefined ? { expectedSeq } : {}) });

  beforeAll(async () => {
    app = await createApp();
    await app.listen(0);
    const staff = await signUp(app, { name: 'Games Admin' });
    await prisma.user.update({ where: { id: staff.userId }, data: { platformRole: 'admin' } });
    expect((await send(staff.agent, 'put', '/platform/games/chess', { availability: 'available' })).status).toBe(200);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  }, 120_000);

  it('starts a matched game with random colours, the standard position and 10-minute clocks', async () => {
    const { session, white, black } = await match();
    expect(session.status).toBe('active');
    expect(session.state).toMatchObject({
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      turn: 'w', toMove: ['w'], check: false, san: [], seq: 0, drawOfferBy: null,
      seats: { w: white.userId, b: black.userId },
    });
    expect(session.state.clocksMs.w).toBeGreaterThan(599_000);
    expect(session.state.clocksMs.b).toBe(600_000);
    const asBlack = (await black.agent.get(`${API}/games/sessions/${session.sessionId}`)).body;
    expect(asBlack.state.yourSeats).toEqual(['b']);
  });

  it("plays to checkmate: turns, legality and the final result are decided by the server", async () => {
    const { id, white, black } = await match();
    const notYours = await move(black, id, 'e7e5');
    expect(notYours.status).toBe(409);
    expect(notYours.body.message).toMatch(/your turn/);
    expect((await move(white, id, 'e2e5')).status).toBe(400);
    expect((await send(white.agent, 'post', `/games/sessions/${id}/moves`, { move: { from: 'z9', to: 'e4' } })).status).toBe(400);
    expect((await send(white.agent, 'post', `/games/sessions/${id}/moves`, { move: { from: 'e2', to: 'e4', promotion: 'k' } })).status).toBe(400);

    // Fool's mate.
    const m1 = await move(white, id, 'f2f3');
    expect(m1.body.state).toMatchObject({ turn: 'b', toMove: ['b'], san: ['f3'], seq: 1, lastMove: { from: 'f2', to: 'f3' } });
    expect(m1.body.state.clocksMs.w).toBeLessThanOrEqual(600_000);
    expect((await move(black, id, 'e7e5', 0)).status).toBe(409); // out of date
    await move(black, id, 'e7e5', 1);
    await move(white, id, 'g2g4');
    const mate = await move(black, id, 'd8h4');
    expect(mate.status).toBe(200);
    expect(mate.body.status).toBe('finished');
    expect(mate.body.state.result).toEqual({ outcomes: { [black.userId]: 'win', [white.userId]: 'loss' }, reason: 'checkmate' });
    expect(mate.body.state.toMove).toEqual([]);

    expect((await black.agent.get(`${API}/games/sessions/${id}/result`)).body).toMatchObject({ outcome: 'win' });
    expect((await white.agent.get(`${API}/games/sessions/${id}/result`)).body).toMatchObject({ outcome: 'loss' });
    const log = (await white.agent.get(`${API}/games/sessions/${id}/moves`)).body;
    expect(log.moves.map((m: { data: { san: string } }) => m.data.san)).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
    expect((await move(white, id, 'a2a3')).status).toBe(409);

    const outsider = await player('Outsider');
    expect((await outsider.agent.get(`${API}/games/sessions/${id}/moves`)).status).toBe(404);
    expect((await move(outsider, id, 'a2a3')).status).toBe(404);
  });

  it('handles resigning and draw offers', async () => {
    const r = await match();
    await move(r.white, r.id, 'e2e4');
    const resigned = await send(r.black.agent, 'post', `/games/sessions/${r.id}/resign`);
    expect(resigned.body.state.result).toEqual({ outcomes: { [r.white.userId]: 'win', [r.black.userId]: 'loss' }, reason: 'resignation' });

    const d = await match();
    const draw = (u: U, action: string) => send(u.agent, 'post', `/games/sessions/${d.id}/draw`, { action });
    expect((await draw(d.black, 'accept')).status).toBe(409); // nothing to accept
    expect((await draw(d.white, 'offer')).body.state.drawOfferBy).toBe(d.white.userId);
    expect((await draw(d.white, 'accept')).status).toBe(409); // can't accept your own offer
    expect((await draw(d.black, 'decline')).body.state.drawOfferBy).toBeNull();
    await draw(d.black, 'offer');
    // Making a move withdraws a pending offer.
    expect((await move(d.white, d.id, 'd2d4')).body.state.drawOfferBy).toBeNull();
    await draw(d.white, 'offer');
    const agreed = await draw(d.black, 'accept');
    expect(agreed.body.status).toBe('finished');
    expect(agreed.body.state.result.reason).toBe('agreement');
    expect(Object.values(agreed.body.state.result.outcomes)).toEqual(['draw', 'draw']);
  });

  it('ends the game when a clock runs out, from the background check or on the next move', async () => {
    const play = app.get(PlayService);
    const age = async (id: string, ms: number) => {
      const s = await prisma.gameSession.findUniqueOrThrow({ where: { id } });
      const st = s.state as { clock: { turnStartedAt: string } };
      st.clock.turnStartedAt = new Date(Date.now() - ms).toISOString();
      await prisma.gameSession.update({ where: { id }, data: { state: st as object } });
    };

    const a = await match();
    await age(a.id, 601_000);
    await play.sweep();
    const swept = (await a.black.agent.get(`${API}/games/sessions/${a.id}`)).body;
    expect(swept.status).toBe('finished');
    expect(swept.state.result).toEqual({ outcomes: { [a.black.userId]: 'win', [a.white.userId]: 'loss' }, reason: 'timeout' });

    const b = await match();
    await move(b.white, b.id, 'e2e4');
    await age(b.id, 601_000);
    const late = await move(b.black, b.id, 'e7e5');
    expect(late.status).toBe(409);
    expect(late.body.message).toMatch(/Time ran out/);
    expect((await b.white.agent.get(`${API}/games/sessions/${b.id}/result`)).body.outcome).toBe('win');
  });

  it('supports practice games (both sides, no clock) and refuses computer games for now', async () => {
    const p = await player('Practiser');
    const s = await send(p.agent, 'post', '/games/chess/sessions', { mode: 'practice' });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ status: 'active', state: { clocksMs: null, yourSeats: ['w', 'b'] } });
    await move(p, s.body.sessionId, 'e2e4');
    expect((await move(p, s.body.sessionId, 'e7e5')).body.state.san).toEqual(['e4', 'e5']);
    const bot = await send(p.agent, 'post', '/games/chess/sessions', { mode: 'solo-challenge' });
    expect(bot.status).toBe(400);
    expect(bot.body.message).toMatch(/computer/);
  });

  it('uses the time control chosen for an invite-friend game', async () => {
    const [host, friend] = [await player('Host'), await player('Friend')];
    await send(host.agent, 'post', '/me/connections', { profileId: friend.userId });
    await send(friend.agent, 'post', '/me/connections', { profileId: host.userId });
    const created = await send(host.agent, 'post', '/games/chess/sessions', { mode: 'invite-friend', timeControl: { initialSeconds: 180, incrementSeconds: 2 } });
    expect(created.body.status).toBe('waiting');
    await send(host.agent, 'post', `/games/sessions/${created.body.sessionId}/invitations`, { connectionId: friend.userId });
    const joined = await send(friend.agent, 'post', `/games/sessions/${created.body.sessionId}/join`);
    expect(joined.body.state).toMatchObject({ incrementMs: 2000, clocksMs: { b: 180_000 } });
    expect((await send(host.agent, 'post', '/games/chess/sessions', { mode: 'invite-friend', timeControl: { initialSeconds: 5, incrementSeconds: 0 } })).status).toBe(400);
  });

  describe('live channel', () => {
    const url = (id: string) => `ws://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}${API}/realtime/games?sessionId=${id}`;
    function connect(u: U | null, id: string, origin = ORIGIN) {
      const ws = new WebSocket(url(id), { headers: { ...(u ? { Cookie: u.cookie } : {}), Origin: origin } });
      const inbox: Record<string, any>[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
      ws.on('message', (m) => inbox.push(JSON.parse(m.toString())));
      const opened = new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('unexpected-response', (_q, res) => reject(new Error(String(res.statusCode))));
        ws.once('error', reject);
      });
      return { ws, inbox, opened };
    }

    it('only lets players in, and sends every move to both players instantly', async () => {
      const g = await match();
      await expect(connect(null, g.id).opened).rejects.toThrow('401');
      const stranger = await player('Stranger');
      await expect(connect(stranger, g.id).opened).rejects.toThrow('404');
      await expect(connect(g.white, g.id, 'https://evil.example').opened).rejects.toThrow('403');

      const w = connect(g.white, g.id);
      const b = connect(g.black, g.id);
      await Promise.all([w.opened, b.opened]);
      await sleep(200);
      expect(w.inbox[0]).toMatchObject({ type: 'state', session: { sessionId: g.id, state: { yourSeats: ['w'] } } });

      w.ws.send(JSON.stringify({ type: 'move', move: sq('e2e4'), expectedSeq: 0 }));
      await sleep(400);
      for (const c of [w, b]) {
        const upd = c.inbox.find((m) => m.type === 'update');
        expect(upd).toMatchObject({ action: { seq: 1, kind: 'move', data: { san: 'e4', seat: 'w' } }, session: { state: { turn: 'b' } } });
      }
      expect(b.inbox.find((m) => m.type === 'update')!.session.state.yourSeats).toEqual(['b']);

      // Errors go only to the sender.
      w.ws.send(JSON.stringify({ type: 'move', move: sq('d2d4') }));
      w.ws.send('not json');
      await sleep(300);
      expect(w.inbox.filter((m) => m.type === 'error').map((m) => m.code)).toEqual(['NOT_ALLOWED_IN_STATE', 'VALIDATION_FAILED']);
      expect(b.inbox.some((m) => m.type === 'error')).toBe(false);
      w.ws.close();
      b.ws.close();
    });

    it('awards the game to the opponent when a player leaves and does not come back', async () => {
      app.get(GamesGateway).abandonGraceMs = 300;
      const g = await match();
      const w = connect(g.white, g.id);
      const b = connect(g.black, g.id);
      await Promise.all([w.opened, b.opened]);
      await sleep(150);
      b.ws.close();
      await sleep(100);
      expect(w.inbox.some((m) => m.type === 'connection' && m.playerId === g.black.userId && m.connected === false)).toBe(true);
      await sleep(800);
      const finished = w.inbox.find((m) => m.type === 'update' && m.action.kind === 'abandon');
      expect(finished!.session.state.result).toEqual({ outcomes: { [g.white.userId]: 'win', [g.black.userId]: 'abandoned' }, reason: 'abandoned' });
      w.ws.close();

      // Coming back within the grace period keeps the game alive.
      const h = await match();
      const hw = connect(h.white, h.id);
      const hb = connect(h.black, h.id);
      await Promise.all([hw.opened, hb.opened]);
      hb.ws.close();
      await sleep(100);
      const back = connect(h.black, h.id);
      await back.opened;
      await sleep(600);
      expect((await h.white.agent.get(`${API}/games/sessions/${h.id}`)).body.status).toBe('active');
      hw.ws.close();
      back.ws.close();
      app.get(GamesGateway).abandonGraceMs = 60_000;
    });
  });
});
