import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { WebSocket } from 'ws';
import { clientIp } from '../src/common/throttle.guard';
import { createApp, ORIGIN, signUp } from './helpers';

const API = '/api/v1';
type Agent = ReturnType<typeof request.agent>;
type U = { agent: Agent; userId: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Games — frontend integration support (e2e)', () => {
  let app: NestExpressApplication;
  let port: number;
  const prisma = new PrismaClient();
  const send = (agent: Agent, method: 'post' | 'put', url: string, body?: object) => agent[method](`${API}${url}`).set('Origin', ORIGIN).send(body);

  async function connect(a: U, b: U) {
    await send(a.agent, 'post', '/me/connections', { profileId: b.userId });
    await send(b.agent, 'post', '/me/connections', { profileId: a.userId });
  }
  /** Opens a WebSocket without any cookie; resolves with the first message or the HTTP status it was refused with. */
  function openWs(path: string): Promise<{ ws?: WebSocket; first?: any; status?: number }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${API}${path}`, { headers: { Origin: ORIGIN } });
      ws.once('message', (d) => resolve({ ws, first: JSON.parse(String(d)) }));
      ws.once('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
      ws.once('error', () => undefined);
    });
  }

  beforeAll(async () => {
    app = await createApp();
    await app.listen(0);
    port = (app.getHttpServer().address() as { port: number }).port;
    const staff = await signUp(app, { name: 'Integration Admin' });
    await prisma.user.update({ where: { id: staff.userId }, data: { platformRole: 'admin' } });
    for (const g of ['chess', 'ludo']) expect((await send(staff.agent, 'put', `/platform/games/${g}`, { availability: 'available' })).status).toBe(200);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  }, 120_000);

  it('rate limits use the proxy-forwarded visitor IP only with the shared secret', () => {
    // No PROXY_SHARED_SECRET in tests: the forwarded header is ignored, so it can't be spoofed.
    expect(clientIp({ ip: '10.0.0.1', headers: { 'x-grooveli-client-ip': '203.0.113.9', 'x-grooveli-proxy-secret': 'guess' } })).toBe('10.0.0.1');
    expect(clientIp({ ip: '10.0.0.1', headers: {} })).toBe('10.0.0.1');
  });

  it('opens the live channels with one-time tickets instead of the cookie', async () => {
    const [a, b] = [await signUp(app, { name: 'Ticket White' }), await signUp(app, { name: 'Ticket Black' })];
    await send(a.agent, 'post', '/games/chess/matchmaking');
    const sessionId = (await send(b.agent, 'post', '/games/chess/matchmaking')).body.sessionId as string;

    expect((await request(app.getHttpServer()).post(`${API}/realtime/tickets`).set('Origin', ORIGIN).send({ channel: 'games' })).status).toBe(401);
    expect((await send(a.agent, 'post', '/realtime/tickets', { channel: 'chat' })).status).toBe(400);
    const issued = await send(a.agent, 'post', '/realtime/tickets', { channel: 'games' });
    expect(issued.status).toBe(201);
    const { ticket, expiresAt } = issued.body.data as { ticket: string; expiresAt: string };
    expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(60_000);

    const opened = await openWs(`/realtime/games?sessionId=${sessionId}&ticket=${encodeURIComponent(ticket)}`);
    expect(opened.first).toMatchObject({ type: 'state', session: { sessionId } });
    opened.ws!.close();
    // Single use.
    expect((await openWs(`/realtime/games?sessionId=${sessionId}&ticket=${encodeURIComponent(ticket)}`)).status).toBe(401);
    // A games ticket doesn't open presence, and vice versa.
    const gamesTicket = (await send(a.agent, 'post', '/realtime/tickets', { channel: 'games' })).body.data.ticket as string;
    expect((await openWs(`/realtime/presence?ticket=${encodeURIComponent(gamesTicket)}`)).status).toBe(401);
    const presenceTicket = (await send(a.agent, 'post', '/realtime/tickets', { channel: 'presence' })).body.data.ticket as string;
    const presence = await openWs(`/realtime/presence?ticket=${encodeURIComponent(presenceTicket)}`);
    expect(presence.first).toMatchObject({ type: 'snapshot' });
    presence.ws!.close();
    // A ticket for someone who isn't a player in this game still gets 404.
    const outsider = await signUp(app, { name: 'Ticket Outsider' });
    const theirs = (await send(outsider.agent, 'post', '/realtime/tickets', { channel: 'games' })).body.data.ticket as string;
    expect((await openWs(`/realtime/games?sessionId=${sessionId}&ticket=${encodeURIComponent(theirs)}`)).status).toBe(404);
    // Signing out ends unused tickets.
    const late = (await send(b.agent, 'post', '/realtime/tickets', { channel: 'games' })).body.data.ticket as string;
    await send(b.agent, 'post', '/auth/logout');
    expect((await openWs(`/realtime/games?sessionId=${sessionId}&ticket=${encodeURIComponent(late)}`)).status).toBe(401);
    await sleep(50);
  });

  it('lists and declines invitations; notifications link to the game', async () => {
    const [host, pal] = [await signUp(app, { name: 'Invite Host' }), await signUp(app, { name: 'Invite Pal' })];
    await connect(host, pal);
    const sessionId = (await send(host.agent, 'post', '/games/chess/sessions', { mode: 'invite-friend' })).body.sessionId as string;
    const inviteId = (await send(host.agent, 'post', `/games/sessions/${sessionId}/invitations`, { connectionId: pal.userId })).body.inviteId as string;

    const list = (await pal.agent.get(`${API}/games/invitations`)).body;
    expect(list.invitations).toEqual([
      { inviteId, sessionId, gameId: 'chess', from: { playerId: host.userId, displayName: 'Invite Host' }, players: 1, maxPlayers: 2, createdAt: expect.any(String) },
    ]);
    const notes = (await pal.agent.get(`${API}/me/notifications`)).body.data.items as { title: string; href: string }[];
    expect(notes.find((n) => n.title === 'Game invitation')!.href).toBe(`/city?gameSession=${sessionId}&invite=${inviteId}`);

    expect((await send(host.agent, 'post', `/games/invitations/${inviteId}/decline`)).status).toBe(404); // not the host's to decline
    expect((await send(pal.agent, 'post', `/games/invitations/${inviteId}/decline`)).body).toEqual({ inviteId, declined: true });
    expect((await pal.agent.get(`${API}/games/invitations`)).body.invitations).toEqual([]);
    expect((await send(pal.agent, 'post', `/games/invitations/${inviteId}/decline`)).status).toBe(404);
  });

  it("lists your sessions and lets players leave or cancel games that haven't started", async () => {
    const [host, pal, third] = [await signUp(app, { name: 'Lobby Host' }), await signUp(app, { name: 'Lobby Pal' }), await signUp(app, { name: 'Lobby Third' })];
    await connect(host, pal);
    await connect(host, third);
    const sessionId = (await send(host.agent, 'post', '/games/ludo/sessions', { mode: 'invite-friend' })).body.sessionId as string;
    for (const u of [pal, third]) {
      await send(host.agent, 'post', `/games/sessions/${sessionId}/invitations`, { connectionId: u.userId });
      expect((await send(u.agent, 'post', `/games/sessions/${sessionId}/join`)).body.status).toBe('waiting');
    }
    const mine = (await host.agent.get(`${API}/games/sessions`)).body;
    expect(mine.sessions.map((s: { sessionId: string }) => s.sessionId)).toContain(sessionId);
    expect((await host.agent.get(`${API}/games/sessions?status=finished`)).body.sessions).toEqual([]);
    expect((await host.agent.get(`${API}/games/sessions?status=bogus`)).status).toBe(400);

    // A guest leaves: the lobby stays open for the others.
    expect((await send(third.agent, 'post', `/games/sessions/${sessionId}/leave`)).body).toEqual({ sessionId, status: 'left' });
    expect((await third.agent.get(`${API}/games/sessions/${sessionId}`)).status).toBe(404);
    expect((await host.agent.get(`${API}/games/sessions/${sessionId}`)).body.players).toHaveLength(2);
    // The host cancels: the session is cancelled and the remaining player is told.
    expect((await send(host.agent, 'post', `/games/sessions/${sessionId}/leave`)).body).toEqual({ sessionId, status: 'cancelled' });
    expect((await pal.agent.get(`${API}/games/sessions/${sessionId}`)).body.status).toBe('cancelled');
    expect(((await pal.agent.get(`${API}/me/notifications`)).body.data.items as { title: string }[]).some((n) => n.title === 'Game cancelled')).toBe(true);
    expect((await host.agent.get(`${API}/games/sessions?status=cancelled`)).body.sessions[0].sessionId).toBe(sessionId);

    // Started games can't be left this way.
    const practice = (await send(host.agent, 'post', '/games/chess/sessions', { mode: 'practice' })).body.sessionId as string;
    const refused = await send(host.agent, 'post', `/games/sessions/${practice}/leave`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/resign/);
  });

  it('gives chess legal moves for move hints', async () => {
    const p = await signUp(app, { name: 'Hint Seeker' });
    const s = (await send(p.agent, 'post', '/games/chess/sessions', { mode: 'practice' })).body;
    expect(s.state.legalMoves).toHaveLength(20);
    expect(s.state.legalMoves).toContainEqual({ from: 'e2', to: 'e4' });
    const after = (await send(p.agent, 'post', `/games/sessions/${s.sessionId}/moves`, { move: { from: 'e2', to: 'e4' } })).body;
    expect(after.state.legalMoves).toContainEqual({ from: 'e7', to: 'e5' });
    expect(after.state.legalMoves.every((m: { from: string }) => /^[a-h]7$|^[a-h]8$/.test(m.from))).toBe(true); // black's pieces
  });
});
