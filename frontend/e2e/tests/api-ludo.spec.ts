/**
 * G05 Ludo on the API-mode production build, with the backend mocked in the
 * browser (page.route). No network, no credentials, no hosted API.
 *
 * Independent browser contexts (separately signed-in accounts u1–u4) share
 * one in-memory mock, so an action in one page reaches the others only by
 * their own HTTP polling. Every board the mock returns is a view the real
 * backend Ludo engine produced (web/tests/fixtures/ludo-engine.json,
 * generated read-only from backend/api/src/games/engines/ludo.engine.ts with
 * the dice scripted through the engine's `random` argument). The mock
 * replays those recorded runs: it accepts only the next recorded action from
 * the account at the colour to move, checks expectedSeq like backend
 * play.service.ts (409 NOT_ALLOWED_IN_STATE / 409 CONFLICT) and answers 400
 * for anything else. Lobby, start, seats, clocks, `out` and results are a
 * simulated lifecycle built the way games.service.ts and play.service.ts
 * build them (seats are dealt in join order here; the backend shuffles).
 * This is a controlled fixture, not a game server, and not a hosted
 * multiplayer acceptance test.
 *
 * Screenshots (local evidence, gitignored): e2e/visual/out/g05-ludo/.
 */
import { expect, test, type Browser, type Page, type Route } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectDialogCentred } from './support/dialog-centring';
import ludoFixture from '../../web/tests/fixtures/ludo-engine.json';

const OUT = resolve(__dirname, '..', 'visual', 'out', 'g05-ludo');
mkdirSync(OUT, { recursive: true });

type LudoMove = { action: 'roll' } | { action: 'move'; token: number };
type Step = { seat: string; kind: 'move' | 'resign'; move?: LudoMove; roll?: number };
type View = { turn: string | null; colours: string[]; dice: number | null; tokens: Record<string, number[]>; outColours: string[] } & Record<string, unknown>;
type Run = { name: string; seats: string[]; steps: Step[]; views: View[]; firstView?: number; result: { outcomes: Record<string, string>; reason: string } | null };
const RUNS = Object.fromEntries((ludoFixture.runs as unknown as Run[]).map((r) => [r.name, r]));
const TWO = RUNS['two-player']!;
const THREE = RUNS['three-player']!;
const FOUR = RUNS['four-player']!;
const HOME = RUNS['home-run']!;
const USERS: Record<string, string> = { u1: 'Ada Lovelace', u2: 'Grace Hopper', u3: 'Lin Wei', u4: 'Kwame Mensah' };
const ORDER = ['red', 'green', 'yellow', 'blue'];

const bare = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) });
const ok = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const fail = (status: number, code: string, message: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, message, error: { code } }) });

interface Game {
  id: string;
  run: Run;
  /** Steps of the run applied so far (the view shown is views[ply − firstView]). */
  ply: number;
  seq: number;
  status: 'waiting' | 'active' | 'finished' | 'cancelled';
  seats: Record<string, string> | null;
  players: string[];
  practice: boolean;
  out: Record<string, 'loss'>;
  result: { outcomes: Record<string, string>; reason: string } | null;
}
interface Shared {
  games: Map<string, Game>;
  writes: { user: string; key: string; body: unknown }[];
  catalogue: string;
}
const newShared = (games: Game[] = [], catalogue = 'available'): Shared => ({ games: new Map(games.map((g) => [g.id, g])), writes: [], catalogue });

const viewAt = (g: Game) => g.run.views[g.ply - (g.run.firstView ?? 0)]!;
const lastPly = (g: Game) => (g.run.firstView ?? 0) + g.run.views.length - 1;
const runFor = (n: number) => (n === 2 ? TWO : n === 3 ? THREE : FOUR);

function wire(g: Game, viewer: string) {
  // The backend doesn't promise any player order; send them newest first so nothing can rely on join order.
  const players = [...g.players].reverse().map((p) => ({ playerId: p, displayName: USERS[p] ?? p }));
  if (g.status === 'waiting' || g.status === 'cancelled' || !g.seats) return { sessionId: g.id, gameId: 'ludo', status: g.status, players };
  const view = viewAt(g);
  return {
    sessionId: g.id,
    gameId: 'ludo',
    status: g.status,
    players,
    state: {
      ...view,
      seats: g.seats,
      toMove: g.status === 'active' && view.turn ? [view.turn] : [],
      yourSeats: ORDER.filter((s) => g.seats![s] === viewer),
      ...(Object.keys(g.out).length ? { out: g.out } : {}),
      clocksMs: g.practice ? null : Object.fromEntries(Object.keys(g.seats).map((s) => [s, 300_000])),
      ...(g.practice ? {} : { incrementMs: 5000 }),
      drawOfferBy: null,
      seq: g.seq,
      ...(g.result ? { result: g.result } : {}),
    },
  };
}

function activate(g: Game) {
  g.run = runFor(g.players.length);
  g.seats = Object.fromEntries(g.run.seats.map((s, i) => [s, g.players[i]!]));
  g.status = 'active';
}

function finishIfOver(g: Game) {
  if (g.ply === lastPly(g) && g.run.result) {
    g.status = 'finished';
    const outcomes: Record<string, string> = {};
    for (const [seat, o] of Object.entries(g.run.result.outcomes)) outcomes[g.seats![seat]!] = g.out[seat] ?? o;
    g.result = { outcomes, reason: g.run.result.reason };
  }
}

const sameMove = (a: LudoMove, b: LudoMove) => a.action === b.action && (a.action === 'roll' || (b.action === 'move' && a.token === b.token));

/** Signs `page`'s context in as `user` and answers its API calls from the shared mock. */
async function mockBackend(page: Page, shared: Shared, user: string) {
  await page.context().addCookies([{ name: 'grooveli_session', value: `mock-${user}`, url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    const body = req.method() === 'GET' ? null : (req.postDataJSON() as Record<string, unknown> | null);
    if (req.method() !== 'GET') shared.writes.push({ user, key, body });
    if (key === 'GET /health') return route.fulfill(ok({ status: 'ok' }));
    if (key === 'GET /auth/session') return route.fulfill(ok({ user: { id: user, displayName: USERS[user], email: `${user}@example.test`, emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
    if (key === 'GET /games')
      return route.fulfill(
        bare({
          games: [
            { id: 'chess', availability: 'available' },
            { id: 'checkers', availability: 'available' },
            { id: 'ludo', availability: shared.catalogue, ...(shared.catalogue === 'maintenance' ? { message: 'Ludo is being tuned up. Back shortly.' } : {}) },
            { id: 'pool', availability: 'coming-soon' },
            { id: 'puzzle', availability: 'available' },
          ],
        }),
      );
    if (key === 'GET /games/invitations') return route.fulfill(bare({ invitations: [] }));
    if (key === 'GET /games/sessions') {
      const statuses = (url.searchParams.get('status') ?? '').split(',');
      return route.fulfill(bare({ sessions: [...shared.games.values()].filter((g) => g.players.includes(user) && statuses.includes(g.status)).map((g) => wire(g, user)) }));
    }
    if (key === 'POST /games/ludo/sessions' && (body as { mode?: string })?.mode === 'practice') {
      const g: Game = { id: `sess-${shared.games.size + 1}`, run: FOUR, ply: 0, seq: 0, status: 'active', seats: Object.fromEntries(ORDER.map((c) => [c, user])), players: [user], practice: true, out: {}, result: null };
      shared.games.set(g.id, g);
      return route.fulfill(bare(wire(g, user), 201));
    }
    if (key === 'POST /games/ludo/matchmaking') {
      // Oldest matchmaking table with room and without the caller (games.service.ts matchmake); four players start it.
      const lobby = [...shared.games.values()].find((g) => g.status === 'waiting' && g.players.length < 4 && !g.players.includes(user));
      if (lobby) {
        lobby.players.push(user);
        if (lobby.players.length === 4) activate(lobby);
        return route.fulfill(bare(wire(lobby, user)));
      }
      const g: Game = { id: `sess-${shared.games.size + 1}`, run: TWO, ply: 0, seq: 0, status: 'waiting', seats: null, players: [user], practice: false, out: {}, result: null };
      shared.games.set(g.id, g);
      return route.fulfill(bare(wire(g, user), 201));
    }
    const m = /^(GET|POST) \/games\/sessions\/([\w-]+)(?:\/(moves|leave|resign|start|draw))?$/.exec(key);
    const g = m ? shared.games.get(m[2]!) : undefined;
    if (!m || !g || !g.players.includes(user)) return route.fulfill(fail(404, 'NOT_FOUND', 'Game session not found'));
    const action = m[3];
    if (!action && m[1] === 'GET') return route.fulfill(bare(wire(g, user)));
    if (action === 'start') {
      if (g.status !== 'waiting') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This game has already started'));
      if (g.players.length < 2) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This game needs at least 2 players'));
      activate(g);
      return route.fulfill(bare(wire(g, user)));
    }
    if (action === 'leave') {
      if (g.status !== 'waiting') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This game has started: resign instead'));
      g.players = g.players.filter((p) => p !== user);
      if (!g.players.length) g.status = 'cancelled';
      return route.fulfill(bare({ sessionId: g.id, status: g.players.length ? 'left' : 'cancelled' }));
    }
    if (action === 'draw') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', "Draws can't be offered in this game"));
    if (g.status !== 'active') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', g.status === 'finished' ? 'This game is over' : 'This game has not started'));
    const mine = Object.keys(g.seats!).filter((s) => g.seats![s] === user && !g.out[s]);
    if (!mine.length && !g.practice) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', "You're out of this game"));
    const step = g.run.steps[g.ply];
    if (action === 'resign') {
      if (g.practice) {
        g.status = 'finished';
        g.seq++;
        g.result = { outcomes: { [user]: 'draw' }, reason: 'resigned' };
        return route.fulfill(bare(wire(g, user)));
      }
      if (step?.kind === 'resign' && mine.includes(step.seat)) {
        g.ply++;
        g.seq++;
        g.out[step.seat] = 'loss';
        finishIfOver(g);
        return route.fulfill(bare(wire(g, user)));
      }
      return route.fulfill(fail(400, 'VALIDATION_FAILED', 'This scripted fixture only accepts the recorded actions'));
    }
    if (action === 'moves') {
      const { move, expectedSeq } = body as { move: LudoMove; expectedSeq: number };
      const turn = viewAt(g).turn;
      if (!turn || g.seats![turn] !== user) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', "It isn't your turn"));
      if (expectedSeq !== g.seq) return route.fulfill(fail(409, 'CONFLICT', `Out of date: the game is at action ${g.seq}. Reload and try again.`));
      if (!step || step.kind !== 'move' || step.seat !== turn || !sameMove(move, step.move!) || g.ply >= lastPly(g)) return route.fulfill(fail(400, 'VALIDATION_FAILED', 'This scripted fixture only accepts the recorded actions'));
      g.ply++;
      g.seq++;
      finishIfOver(g);
      return route.fulfill(bare(wire(g, user)));
    }
    return route.fulfill(fail(404, 'NOT_FOUND', 'Not found'));
  });
}

async function signedInPage(browser: Browser, shared: Shared, user: string, watch?: { sockets: string[]; city: string[] }): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: 'http://localhost:3100', viewport: { width: 1366, height: 860 } });
  const page = await ctx.newPage();
  if (watch) {
    page.on('websocket', (ws) => watch.sockets.push(ws.url()));
    page.on('request', (r) => /three|\/city\//i.test(r.url()) && watch.city.push(r.url()));
  }
  await mockBackend(page, shared, user);
  return page;
}

const shot = (page: Page, name: string, project: string) => page.screenshot({ path: resolve(OUT, `${name}-${project}.png`), fullPage: true });
const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
/** Waits until the page has no action in flight. */
const settled = (page: Page) => expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
const preset = (id: string, run: Run, ply: number, o: Partial<Game> = {}): Game => ({ id, run, ply, seq: ply, status: 'active', seats: { red: 'u1', yellow: 'u2' }, players: ['u1', 'u2'], practice: false, out: {}, result: null, ...o });

/**
 * Plays recorded steps [from, to) of a game: each by the page of the account at the step's colour,
 * after that page has seen (by its own polling) that it is its turn.
 */
async function play(shared: Shared, id: string, pages: Record<string, Page>, to: number, via: 'picker' | 'board' = 'picker') {
  const g = shared.games.get(id)!;
  while (g.ply < to) {
    const step = g.run.steps[g.ply]!;
    const page = pages[g.seats![step.seat]!]!;
    const at = g.ply;
    if (step.kind === 'resign') {
      await page.getByRole('button', { name: 'Resign' }).click();
      await page.getByTestId('confirm-resign').click();
    } else if (step.move!.action === 'roll') {
      await expect(page.getByTestId('roll-dice')).toBeEnabled({ timeout: 15_000 });
      await page.getByTestId('roll-dice').click();
    } else if (via === 'board') {
      const tok = page.locator(`button[data-token="${step.seat}-${step.move!.token}"]`);
      await expect(tok).toBeEnabled({ timeout: 15_000 });
      await tok.click();
      await tok.click();
    } else {
      const btn = page.getByTestId(`move-token-${step.move!.token}`);
      await expect(btn).toBeEnabled({ timeout: 15_000 });
      await btn.click();
    }
    await expect.poll(() => g.ply, { timeout: 15_000 }).toBe(at + 1);
    await settled(page);
  }
}

test.describe.configure({ mode: 'serial' });

test('Ludo: two accounts find a table, start it, and every roll and move syncs over HTTP; only the colour to move can act', async ({ browser }, info) => {
  const shared = newShared();
  const watch = { sockets: [] as string[], city: [] as string[] };
  const a = await signedInPage(browser, shared, 'u1', watch);
  const b = await signedInPage(browser, shared, 'u2', watch);

  await a.goto('/games/ludo');
  await expect(a.getByRole('heading', { name: 'Ludo', level: 1 })).toBeVisible();
  await expect(a.getByTestId('find-opponent')).toBeEnabled({ timeout: 30_000 });
  await shot(a, 'ludo-entry', info.project.name);
  await a.getByTestId('find-opponent').dblclick();
  await expect(a).toHaveURL(/\/games\/ludo\/play\/sess-1$/);
  await expect(a.getByTestId('lobby-count')).toContainText('1 player has joined', { timeout: 30_000 });
  await expect(a.getByTestId('start-game')).toHaveCount(0);
  expect(shared.writes.filter((w) => w.key === 'POST /games/ludo/matchmaking')).toHaveLength(1);

  // u2 joins the same table; it stays waiting (a Ludo table seats four).
  await b.goto('/games/ludo');
  await expect(b.getByTestId('find-opponent')).toBeEnabled({ timeout: 30_000 });
  await b.getByTestId('find-opponent').click();
  await expect(b).toHaveURL(/\/games\/ludo\/play\/sess-1$/);
  await expect(b.getByTestId('lobby-count')).toContainText('2 players have joined', { timeout: 30_000 });

  // u1 sees the second player by polling and starts the game.
  await expect(a.getByTestId('lobby-count')).toContainText('2 players have joined', { timeout: 15_000 });
  await expect(a.getByTestId('start-game')).toHaveText('Start now with 2 players');
  await shot(a, 'ludo-waiting', info.project.name);
  await a.getByTestId('start-game').click();
  await expect(a.getByTestId('ludo-board')).toBeVisible({ timeout: 15_000 });
  await expect(a.getByTestId('turn-status')).toHaveText(/Your turn \(Red\): roll the dice/);
  await expect(b.getByTestId('ludo-board')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText('The game has started.')).toBeVisible();
  await expect(b.getByTestId('turn-status')).toHaveText(/Ada Lovelace \(Red\) is playing/);

  // u2 can't act for red: no die, no token buttons, nothing sent.
  await expect(b.getByTestId('roll-dice')).toHaveCount(0);
  await expect(b.locator('button[data-token]')).toHaveCount(0);
  const writesBefore = shared.writes.length;

  // Red rolls 3: nothing can move, the server passes the turn; u2 sees it by polling.
  await play(shared, 'sess-1', { u1: a, u2: b }, 1);
  expect(shared.writes.length).toBe(writesBefore + 1);
  await expect(b.getByText(/Ada Lovelace \(Red\) rolled 3, but no token could move, so the turn passed\./).first()).toBeVisible({ timeout: 15_000 });
  await expect(b.getByTestId('roll-dice')).toBeEnabled({ timeout: 15_000 });
  await expect(a.getByTestId('roll-dice')).toHaveCount(0);

  // Yellow rolls 6, brings a token out on the board (select, then move), rolls again and moves on.
  await b.getByTestId('roll-dice').click();
  await settled(b);
  await expect(b.getByTestId('ludo-die')).toHaveAttribute('data-value', '6');
  await shot(b, 'ludo-dice-result', info.project.name);
  await play(shared, 'sess-1', { u1: a, u2: b }, 5, 'board');
  await expect(a.getByText(/Grace Hopper \(Yellow\) rolled 4 and moved token 1 forward 4 squares\./).first()).toBeVisible({ timeout: 15_000 });

  // Red: two 6s bring two tokens onto the start square, a third 6 ends the turn.
  await play(shared, 'sess-1', { u1: a, u2: b }, 10);
  await expect(a.getByText(/You rolled a third 6 in a row, so the turn ended\./).first()).toBeVisible();
  await expect(b.getByTestId('roll-dice')).toBeEnabled({ timeout: 15_000 });
  await play(shared, 'sess-1', { u1: a, u2: b }, 12);

  // Red rolls 5: both tokens on the shared start square may move. Select one on the board.
  await play(shared, 'sess-1', { u1: a, u2: b }, 13);
  await expect(a.locator('button[data-token="red-0"]')).toHaveAttribute('aria-label', /sharing its square with 1 other token/);
  await a.locator('button[data-token="red-1"]').click();
  await expect(a.locator('button[data-token="red-1"]')).toHaveAttribute('aria-pressed', 'true');
  await shot(a, 'ludo-token-selection', info.project.name);
  await a.locator('button[data-token="red-1"]').click();
  await settled(a);
  await play(shared, 'sess-1', { u1: a, u2: b }, TWO.steps.length);
  await expect(a.getByTestId('turn-status')).toHaveText(/Your turn \(Red\)/, { timeout: 15_000 });
  await expect(a.getByTestId('clock-red')).toBeVisible();
  await shot(a, 'ludo-two-player', info.project.name);

  const moves = shared.writes.filter((w) => w.key === 'POST /games/sessions/sess-1/moves');
  expect(moves).toHaveLength(TWO.steps.length);
  moves.forEach((w, i) => {
    expect(w.body).toEqual({ move: TWO.steps[i]!.move, expectedSeq: i });
    expect(w.user).toBe(TWO.steps[i]!.seat === 'red' ? 'u1' : 'u2'); // nobody ever sent an action for a colour they don't hold
  });
  expect(watch.sockets).toEqual([]);
  expect(watch.city).toEqual([]);
  await a.context().close();
  await b.context().close();
});

test('Ludo: four accounts fill a table that starts by itself; safe-square sharing and a capture sync to everyone', async ({ browser }, info) => {
  const shared = newShared();
  const pages: Record<string, Page> = {};
  for (const u of ['u1', 'u2', 'u3', 'u4']) {
    const p = await signedInPage(browser, shared, u);
    pages[u] = p;
    await p.goto('/games/ludo');
    await expect(p.getByTestId('find-opponent')).toBeEnabled({ timeout: 30_000 });
    await p.getByTestId('find-opponent').click();
    await expect(p).toHaveURL(/\/games\/ludo\/play\/sess-1$/);
    if (u !== 'u4') await expect(p.getByTestId('waiting-lobby')).toBeVisible({ timeout: 30_000 });
  }
  expect(shared.writes.filter((w) => w.key.endsWith('/start'))).toHaveLength(0); // nobody pressed Start
  for (const p of Object.values(pages)) await expect(p.getByTestId('ludo-board')).toBeVisible({ timeout: 15_000 });
  await expect(pages.u4!.getByTestId('player-blue')).toContainText('Blue · you');
  await expect(pages.u1!.getByTestId('turn-status')).toHaveText(/Your turn \(Red\)/);

  // Up to red sharing green's safe start square (no capture there).
  const share = FOUR.views.findIndex((v) => (v.squares as Record<string, (number | null)[]>).red![0] === 13 && v.turn === 'green');
  await play(shared, 'sess-1', pages, share);
  await expect(pages.u2!.getByText(/Ada Lovelace \(Red\) rolled 2 and moved token 1 forward 2 squares onto a safe square\./).first()).toBeVisible({ timeout: 15_000 });
  await expect(pages.u2!.locator('[data-token="green-1"]')).toHaveClass(/is-sharing/);
  await shot(pages.u2!, 'ludo-shared-square', info.project.name);

  // On to red's capture of green token 1, and red's extra roll.
  const capture = FOUR.views.findIndex((v) => !!(v.last as { captured?: unknown } | null)?.captured);
  await play(shared, 'sess-1', pages, capture);
  await expect(pages.u2!.getByText(/sending Green token 1 back to the yard/).first()).toBeVisible({ timeout: 15_000 });
  await expect(pages.u1!.getByTestId('roll-dice')).toBeEnabled({ timeout: 15_000 });
  await shot(pages.u1!, 'ludo-four-player-desktop', info.project.name);
  for (const p of Object.values(pages)) await p.context().close();
});

test('Ludo: three players start early; one resigns and the rest play on until the last player standing wins', async ({ browser }, info) => {
  const shared = newShared();
  const pages: Record<string, Page> = {};
  for (const u of ['u1', 'u2', 'u3']) {
    const p = await signedInPage(browser, shared, u);
    pages[u] = p;
    await p.goto('/games/ludo');
    await expect(p.getByTestId('find-opponent')).toBeEnabled({ timeout: 30_000 });
    await p.getByTestId('find-opponent').click();
    await expect(p.getByTestId('waiting-lobby')).toBeVisible({ timeout: 30_000 });
  }
  // Any player at a matchmaking table may start it: here the last to join.
  await expect(pages.u3!.getByTestId('start-game')).toHaveText('Start now with 3 players', { timeout: 15_000 });
  await pages.u3!.getByTestId('start-game').click();
  for (const p of Object.values(pages)) await expect(p.getByTestId('ludo-board')).toBeVisible({ timeout: 15_000 });
  await expect(pages.u1!.locator('[data-yard="blue"]')).toHaveClass(/is-unused/);

  const resignAt = THREE.steps.findIndex((s) => s.kind === 'resign');
  await play(shared, 'sess-1', pages, resignAt);
  await shot(pages.u1!, 'ludo-three-player', info.project.name);

  // Green (u2) resigns: confirm dialog, centred; green is out and the others carry on.
  await pages.u2!.getByRole('button', { name: 'Resign' }).click();
  const dialog = pages.u2!.getByRole('dialog', { name: 'Resign this game?' });
  await expect(dialog).toContainText('You are out of this game; the other players carry on without you.');
  await expectDialogCentred(pages.u2!, dialog);
  await shot(pages.u2!, 'ludo-resign-dialog', info.project.name);
  await pages.u2!.getByTestId('confirm-resign').click();
  await expect(pages.u2!.getByText('You are out of this game. You can keep watching while the others play on.')).toBeVisible({ timeout: 15_000 });
  await expect(pages.u2!.getByRole('button', { name: 'Resign' })).toHaveCount(0);
  await expect(pages.u1!.getByTestId('player-green')).toContainText('Out', { timeout: 15_000 });
  await expect(pages.u1!.locator('[data-token^="green-"]')).toHaveCount(0);

  // Red and yellow play on; then yellow resigns and red is the last player standing.
  await play(shared, 'sess-1', pages, THREE.steps.length);
  await expect(pages.u1!.getByTestId('match-result')).toContainText('You won', { timeout: 15_000 });
  await expect(pages.u1!.getByTestId('match-result')).toContainText('you were the last player standing');
  await expect(pages.u2!.getByTestId('match-result')).toContainText('You were out of this game', { timeout: 15_000 });
  await expect(pages.u3!.getByTestId('match-result')).toContainText('You were out of this game', { timeout: 15_000 });
  for (const p of Object.values(pages)) await p.context().close();
});

test('Ludo: the home column, the last token home and the final result; maintenance switch', async ({ browser }, info) => {
  const shared = newShared([preset('home', HOME, HOME.firstView!)]);
  const a = await signedInPage(browser, shared, 'u1');
  const b = await signedInPage(browser, shared, 'u2');
  await a.goto('/games/ludo/play/home');
  await b.goto('/games/ludo/play/home');
  await expect(a.getByTestId('ludo-board')).toBeVisible({ timeout: 30_000 });
  await expect(a.locator('[data-place="home"]').first()).toBeVisible();
  await shot(a, 'ludo-home-column', info.project.name);
  await play(shared, 'home', { u1: a, u2: b }, HOME.firstView! + HOME.views.length - 1);
  await expect(a.getByTestId('match-result')).toContainText('You won', { timeout: 15_000 });
  await expect(a.getByTestId('match-result')).toContainText('You brought all four tokens home first.');
  await expect(b.getByTestId('match-result')).toContainText('You lost', { timeout: 15_000 });
  await expect(a.getByTestId('player-red')).toContainText('4 of 4 home');
  await shot(a, 'ludo-result', info.project.name);

  shared.catalogue = 'maintenance';
  await a.goto('/games/ludo');
  await expect(a.getByText('Down for maintenance.')).toBeVisible({ timeout: 30_000 });
  await expect(a.getByText('Ludo is being tuned up. Back shortly.')).toBeVisible();
  await expect(a.getByTestId('find-opponent')).toHaveCount(0);
  await shot(a, 'ludo-unavailable', info.project.name);
  await a.context().close();
  await b.context().close();
});

test('Ludo practice fits a phone: large die and token buttons, no horizontal scrolling @mobile', async ({ page }, info) => {
  const shared = newShared();
  await mockBackend(page, shared, 'u1');
  await page.goto('/games/ludo');
  await expect(page.getByTestId('start-practice')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('start-practice').click();
  await expect(page.getByTestId('ludo-board')).toBeVisible({ timeout: 30_000 });
  expect(await noHorizontalOverflow(page)).toBe(true);
  const roll = page.getByTestId('roll-dice');
  await expect(roll).toHaveText('Roll for Red');
  expect((await roll.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await roll.click();
  await settled(page);
  await expect(page.getByTestId('move-token-0')).toBeEnabled();
  expect((await page.getByTestId('move-token-0').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId('token-picker').scrollIntoViewIfNeeded();
  await shot(page, 'ludo-mobile', info.project.name);
  await page.getByTestId('move-token-0').click();
  await settled(page);
  expect(shared.writes.filter((w) => w.key.endsWith('/moves')).map((w) => w.body)).toEqual([
    { move: { action: 'roll' }, expectedSeq: 0 },
    { move: { action: 'move', token: 0 }, expectedSeq: 1 },
  ]);
  expect(await noHorizontalOverflow(page)).toBe(true);
});
