/**
 * G03 Grooveli Movers on the API-mode production build, with the backend
 * mocked in the browser (page.route). No network, no credentials, no hosted
 * API. Every board the mock returns is a view the real backend puzzle engine
 * produced (web/tests/fixtures/movers-engine.json, generated read-only from
 * backend/api/src/games/engines/puzzle.engine.ts). The mock only replays that
 * recorded run: it accepts the next step of the shortest solution, undo and
 * restart, checks expectedSeq like the backend (409 when stale), and answers
 * 400 for anything else. It is a controlled fixture, not a game server.
 *
 * Screenshots (local evidence, gitignored): e2e/visual/out/g03-movers/.
 */
import { expect, test, type Page, type Route } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import fixture from '../../web/tests/fixtures/movers-engine.json';

type View = (typeof fixture.views)[number];
const VIEWS = fixture.views as View[];
const SENT = fixture.sent;
const LAST = VIEWS.length - 1;
const ME = 'u1';
const OUT = resolve(__dirname, '..', 'visual', 'out', 'g03-movers');
mkdirSync(OUT, { recursive: true });

const ok = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const bare = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) });
const fail = (status: number, code: string, message: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, message, error: { code } }) });

/** Index in the recorded run where the level of view `i` started. */
const levelStart = (i: number) => {
  let j = i;
  while (j > 0 && VIEWS[j - 1]!.level === VIEWS[i]!.level && VIEWS[j - 1]!.solved.length === VIEWS[i]!.solved.length) j--;
  return j;
};

interface MockGame {
  cursor: number;
  seq: number;
  sessionId: string;
}
interface Mock {
  games: Map<string, MockGame>;
  writes: { key: string; body: unknown }[];
  catalogue: { id: string; availability: string; message?: string }[];
  hits: string[];
}

function session(g: MockGame, view: View = VIEWS[g.cursor]!) {
  const finished = g.cursor === LAST;
  return {
    sessionId: g.sessionId,
    gameId: 'puzzle',
    status: finished ? 'finished' : 'active',
    players: [{ playerId: ME, displayName: 'Ada Lovelace' }],
    state: {
      ...view,
      seats: { p: ME },
      toMove: finished ? [] : ['p'],
      yourSeats: ['p'],
      clocksMs: null,
      drawOfferBy: null,
      seq: g.seq,
      ...(finished ? { result: { outcomes: { [ME]: 'win' }, reason: 'all-levels-solved' } } : {}),
    },
  };
}

async function mockBackend(page: Page, opts: { games?: MockGame[]; catalogue?: Mock['catalogue'] } = {}): Promise<Mock> {
  const mock: Mock = {
    games: new Map((opts.games ?? []).map((g) => [g.sessionId, g])),
    writes: [],
    catalogue: opts.catalogue ?? [
      { id: 'chess', availability: 'available' },
      { id: 'checkers', availability: 'available' },
      { id: 'ludo', availability: 'available' },
      { id: 'pool', availability: 'coming-soon' },
      { id: 'puzzle', availability: 'available' },
    ],
    hits: [],
  };
  await page.context().addCookies([{ name: 'grooveli_session', value: 'mock-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    mock.hits.push(key);
    if (req.method() !== 'GET') mock.writes.push({ key, body: req.postDataJSON() ?? null });
    if (key === 'GET /health') return route.fulfill(ok({ status: 'ok' }));
    if (key === 'GET /auth/session') return route.fulfill(ok({ user: { id: ME, displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
    if (key === 'GET /games') return route.fulfill(bare({ games: mock.catalogue }));
    if (key === 'GET /games/invitations') return route.fulfill(bare({ invitations: [] }));
    if (key === 'GET /games/sessions') {
      const statuses = (url.searchParams.get('status') ?? '').split(',');
      return route.fulfill(bare({ sessions: [...mock.games.values()].filter((g) => statuses.includes(g.cursor === LAST ? 'finished' : 'active')).map((g) => session(g)) }));
    }
    if (key === 'POST /games/puzzle/sessions') {
      const g = { cursor: 0, seq: 0, sessionId: `sess-${mock.games.size + 1}` };
      mock.games.set(g.sessionId, g);
      return route.fulfill(bare(session(g), 201));
    }
    const m = /^(GET|POST) \/games\/sessions\/([\w-]+)(\/moves)?$/.exec(key);
    const g = m ? mock.games.get(m[2]!) : undefined;
    if (m && !g) return route.fulfill(fail(404, 'NOT_FOUND', 'Game not found'));
    if (g && m![1] === 'GET' && !m![3]) return route.fulfill(bare(session(g)));
    if (g && m![1] === 'POST' && m![3]) {
      const { move, expectedSeq } = req.postDataJSON() as { move: { action: string; steps?: string }; expectedSeq: number };
      if (g.cursor === LAST) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This game is over'));
      if (expectedSeq !== g.seq) return route.fulfill(fail(409, 'CONFLICT', `Out of date: the game is at action ${g.seq}. Reload and try again.`));
      const start = levelStart(g.cursor);
      if (move.action === 'steps' && move.steps === SENT[g.cursor]) g.cursor++;
      else if (move.action === 'undo' && g.cursor > start) g.cursor--; // the recorded view one step earlier
      else if (move.action === 'restart') g.cursor = start;
      else return route.fulfill(fail(400, 'VALIDATION_FAILED', 'This scripted fixture only accepts the recorded solution'));
      g.seq++;
      return route.fulfill(bare(session(g)));
    }
    return route.fulfill(fail(404, 'NOT_FOUND', 'Not found'));
  });
  return mock;
}

/** One key press, then wait until the server answered and the board settled (presses during a pending step are ignored by design). */
async function press(page: Page, mock: Mock, key: string) {
  const before = mock.writes.length;
  await page.keyboard.press(key);
  await expect.poll(() => mock.writes.length).toBe(before + 1);
  await expect(page.locator('.movers-board-frame[aria-busy="true"]')).toHaveCount(0);
}
const KEY: Record<string, string> = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' };
async function playTo(page: Page, mock: Mock, g: MockGame, target: number) {
  while (g.cursor < target) await press(page, mock, KEY[SENT[g.cursor]!]!);
}
const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: resolve(OUT, `${name}-${project}.png`), fullPage: true });

test('Grooveli Movers: start, play, undo, restart, level completion and the final result', async ({ page }, info) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  const sockets: string[] = [];
  page.on('websocket', (ws) => sockets.push(ws.url()));
  const mock = await mockBackend(page);

  // Catalogue → game page
  await page.goto('/games');
  await expect(page.getByRole('heading', { name: 'Games Hub', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Ready to play')).toHaveCount(4); // Grooveli Movers, Chess and International Draughts (G04), Ludo (G05)
  await page.getByTestId('game-card-puzzle').getByRole('link', { name: 'Grooveli Movers', exact: true }).click();
  await expect(page).toHaveURL(/\/games\/grooveli-movers$/);
  const start = page.getByRole('button', { name: 'Start a game' });
  await expect(start).toBeEnabled({ timeout: 30_000 });
  await shot(page, '01-entry', info.project.name);

  // Start exactly one game, even with a double click
  await start.dblclick();
  await expect(page).toHaveURL(/\/games\/grooveli-movers\/play\/sess-1$/);
  expect(mock.writes.filter((w) => w.key === 'POST /games/puzzle/sessions')).toHaveLength(1);
  expect(mock.writes[0]!.body).toEqual({ mode: 'solo-challenge' });
  await expect(page.getByTestId('movers-board')).toBeVisible();
  const g = mock.games.get('sess-1')!;

  // Level 1 by keyboard: the server records the solve and moves the game on
  await playTo(page, mock, g, 2);
  await expect(page.getByTestId('movers-level-done')).toContainText('Level 1 complete: First Delivery');
  await expect(page.getByTestId('movers-level-done')).toContainText('moved you on to level 2: Two Crates');
  await shot(page, '06-level-complete', info.project.name);

  // Mid level 2 (desktop gameplay), then a crate on its spot
  await playTo(page, mock, g, 5);
  await shot(page, '02-desktop-gameplay', info.project.name);
  await playTo(page, mock, g, 7);
  await expect(page.getByTestId('movers-board').locator('[data-piece="crate-on-target"]')).toHaveCount(1);
  await shot(page, '04-crate-on-target', info.project.name);

  // Undo, via the backend
  await page.getByRole('button', { name: 'Undo step' }).click();
  await expect.poll(() => g.cursor).toBe(6);
  await expect(page.getByTestId('movers-steps')).toHaveText('4');
  await press(page, mock, KEY[SENT[6]!]!);

  // Restart asks first; keep playing leaves the board alone
  await page.getByRole('button', { name: 'Restart level' }).click();
  await expect(page.getByRole('heading', { name: 'Restart this level?' })).toBeVisible();
  await shot(page, '05-restart-confirmation', info.project.name);
  const writesBefore = mock.writes.length;
  await page.getByRole('button', { name: 'Keep playing' }).click();
  expect(mock.writes.length).toBe(writesBefore);

  // Refreshing the page restores the same game from the server
  await page.reload();
  await expect(page.getByTestId('movers-steps')).toHaveText('5', { timeout: 30_000 });
  await expect(page.getByText('Two Crates', { exact: true })).toBeVisible();

  // The rest of the run, then the server's final result
  await playTo(page, mock, g, LAST);
  const result = page.getByTestId('movers-result');
  await expect(result).toContainText('All 6 levels solved');
  await expect(result.getByRole('row').last()).toContainText('Total');
  await shot(page, '07-final-completion', info.project.name);

  // Every step carried the seq of the board on screen; nothing was resent
  const moves = mock.writes.filter((w) => w.key === 'POST /games/sessions/sess-1/moves').map((w) => w.body as { expectedSeq: number });
  expect(moves.map((m) => m.expectedSeq)).toEqual(moves.map((_, i) => i));
  expect(g.seq).toBe(moves.length);
  // HTTP only, no city or 3D assets, nothing outside this origin
  expect(sockets).toEqual([]);
  expect(requests.filter((u) => !u.startsWith('http://localhost:3100/'))).toEqual([]);
  expect(requests.filter((u) => /\/city\/|three|webgl|\.glb|\.gltf|\.ktx2/i.test(u))).toEqual([]);
});

test('a stale tab is refreshed instead of replaying the step', async ({ page }) => {
  const g = { cursor: 2, seq: 2, sessionId: 'sess-7' };
  const mock = await mockBackend(page, { games: [g] });
  await page.goto('/games/grooveli-movers/play/sess-7');
  await expect(page.getByTestId('movers-board')).toBeVisible({ timeout: 30_000 });
  // Another tab plays two steps meanwhile
  g.cursor = 4;
  g.seq = 4;
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText(/changed in another tab or device/).first()).toBeVisible();
  await expect(page.getByTestId('movers-steps')).toHaveText('2');
  expect(mock.writes.filter((w) => w.key.endsWith('/moves'))).toHaveLength(1);
});

test('gameplay on a phone: touch controls, no sideways scrolling @mobile', async ({ page }, info) => {
  const g = { cursor: 7, seq: 7, sessionId: 'sess-3' };
  const mock = await mockBackend(page, { games: [g] });
  await page.goto('/games/grooveli-movers/play/sess-3');
  await expect(page.getByTestId('movers-board')).toBeVisible({ timeout: 30_000 });
  expect(await noHorizontalOverflow(page)).toBe(true);
  const up = page.getByRole('button', { name: 'Move up' });
  const box = (await up.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  const boardBox = (await page.getByTestId('movers-board').boundingBox())!;
  expect(boardBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await shot(page, '03-mobile-gameplay', info.project.name);
  const next = SENT[g.cursor]!;
  await page.getByRole('button', { name: `Move ${{ U: 'up', D: 'down', L: 'left', R: 'right' }[next]}` }).click();
  await expect.poll(() => g.cursor).toBe(8);
  await expect(page.getByTestId('movers-steps')).toHaveText(String(VIEWS[8]!.steps));
  expect(mock.writes).toHaveLength(1);
});

test('unavailable and error states @mobile', async ({ page }, info) => {
  const mock = await mockBackend(page, { catalogue: [{ id: 'puzzle', availability: 'maintenance', message: 'The warehouse is being restocked. Back soon.' }] });
  await page.goto('/games/grooveli-movers');
  await expect(page.getByText('Down for maintenance.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /Start/ })).toHaveCount(0);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await shot(page, '08-unavailable', info.project.name);

  mock.catalogue = [{ id: 'puzzle', availability: 'available' }];
  await page.goto('/games/grooveli-movers/play/not-mine');
  await expect(page.getByText(/couldn.t find this game/)).toBeVisible({ timeout: 30_000 });
  await shot(page, '08b-not-found', info.project.name);

  const res = await page.goto('/games/sokoban');
  expect(res?.status()).toBe(404);
});
