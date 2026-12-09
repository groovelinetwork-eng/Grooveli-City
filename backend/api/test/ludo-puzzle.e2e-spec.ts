import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { PlayService } from '../src/games/play.service';
import { createApp, ORIGIN, signUp } from './helpers';

const API = '/api/v1';
type Agent = ReturnType<typeof request.agent>;
type U = { agent: Agent; userId: string };
type Session = { sessionId: string; status: string; players: { playerId: string }[]; state: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('Games phase 3 — Ludo and the Grooveli Movers puzzle (e2e)', () => {
  let app: NestExpressApplication;
  const prisma = new PrismaClient();
  const send = (agent: Agent, method: 'post' | 'put', url: string, body?: object) => agent[method](`${API}${url}`).set('Origin', ORIGIN).send(body);
  const act = (u: U, id: string, move: object) => send(u.agent, 'post', `/games/sessions/${id}/moves`, { move });
  const get = async (u: U, id: string) => (await u.agent.get(`${API}/games/sessions/${id}`)).body as Session;

  /** n players matched into one Ludo table, started by the first. Returns colour → player. */
  async function ludoTable(n: number) {
    const players: U[] = [];
    for (let i = 0; i < n; i++) players.push(await signUp(app, { name: `Ludo Player ${i + 1}` }));
    const first = (await send(players[0]!.agent, 'post', '/games/ludo/matchmaking')).body as Session;
    expect(first.status).toBe('waiting');
    let last: Session = first;
    for (const p of players.slice(1)) {
      last = (await send(p.agent, 'post', '/games/ludo/matchmaking')).body;
      expect(last.sessionId).toBe(first.sessionId);
    }
    // A full table (4) starts by itself; smaller ones are started by a player.
    if (n === 4) expect(last.status).toBe('active');
    else expect((last = (await send(players[0]!.agent, 'post', `/games/sessions/${first.sessionId}/start`)).body).status).toBe('active');
    const s = last;
    const byColour = Object.fromEntries(Object.entries(s.state.seats as Record<string, string>).map(([c, id]) => [c, players.find((p) => p.userId === id)!]));
    return { id: s.sessionId, session: s, byColour, players };
  }

  /** The player to move rolls, then moves their first movable token if they can. */
  async function takeTurn(id: string, byColour: Record<string, U>) {
    let s = await get(Object.values(byColour)[0]!, id);
    const mover = byColour[s.state.toMove[0]]!;
    const rolled = await act(mover, id, { action: 'roll' });
    expect(rolled.status).toBe(200);
    s = rolled.body;
    if (s.state.dice !== null && s.status === 'active') {
      const moved = await act(mover, id, { action: 'move', token: s.state.movableTokens[0] });
      expect(moved.status).toBe(200);
      s = moved.body;
    }
    return s;
  }

  beforeAll(async () => {
    app = await createApp();
    await app.listen(0);
    const staff = await signUp(app, { name: 'Phase 3 Admin' });
    await prisma.user.update({ where: { id: staff.userId }, data: { platformRole: 'admin' } });
    for (const g of ['ludo', 'puzzle', 'chess']) expect((await send(staff.agent, 'put', `/platform/games/${g}`, { availability: 'available' })).status).toBe(200);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  }, 120_000);

  describe('Ludo', () => {
    it('starts with 2–4 players, deals colours and refuses to start too early', async () => {
      const solo = await signUp(app, { name: 'Lonely Ludo' });
      const lobby = (await send(solo.agent, 'post', '/games/ludo/matchmaking')).body as Session;
      const early = await send(solo.agent, 'post', `/games/sessions/${lobby.sessionId}/start`);
      expect(early.status).toBe(409);
      expect(early.body.message).toMatch(/at least 2 players/);
      const friend = await signUp(app, { name: 'Ludo Friend' });
      expect((await send(friend.agent, 'post', '/games/ludo/matchmaking')).body.sessionId).toBe(lobby.sessionId);
      const two = (await send(friend.agent, 'post', `/games/sessions/${lobby.sessionId}/start`)).body as Session;
      expect(two.status).toBe('active');
      expect(Object.keys(two.state.seats).sort()).toEqual(['red', 'yellow']); // opposite corners for two
      expect(two.state).toMatchObject({ colours: ['red', 'yellow'], turn: 'red', toMove: ['red'], dice: null, movableTokens: [] });
      expect(two.state.tokens).toEqual({ red: [-1, -1, -1, -1], yellow: [-1, -1, -1, -1] });
      expect(two.state.clocksMs.red).toBeGreaterThan(299_000);
      expect((await send(friend.agent, 'post', `/games/sessions/${lobby.sessionId}/start`)).status).toBe(409); // already started

      const { session } = await ludoTable(4);
      expect(session.state.colours).toEqual(['red', 'green', 'yellow', 'blue']);
      const chess = (await send(solo.agent, 'post', '/games/chess/sessions', { mode: 'practice' })).body as Session;
      expect((await send(solo.agent, 'post', `/games/sessions/${chess.sessionId}/start`)).status).toBe(409);
    });

    it('rolls on the server and enforces turns, rolling before moving and legal tokens', async () => {
      const { id, byColour } = await ludoTable(2);
      const red = byColour.red!, yellow = byColour.yellow!;
      expect((await act(yellow, id, { action: 'roll' })).status).toBe(409);
      expect((await act(red, id, { action: 'move', token: 0 })).body.message).toMatch(/Roll the dice first/);
      expect((await act(red, id, { action: 'roll', value: 6 })).status).toBe(400); // clients can't pick the roll
      expect((await act(red, id, { action: 'move', token: 4 })).status).toBe(400);

      const rolls: number[] = [];
      for (let i = 0; i < 25; i++) {
        const s = await takeTurn(id, byColour);
        rolls.push(s.state.last.roll);
        // Tokens only leave the yard on a 6, and positions stay on the board.
        for (const t of Object.values(s.state.tokens as Record<string, number[]>).flat()) expect(t).toBeGreaterThanOrEqual(-1);
      }
      expect(rolls.every((r) => r >= 1 && r <= 6)).toBe(true);
      const log = (await red.agent.get(`${API}/games/sessions/${id}/moves`)).body.moves as { data: { action: string; roll: number; from?: number; to?: number } }[];
      for (const m of log.filter((x) => x.data.action === 'move')) {
        if (m.data.from === -1) expect([m.data.roll, m.data.to]).toEqual([6, 0]);
        else expect(m.data.to).toBe(m.data.from! + m.data.roll);
      }
    });

    it('with 3+ players, a player who resigns or runs out of time is out and the rest play on', async () => {
      const { id, byColour } = await ludoTable(3);
      const [red, green, yellow] = [byColour.red!, byColour.green!, byColour.yellow!];
      const resigned = await send(green.agent, 'post', `/games/sessions/${id}/resign`);
      expect(resigned.body.status).toBe('active');
      expect(resigned.body.state.out).toEqual({ green: 'loss' });
      expect((await act(green, id, { action: 'roll' })).body.message).toMatch(/out of this game/);

      // Red is to move and their clock runs out. Only yellow is left, so the game ends on time: yellow wins.
      const s = await prisma.gameSession.findUniqueOrThrow({ where: { id } });
      const st = s.state as { clock: { turnStartedAt: string } };
      st.clock.turnStartedAt = new Date(Date.now() - 301_000).toISOString();
      await prisma.gameSession.update({ where: { id }, data: { state: st as object } });
      await app.get(PlayService).sweep();
      const done = await get(yellow, id);
      expect(done.status).toBe('finished');
      expect(done.state.result).toEqual({ outcomes: { [red.userId]: 'loss', [green.userId]: 'loss', [yellow.userId]: 'win' }, reason: 'timeout' });
      expect((await green.agent.get(`${API}/games/sessions/${id}/result`)).body.outcome).toBe('loss');
    });

    it('plays a two-player game to the end: first with all four tokens home wins', async () => {
      const { id, byColour } = await ludoTable(2);
      let s = await get(byColour.red!, id);
      let turns = 0;
      while (s.status === 'active' && turns < 2000) {
        s = await takeTurn(id, byColour);
        turns++;
      }
      expect(s.status).toBe('finished');
      expect(s.state.result.reason).toBe('all-tokens-home');
      const winner = Object.entries(s.state.result.outcomes as Record<string, string>).find(([, o]) => o === 'win')![0];
      const colour = Object.entries(s.state.seats as Record<string, string>).find(([, p]) => p === winner)![0];
      expect(s.state.tokens[colour]).toEqual([56, 56, 56, 56]);
    }, 600_000);
  });

  describe('Grooveli Movers puzzle', () => {
    // Shortest solutions, found by a full search when the levels were made (lower case walks, upper case pushes).
    const SOLUTIONS = ['RR', 'UluRRdldRRR', 'uURRulLdddrrUUdrU', 'uurrdddlLulDuuLulDrrrRurD', 'RdrruLuuulllDDuurrrddLLdR', 'ululDlddRRuLrrrddrUruuLLdR'];

    it('is single-player, untimed, and checks every step on the server', async () => {
      const p = await signUp(app, { name: 'Puzzle Mover' });
      expect((await send(p.agent, 'post', '/games/puzzle/matchmaking')).status).toBe(400);
      const s = (await send(p.agent, 'post', '/games/puzzle/sessions', { mode: 'solo-challenge' })).body as Session;
      expect(s.status).toBe('active');
      expect(s.state).toMatchObject({ level: 1, levelCount: 6, levelName: 'First Delivery', steps: 0, pushes: 0, solved: [], clocksMs: null });
      expect(s.state.board).toEqual(['#######', '#     #', '# @$ .#', '#     #', '#######']);

      expect((await act(p, s.sessionId, { action: 'steps', steps: 'LL' })).body.message).toMatch(/Step 2 \(L\) walks into a wall/);
      expect((await act(p, s.sessionId, { action: 'steps', steps: 'X' })).status).toBe(400);
      const walked = await act(p, s.sessionId, { action: 'steps', steps: 'u' });
      expect(walked.body.state).toMatchObject({ steps: 1, board: ['#######', '# @   #', '#  $ .#', '#     #', '#######'] });
      expect((await act(p, s.sessionId, { action: 'restart' })).body.state.steps).toBe(0);
    });

    it('solves all six levels in order and wins; outsiders cannot play', async () => {
      const p = await signUp(app, { name: 'Puzzle Master' });
      const id = ((await send(p.agent, 'post', '/games/puzzle/sessions', { mode: 'practice' })).body as Session).sessionId;
      const outsider = await signUp(app, { name: 'Puzzle Peeker' });
      expect((await act(outsider, id, { action: 'steps', steps: 'R' })).status).toBe(404);

      let s: Session | undefined;
      for (const [i, steps] of SOLUTIONS.entries()) {
        s = (await act(p, id, { action: 'steps', steps })).body;
        expect(s!.state.solved).toHaveLength(i + 1);
        expect(s!.state.solved[i]).toMatchObject({ level: i + 1, steps: steps.length, pushes: steps.replace(/[a-z]/g, '').length });
      }
      expect(s!.status).toBe('finished');
      expect(s!.state.result).toEqual({ outcomes: { [p.userId]: 'win' }, reason: 'all-levels-solved' });
      expect((await p.agent.get(`${API}/games/sessions/${id}/result`)).body.outcome).toBe('win');
      expect((await act(p, id, { action: 'steps', steps: 'R' })).status).toBe(409);
    });
  });
});
