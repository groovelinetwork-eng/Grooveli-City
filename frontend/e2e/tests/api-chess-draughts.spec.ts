/**
 * G04 Chess and International Draughts on the API-mode production build,
 * with the backend mocked in the browser (page.route). No network, no
 * credentials, no hosted API.
 *
 * Two independent browser contexts (two signed-in accounts, u1 and u2) share
 * one in-memory mock, so a move made in one page reaches the other only by
 * that page's own HTTP polling. Every position the mock returns is a view the
 * real backend engines produced (web/tests/fixtures/chess-engine.json and
 * draughts-engine.json, generated read-only from backend/api/src/games/engines).
 * The mock replays those recorded runs: it accepts only the next recorded
 * move, checks turn ownership and expectedSeq like backend play.service.ts
 * (409 NOT_ALLOWED_IN_STATE / 409 CONFLICT) and answers 400 for anything
 * else. It is a controlled fixture, not a game server, and this is not a
 * real multiplayer acceptance test.
 *
 * Screenshots (local evidence, gitignored): e2e/visual/out/g04-chess-draughts/.
 */
import { expect, test, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { expectDialogCentred as expectCentred } from './support/dialog-centring';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import chessFixture from '../../web/tests/fixtures/chess-engine.json';
import draughtsFixture from '../../web/tests/fixtures/draughts-engine.json';

const OUT = resolve(__dirname, '..', 'visual', 'out', 'g04-chess-draughts');
mkdirSync(OUT, { recursive: true });

type Move = { from: string | number; to: string | number; promotion?: string; takes?: number[] };
type Run = { name: string; moves: Move[]; views: Record<string, unknown>[]; firstView?: number; result: { outcomes: Record<string, string>; reason: string } | null };
const CHESS = Object.fromEntries((chessFixture.runs as unknown as Run[]).map((r) => [r.name, r]));
const DRAUGHTS = Object.fromEntries((draughtsFixture.runs as unknown as Run[]).map((r) => [r.name, r]));
const USERS: Record<string, string> = { u1: 'Ada Lovelace', u2: 'Grace Hopper' };

const bare = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) });
const ok = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const fail = (status: number, code: string, message: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, message, error: { code } }) });

interface Game {
  id: string;
  gameId: 'chess' | 'checkers';
  run: Run;
  ply: number;
  seq: number;
  status: 'waiting' | 'active' | 'finished' | 'cancelled';
  seats: { w: string; b: string } | null;
  players: string[];
  practice: boolean;
  drawOfferBy: string | null;
  result: { outcomes: Record<string, string>; reason: string } | null;
}
interface Shared {
  games: Map<string, Game>;
  writes: { user: string; key: string; body: unknown }[];
}
const newShared = (games: Game[] = []): Shared => ({ games: new Map(games.map((g) => [g.id, g])), writes: [] });

const viewAt = (g: Game) => g.run.views[g.ply - (g.run.firstView ?? 0)]!;
const lastPly = (g: Game) => (g.run.firstView ?? 0) + g.run.views.length - 1;

function wire(g: Game, viewer: string) {
  const players = g.players.map((p) => ({ playerId: p, displayName: USERS[p] ?? p }));
  if (g.status === 'waiting' || g.status === 'cancelled' || !g.seats) return { sessionId: g.id, gameId: g.gameId, status: g.status, players };
  const view = viewAt(g) as { turn: string };
  return {
    sessionId: g.id,
    gameId: g.gameId,
    status: g.status,
    players,
    state: {
      ...view,
      seats: g.seats,
      toMove: g.status === 'active' ? [view.turn] : [],
      yourSeats: (['w', 'b'] as const).filter((s) => g.seats![s] === viewer),
      clocksMs: g.practice ? null : { w: 600_000, b: 600_000 },
      ...(g.practice ? {} : { incrementMs: 0 }),
      drawOfferBy: g.drawOfferBy,
      seq: g.seq,
      ...(g.result ? { result: g.result } : {}),
    },
  };
}

function finishFromEngine(g: Game) {
  if (g.ply === lastPly(g) && g.run.result) {
    g.status = 'finished';
    const outcomes: Record<string, string> = {};
    for (const [seat, o] of Object.entries(g.run.result.outcomes)) outcomes[g.seats![seat as 'w' | 'b']] = o;
    g.result = { outcomes, reason: g.run.result.reason };
  }
}

const sameMove = (a: Move, b: Move) =>
  String(a.from) === String(b.from) && String(a.to) === String(b.to) && (a.promotion ?? '') === (b.promotion ?? '') && (!a.takes || [...a.takes].sort().join() === [...(b.takes ?? [])].sort().join());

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
            { id: 'ludo', availability: 'coming-soon' },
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
    const mm = /^POST \/games\/(chess|checkers)\/(matchmaking|sessions)$/.exec(key);
    if (mm) {
      const gameId = mm[1] as 'chess' | 'checkers';
      const run = (gameId === 'chess' ? CHESS : DRAUGHTS).opening!;
      if (mm[2] === 'sessions' && (body as { mode?: string })?.mode === 'practice') {
        const g: Game = { id: `sess-${shared.games.size + 1}`, gameId, run, ply: 0, seq: 0, status: 'active', seats: { w: user, b: user }, players: [user], practice: true, drawOfferBy: null, result: null };
        shared.games.set(g.id, g);
        return route.fulfill(bare(wire(g, user), 201));
      }
      // Matchmaking: join the oldest waiting lobby of someone else, or open one (backend games.service.ts).
      const lobby = [...shared.games.values()].find((g) => g.gameId === gameId && g.status === 'waiting' && !g.players.includes(user));
      if (lobby) {
        lobby.players.push(user);
        lobby.status = 'active';
        lobby.seats = { w: lobby.players[0]!, b: user }; // the backend draws colours at random; fixed here for repeatable runs
        return route.fulfill(bare(wire(lobby, user)));
      }
      const g: Game = { id: `sess-${shared.games.size + 1}`, gameId, run, ply: 0, seq: 0, status: 'waiting', seats: null, players: [user], practice: false, drawOfferBy: null, result: null };
      shared.games.set(g.id, g);
      return route.fulfill(bare(wire(g, user), 201));
    }
    const m = /^(GET|POST) \/games\/sessions\/([\w-]+)(?:\/(moves|leave|resign|draw))?$/.exec(key);
    const g = m ? shared.games.get(m[2]!) : undefined;
    if (!m || !g || !g.players.includes(user)) return route.fulfill(fail(404, 'NOT_FOUND', 'Not found'));
    const action = m[3];
    if (!action && m[1] === 'GET') return route.fulfill(bare(wire(g, user)));
    if (action === 'leave') {
      if (g.status !== 'waiting') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'The game has started; resign instead'));
      g.status = 'cancelled';
      return route.fulfill(bare({ sessionId: g.id, status: 'cancelled' }));
    }
    if (g.status !== 'active') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This game is not in play'));
    const turn = (viewAt(g) as { turn: 'w' | 'b' }).turn;
    if (action === 'resign') {
      g.status = 'finished';
      g.seq++;
      g.result = g.practice ? { outcomes: {}, reason: 'resigned' } : { outcomes: Object.fromEntries(g.players.map((p) => [p, p === user ? 'loss' : 'win'])), reason: 'resignation' };
      return route.fulfill(bare(wire(g, user)));
    }
    if (action === 'draw') {
      if (g.practice) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'Practice games have no draws'));
      g.drawOfferBy = user;
      g.seq++;
      return route.fulfill(bare(wire(g, user)));
    }
    if (action === 'moves') {
      const { move, expectedSeq } = body as { move: Move; expectedSeq: number };
      if (g.seats![turn] !== user) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', "It isn't your turn"));
      if (expectedSeq !== g.seq) return route.fulfill(fail(409, 'CONFLICT', `Out of date: the game is at action ${g.seq}. Reload and try again.`));
      const next = g.run.moves[g.ply];
      if (!next || g.ply >= lastPly(g) || !sameMove(move, next)) return route.fulfill(fail(400, 'VALIDATION_FAILED', 'This scripted fixture only accepts the recorded moves'));
      g.ply++;
      g.seq++;
      g.drawOfferBy = null;
      finishFromEngine(g);
      return route.fulfill(bare(wire(g, user)));
    }
    return route.fulfill(fail(404, 'NOT_FOUND', 'Not found'));
  });
}

async function signedInPage(browser: Browser, shared: Shared, user: string, base: BrowserContext | null, viewport?: { width: number; height: number }): Promise<Page> {
  const ctx = base ?? (await browser.newContext({ baseURL: 'http://localhost:3100', ...(viewport ? { viewport } : {}) }));
  const page = await ctx.newPage();
  await mockBackend(page, shared, user);
  return page;
}

const square = (page: Page, s: string | number) => page.locator(`[data-square="${s}"]`);
const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: resolve(OUT, `${name}-${project}.png`), fullPage: true });
/** Waits until the page has no move in flight. */
const settled = (page: Page) => expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

const preset = (id: string, gameId: 'chess' | 'checkers', run: Run, ply: number, o: Partial<Game> = {}): Game => ({
  id,
  gameId,
  run,
  ply,
  seq: ply,
  status: 'active',
  seats: { w: 'u1', b: 'u2' },
  players: ['u1', 'u2'],
  practice: false,
  drawOfferBy: null,
  result: null,
  ...o,
});

test.describe.configure({ mode: 'serial' });

test('Chess: two accounts find each other, moves sync both ways, and only the seat to move can act', async ({ browser }, info) => {
  const shared = newShared();
  const a = await signedInPage(browser, shared, 'u1', null);
  const b = await signedInPage(browser, shared, 'u2', null);

  // u1 opens matchmaking and waits.
  await a.goto('/games/chess');
  await expect(a.getByRole('heading', { name: 'Chess', level: 1 })).toBeVisible();
  await expect(a.getByTestId('find-opponent')).toBeEnabled({ timeout: 30_000 });
  await shot(a, 'chess-entry', info.project.name);
  await a.getByTestId('find-opponent').dblclick();
  await expect(a).toHaveURL(/\/games\/chess\/play\/sess-1$/);
  await expect(a.getByTestId('waiting-lobby')).toBeVisible({ timeout: 30_000 });
  expect(shared.writes.filter((w) => w.user === 'u1' && w.key === 'POST /games/chess/matchmaking')).toHaveLength(1);
  await shot(a, 'chess-waiting', info.project.name);

  // u2 is matched into the same lobby; the game starts by itself.
  await b.goto('/games/chess');
  await expect(b.getByTestId('find-opponent')).toBeEnabled({ timeout: 30_000 });
  await b.getByTestId('find-opponent').click();
  await expect(b).toHaveURL(/\/games\/chess\/play\/sess-1$/);
  await expect(b.getByTestId('chess-board')).toHaveAttribute('data-bottom', 'b', { timeout: 30_000 });
  await expect(b.getByTestId('turn-status')).toHaveText('Ada Lovelace to move (White)');

  // u1's lobby turns into the board by polling.
  await expect(a.getByTestId('chess-board')).toHaveAttribute('data-bottom', 'w', { timeout: 15_000 });
  await expect(a.getByText('Your opponent has joined.')).toBeVisible();
  await expect(a.getByTestId('turn-status')).toHaveText('Your move (White)');

  // u2 can't act for White.
  const before = shared.writes.length;
  await square(b, 'e2').click();
  await square(b, 'e4').click();
  await expect(square(b, 'e2')).toHaveAttribute('aria-pressed', 'false');
  expect(shared.writes.length).toBe(before);

  // u1 plays 1.e4; u2 sees it without reloading.
  await square(a, 'e2').click();
  await expect(square(a, 'e4')).toHaveAttribute('aria-label', 'e4, empty, legal move');
  await shot(a, 'chess-legal-moves', info.project.name);
  await square(a, 'e4').click();
  await settled(a);
  await expect(square(b, 'e4')).toHaveAttribute('aria-label', 'e4, White pawn, last move', { timeout: 15_000 });
  await expect(b.getByTestId('turn-status')).toHaveText('Your move (Black)');

  // u1 can't move again until Black has.
  const mid = shared.writes.length;
  await square(a, 'd2').click();
  await square(a, 'd4').click();
  expect(shared.writes.length).toBe(mid);

  // u2 replies 1...e5; u1 sees it.
  await square(b, 'e7').click();
  await square(b, 'e5').click();
  await settled(b);
  await expect(square(a, 'e5')).toHaveAttribute('aria-label', 'e5, Black pawn, last move', { timeout: 15_000 });
  await expect(a.getByTestId('move-history')).toContainText('e4');
  await expect(a.getByTestId('move-history')).toContainText('e5');
  await expect(a.getByTestId('clock-w')).toBeVisible();
  expect(shared.writes.filter((w) => w.key === 'POST /games/sessions/sess-1/moves').map((w) => [w.user, w.body])).toEqual([
    ['u1', { move: { from: 'e2', to: 'e4' }, expectedSeq: 0 }],
    ['u2', { move: { from: 'e7', to: 'e5' }, expectedSeq: 1 }],
  ]);
  await shot(a, 'chess-active-desktop', info.project.name);
  await a.context().close();
  await b.context().close();
});

test('Chess: promotion choice, check, resign confirmation and the final result; dialogs are centred', async ({ browser }, info) => {
  const shared = newShared([
    preset('promo', 'chess', CHESS.promotion!, 8, { practice: true, seats: { w: 'u1', b: 'u1' }, players: ['u1'] }),
    preset('check', 'chess', CHESS.check!, 3, { seats: { w: 'u2', b: 'u1' } }),
    preset('mate', 'chess', CHESS.checkmate!, 4, { seats: { w: 'u2', b: 'u1' }, status: 'finished', result: { outcomes: { u1: 'win', u2: 'loss' }, reason: 'checkmate' } }),
  ]);
  const page = await signedInPage(browser, shared, 'u1', null);

  await page.goto('/games/chess/play/promo');
  await expect(page.getByTestId('chess-board')).toBeVisible({ timeout: 30_000 });
  await square(page, 'b7').click();
  await square(page, 'a8').click();
  const promo = page.getByRole('dialog', { name: 'Promote your pawn' });
  await expectCentred(page, promo);
  await expect(promo.getByRole('button', { name: /Queen|Rook|Bishop|Knight/ })).toHaveCount(4);
  await shot(page, 'chess-promotion', info.project.name);
  await promo.getByTestId('promote-q').click();
  await settled(page);
  await expect(square(page, 'a8')).toHaveAttribute('aria-label', 'a8, White queen, last move');
  expect(shared.writes.at(-1)!.body).toEqual({ move: { from: 'b7', to: 'a8', promotion: 'q' }, expectedSeq: 8 });

  await page.goto('/games/chess/play/check');
  await expect(page.getByTestId('chess-check')).toHaveText("Check: Black's king is attacked.", { timeout: 30_000 });
  await expect(square(page, 'e8')).toHaveAttribute('aria-label', 'e8, Black king, in check');
  await shot(page, 'chess-check', info.project.name);
  await page.getByRole('button', { name: 'Resign' }).click();
  const resign = page.getByRole('dialog', { name: 'Resign this game?' });
  await expectCentred(page, resign);
  await shot(page, 'chess-resign-dialog', info.project.name);
  await resign.getByRole('button', { name: 'Keep playing' }).click();
  await expect(resign).toBeHidden();

  await page.goto('/games/chess/play/mate');
  await expect(page.getByTestId('match-result')).toContainText('You won', { timeout: 30_000 });
  await expect(page.getByTestId('match-result')).toContainText('Black won by checkmate.');
  await shot(page, 'chess-result', info.project.name);
  await page.context().close();
});

test('International Draughts: two accounts play the opening, compulsory capture, a capture-route choice, kings and the result', async ({ browser }, info) => {
  const amb = DRAUGHTS['ambiguous-paths']!;
  const shared = newShared([
    preset('d-open', 'checkers', DRAUGHTS.opening!, 0),
    preset('d-amb', 'checkers', amb, (amb.firstView ?? 0) + amb.views.length - 2),
    preset('d-king', 'checkers', DRAUGHTS['king-move']!, (DRAUGHTS['king-move']!.firstView ?? 0) + DRAUGHTS['king-move']!.views.length - 1),
    preset('d-fin', 'checkers', DRAUGHTS.finished!, (DRAUGHTS.finished!.firstView ?? 0) + DRAUGHTS.finished!.views.length - 1, { status: 'finished', result: { outcomes: { u1: 'win', u2: 'loss' }, reason: 'no-moves' } }),
  ]);
  const a = await signedInPage(browser, shared, 'u1', null);
  const b = await signedInPage(browser, shared, 'u2', null);

  await a.goto('/games/international-draughts');
  await expect(a.getByRole('heading', { name: 'International Draughts', level: 1 })).toBeVisible();
  await expect(a.getByText(/not American Checkers/)).toBeVisible();
  await expect(a.getByRole('link', { name: 'Continue' }).first()).toBeVisible({ timeout: 30_000 });
  await shot(a, 'draughts-entry', info.project.name);

  await a.goto('/games/international-draughts/play/d-open');
  await b.goto('/games/international-draughts/play/d-open');
  await expect(a.getByTestId('draughts-board')).toHaveAttribute('data-bottom', 'w', { timeout: 30_000 });
  await expect(b.getByTestId('draughts-board')).toHaveAttribute('data-bottom', 'b', { timeout: 30_000 });
  await square(a, 32).click();
  await square(a, 28).click();
  await settled(a);
  await expect(square(b, 28)).toHaveAttribute('aria-label', 'Square 28, White man, last move', { timeout: 15_000 });
  await square(b, 19).click();
  await square(b, 23).click();
  await settled(b);
  // White must now take: only the capturing man is marked and the banner says so.
  await expect(a.getByTestId('draughts-must-capture')).toBeVisible({ timeout: 15_000 });
  await expect(square(a, 28)).toHaveAttribute('aria-label', 'Square 28, White man, must capture');
  await shot(a, 'draughts-mandatory-capture', info.project.name);
  await square(a, 28).click();
  await square(a, 19).click();
  await settled(a);
  await expect(square(b, 23)).toHaveAttribute('aria-label', 'Square 23, empty, piece captured here on the last move', { timeout: 15_000 });
  await shot(a, 'draughts-active-desktop', info.project.name);
  expect(shared.writes.filter((w) => w.key === 'POST /games/sessions/d-open/moves').map((w) => (w.body as { move: Move }).move)).toEqual([
    { from: 32, to: 28 },
    { from: 19, to: 23 },
    { from: 28, to: 19 },
  ]);

  await a.goto('/games/international-draughts/play/d-amb');
  await expect(a.getByTestId('draughts-board')).toBeVisible({ timeout: 30_000 });
  await square(a, 3).click();
  await square(a, 5).click();
  const routes = a.getByRole('dialog', { name: 'Choose a capture route' });
  await expectCentred(a, routes);
  await a.getByTestId('route-8-18-10').focus();
  await shot(a, 'draughts-capture-routes', info.project.name);
  await a.getByTestId('route-8-18-10').click();
  await settled(a);
  expect((shared.writes.at(-1)!.body as { move: Move }).move).toEqual({ from: 3, to: 5, takes: [8, 18, 10] });

  await a.goto('/games/international-draughts/play/d-king');
  await expect(square(a, 1)).toHaveAttribute('aria-label', /^Square 1, White king/, { timeout: 30_000 });
  await shot(a, 'draughts-king', info.project.name);

  await a.goto('/games/international-draughts/play/d-fin');
  await expect(a.getByTestId('match-result')).toContainText('You won', { timeout: 30_000 });
  await shot(a, 'draughts-result', info.project.name);
  await a.context().close();
  await b.context().close();
});

test('Chess and Draughts fit a phone screen; moves can be chosen from a list @mobile', async ({ page }, info) => {
  const shared = newShared([preset('m-chess', 'chess', CHESS.opening!, 1, { seats: { w: 'u2', b: 'u1' } }), preset('m-draughts', 'checkers', DRAUGHTS.opening!, 0)]);
  await mockBackend(page, shared, 'u1');

  await page.goto('/games/chess/play/m-chess');
  await expect(page.getByTestId('chess-board')).toBeVisible({ timeout: 30_000 });
  expect(await noHorizontalOverflow(page)).toBe(true);
  const sqBox = (await square(page, 'e7').boundingBox())!;
  expect(sqBox.width).toBeGreaterThanOrEqual(36);
  await shot(page, 'chess-active-mobile', info.project.name);

  await page.goto('/games/international-draughts/play/m-draughts');
  await expect(page.getByTestId('draughts-board')).toBeVisible({ timeout: 30_000 });
  expect(await noHorizontalOverflow(page)).toBe(true);
  await shot(page, 'draughts-active-mobile', info.project.name);
  // Small squares: the list is the comfortable way to move.
  await page.getByText('Choose a move from a list').click();
  await page.getByTestId('move-list').selectOption({ label: '32-28' });
  await page.getByRole('button', { name: 'Play move' }).click();
  await settled(page);
  await expect(square(page, 28)).toHaveAttribute('aria-label', 'Square 28, White man, last move');
  expect((shared.writes.at(-1)!.body as { move: Move }).move).toEqual({ from: 32, to: 28 });
});
