/**
 * Browser QA for the six priority changes (2026-12-17) on the API-mode
 * production build, with the backend mocked in the browser:
 *   - HTTP: page.route('**\/api/v1/**') — nothing reaches the network;
 *   - presence WebSocket: page.routeWebSocket on the fake origin the build is
 *     compiled with (VITE_REALTIME_ORIGIN=wss://realtime.e2e.invalid).
 *
 * The presence mock follows backend/api/src/city/presence.service.ts message
 * shapes (snapshot / presence / leave / close 4000). It is a controlled
 * fixture, NOT a real multiplayer acceptance test: real two-account presence
 * needs the deployed backend and is reported as BLOCKED.
 *
 * Game boards are views the real backend engines produced (web/tests/fixtures).
 * Screenshots (local evidence, gitignored): e2e/visual/out/qa-six-changes/.
 */
import { expect, test, type Browser, type BrowserContextOptions, type Page, type Route, type WebSocketRoute } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import ludoFixture from '../../web/tests/fixtures/ludo-engine.json';
import chessFixture from '../../web/tests/fixtures/chess-engine.json';
import draughtsFixture from '../../web/tests/fixtures/draughts-engine.json';

const OUT = resolve(__dirname, '..', 'visual', 'out', 'qa-six-changes');
mkdirSync(OUT, { recursive: true });
const REALTIME_HOST = 'realtime.e2e.invalid';

const USERS: Record<string, { name: string; headline: string; district: string }> = {
  u1: { name: 'Ada Lovelace', headline: 'Software Engineer', district: 'tech' },
  u2: { name: 'Grace Hopper', headline: 'Data Scientist', district: 'finance' },
  u3: { name: 'Lin Wei', headline: 'Product Designer', district: 'creative' },
  u4: { name: 'Kwame Mensah', headline: '', district: 'healthcare' },
};
const AVATAR = (n: number) => ({ body: n % 3, skin: n % 6, hair: n % 5, hairColor: n % 4, outfit: n % 6, outfitColor: n % 5, accessory: 0 });

type Conn = { profileId: string; status: 'pending' | 'connected'; direction: 'sent' | 'received' };
type Ludo = { action: 'roll' } | { action: 'move'; token: number };
type LudoRun = { name: string; seats: string[]; steps: { seat: string; kind: string; move?: Ludo }[]; views: Record<string, unknown>[]; firstView?: number; result: { outcomes: Record<string, string>; reason: string } | null };
type BoardRun = { name: string; views: Record<string, unknown>[] };
const LUDO = Object.fromEntries((ludoFixture.runs as unknown as LudoRun[]).map((r) => [r.name, r]));
const CHESS = Object.fromEntries((chessFixture.runs as unknown as BoardRun[]).map((r) => [r.name, r]));
const DRAUGHTS = Object.fromEntries((draughtsFixture.runs as unknown as BoardRun[]).map((r) => [r.name, r]));

interface Game {
  id: string;
  gameId: 'ludo' | 'chess' | 'checkers';
  status: 'active' | 'finished';
  seats: Record<string, string>;
  players: string[];
  /** Ludo: engine ply; board games: view index. */
  ply: number;
  seq: number;
  ludo?: LudoRun;
  board?: BoardRun;
  result: { outcomes: Record<string, string>; reason: string } | null;
}
interface Mock {
  connections: Record<string, Conn[]>;
  games: Map<string, Game>;
  writes: { user: string; key: string; body: unknown }[];
  /** GET /games/sessions/{id}: per user, start and end times. */
  polls: { user: string; id: string; start: number; end: number | null }[];
  ticket: (user: string) => { status: number; body: unknown };
}
const newMock = (over: Partial<Mock> = {}): Mock => ({
  connections: {},
  games: new Map(),
  writes: [],
  polls: [],
  ticket: () => ({ status: 201, body: { ticket: 'tkt-e2e-0123456789abcdef', expiresAt: '2026-12-17T12:01:00.000Z' } }),
  ...over,
});

const bare = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) });
const ok = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const fail = (status: number, code: string, message: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, message, error: { code } }) });

const ludoView = (g: Game) => g.ludo!.views[g.ply - (g.ludo!.firstView ?? 0)]! as { turn: string | null } & Record<string, unknown>;
const boardView = (g: Game) => g.board!.views[g.ply]! as { turn: string } & Record<string, unknown>;

function wire(g: Game, viewer: string) {
  const view = g.gameId === 'ludo' ? ludoView(g) : boardView(g);
  const ludo = g.gameId === 'ludo';
  return {
    sessionId: g.id,
    gameId: g.gameId,
    status: g.status,
    players: g.players.map((p) => ({ playerId: p, displayName: USERS[p]?.name ?? p })),
    state: {
      ...view,
      seats: g.seats,
      toMove: g.status === 'active' && view.turn ? [view.turn] : [],
      yourSeats: Object.keys(g.seats).filter((s) => g.seats[s] === viewer),
      clocksMs: Object.fromEntries(Object.keys(g.seats).map((s) => [s, 300_000])),
      incrementMs: ludo ? 5000 : 0,
      drawOfferBy: null,
      seq: g.seq,
      ...(g.result ? { result: g.result } : {}),
    },
  };
}

/** Applies the next recorded Ludo step (as the backend engine did) and finishes the game on its last view. */
function ludoStep(g: Game) {
  g.ply++;
  g.seq++;
  const last = (g.ludo!.firstView ?? 0) + g.ludo!.views.length - 1;
  if (g.ply === last && g.ludo!.result) {
    g.status = 'finished';
    g.result = { outcomes: Object.fromEntries(Object.entries(g.ludo!.result.outcomes).map(([seat, o]) => [g.seats[seat]!, o])), reason: g.ludo!.result.reason };
  }
}

async function mockBackend(page: Page, mock: Mock, user: string | null) {
  if (user) await page.context().addCookies([{ name: 'grooveli_session', value: `mock-${user}`, url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    const body = req.method() === 'GET' ? null : (req.postDataJSON() as Record<string, unknown> | null);
    if (req.method() !== 'GET') mock.writes.push({ user: user ?? 'anon', key, body });
    if (key === 'GET /health') return route.fulfill(ok({ status: 'ok' }));
    if (key === 'GET /games')
      return route.fulfill(bare({ games: ['chess', 'checkers', 'ludo', 'puzzle'].map((id) => ({ id, availability: 'available' })).concat([{ id: 'pool', availability: 'coming-soon' }]) }));
    if (key === 'GET /city/world') return route.fulfill(ok({ hqs: [], events: [], jobCounts: {} }));
    if (key === 'GET /city/me')
      return route.fulfill(ok(user ? { displayName: USERS[user]!.name, level: 3, levelProgress: 0.4, avatar: AVATAR(1) } : null));
    if (key === 'GET /city/markets') return route.fulfill(fail(404, 'NOT_FOUND', 'Not mocked'));
    if (!user) return route.fulfill(fail(401, 'UNAUTHENTICATED', 'Sign in'));
    if (key === 'GET /auth/session')
      return route.fulfill(ok({ user: { id: user, displayName: USERS[user]!.name, email: `${user}@example.test`, emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
    if (key === 'POST /realtime/tickets') {
      const t = mock.ticket(user);
      return route.fulfill(t.status < 300 ? ok(t.body, t.status) : fail(t.status, t.status === 401 ? 'UNAUTHENTICATED' : 'NOT_FOUND', 'No ticket'));
    }
    if (key === 'GET /me/connections') return route.fulfill(ok(mock.connections[user] ?? []));
    if (key === 'POST /me/connections') {
      const to = String((body as { profileId?: string })?.profileId ?? '');
      const list = (mock.connections[user] ??= []);
      const existing = list.find((c) => c.profileId === to);
      const conn: Conn = existing?.direction === 'received' ? { profileId: to, status: 'connected', direction: 'received' } : { profileId: to, status: 'pending', direction: 'sent' };
      mock.connections[user] = [...list.filter((c) => c.profileId !== to), conn];
      return route.fulfill(ok(conn, 201));
    }
    if (key === 'GET /social/people') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const items = Object.keys(USERS)
        .filter((id) => id !== user && (USERS[id]!.name.toLowerCase().includes(q) || USERS[id]!.headline.toLowerCase().includes(q)))
        .map((id, i) => ({ id, name: USERS[id]!.name, headline: USERS[id]!.headline, district: USERS[id]!.district, avatar: AVATAR(i + 2), interests: [] }));
      return route.fulfill(ok({ items, page: 1, pageSize: Number(url.searchParams.get('pageSize') ?? 24), total: items.length }));
    }
    if (key === 'GET /games/invitations') return route.fulfill(bare({ invitations: [] }));
    if (key === 'GET /games/sessions') {
      const statuses = (url.searchParams.get('status') ?? 'waiting,active').split(',');
      return route.fulfill(bare({ sessions: [...mock.games.values()].filter((g) => g.players.includes(user) && statuses.includes(g.status)).map((g) => wire(g, user)) }));
    }
    const m = /^(GET|POST) \/games\/sessions\/([\w-]+)(?:\/(moves))?$/.exec(key);
    const g = m ? mock.games.get(m[2]!) : undefined;
    if (!m || !g || !g.players.includes(user)) return route.fulfill(fail(404, 'NOT_FOUND', 'Not found'));
    if (!m[3]) {
      const entry = { user, id: g.id, start: Date.now(), end: null as number | null };
      mock.polls.push(entry);
      await route.fulfill(bare(wire(g, user)));
      entry.end = Date.now();
      return;
    }
    const { move, expectedSeq } = body as { move: Ludo; expectedSeq: number };
    const step = g.ludo?.steps[g.ply];
    const turn = g.gameId === 'ludo' ? ludoView(g).turn : null;
    if (g.status !== 'active' || !turn || g.seats[turn] !== user) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', "It isn't your turn"));
    if (expectedSeq !== g.seq) return route.fulfill(fail(409, 'CONFLICT', 'Out of date'));
    if (!step || JSON.stringify(step.move) !== JSON.stringify(move)) return route.fulfill(fail(400, 'VALIDATION_FAILED', 'Only the recorded actions'));
    ludoStep(g);
    return route.fulfill(bare(wire(g, user)));
  });
}

async function pageFor(browser: Browser, mock: Mock, user: string | null, ctx: BrowserContextOptions = {}) {
  const context = await browser.newContext({ baseURL: 'http://localhost:3100', viewport: { width: 1366, height: 860 }, ...ctx });
  const page = await context.newPage();
  await mockBackend(page, mock, user);
  return page;
}
const shot = (page: Page, name: string) => page.screenshot({ path: resolve(OUT, `${name}.png`) });

test.describe.configure({ mode: 'serial' });

// ── 1. Live presence ───────────────────────────────────────────────────────
interface PresenceServer {
  urls: string[];
  updates: { at: number; msg: { district: string; position: { x: number; z: number }; status: string } }[];
  socket: () => WebSocketRoute;
}
async function presenceServer(page: Page, onFirstUpdate: (ws: WebSocketRoute, me: { x: number; z: number }) => void): Promise<PresenceServer> {
  const s: PresenceServer & { current: WebSocketRoute | null } = { urls: [], updates: [], current: null, socket: () => s.current! };
  await page.routeWebSocket(
    (u) => u.hostname === REALTIME_HOST,
    (ws) => {
      s.current = ws;
      s.urls.push(ws.url());
      ws.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type !== 'update') return;
        s.updates.push({ at: Date.now(), msg });
        if (s.updates.length === 1) onFirstUpdate(ws, msg.position);
      });
    },
  );
  return s;
}
const player = (id: string, at: { x: number; z: number }, extra: Record<string, unknown> = {}) => ({
  id,
  displayName: USERS[id]!.name,
  avatar: AVATAR(Number(id.slice(1)) + 2),
  district: 'plaza',
  position: at,
  status: 'exploring',
  ...extra,
});

test('1 · live presence: ticket, socket, players with names, smooth movement, duplicates, leave, invite links and takeover', async ({ browser }) => {
  const mock = newMock();
  const page = await pageFor(browser, mock, 'u1');
  let me = { x: 0, z: 0 };
  const server = await presenceServer(page, (ws, pos) => {
    me = pos;
    ws.send(JSON.stringify({ type: 'snapshot', players: [player('u2', { x: pos.x + 2.5, z: pos.z }), player('u3', { x: pos.x - 2.5, z: pos.z + 1.5 }, { status: 'idle' }), { junk: true }] }));
  });
  await page.goto('/city/?district=plaza');
  // Ticket through the proxy for the presence channel, then the socket straight to the realtime origin.
  await expect.poll(() => server.urls.length, { timeout: 45_000 }).toBe(1);
  expect(mock.writes.filter((w) => w.key === 'POST /realtime/tickets').map((w) => w.body)).toEqual([{ channel: 'presence' }]);
  expect(server.urls[0]).toBe(`wss://${REALTIME_HOST}/api/v1/realtime/presence?ticket=tkt-e2e-0123456789abcdef`);
  const chip = page.getByRole('button', { name: '2 players online in the city. Open people panel.' });
  await expect(chip).toBeVisible({ timeout: 20_000 });
  expect(server.updates[0]!.msg).toMatchObject({ district: expect.any(String), status: expect.stringMatching(/^(idle|exploring)$/) });

  // Names over the 3D figures (labels within range of the player).
  const ada = page.locator('.label-presence.is-live', { hasText: 'Grace Hopper' });
  await expect(ada).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.label-presence.is-live', { hasText: 'Lin Wei' })).toBeVisible();
  await expect(page.locator('.label-presence .sim-tag')).toHaveCount(0); // live players carry no SIM tag
  await page.waitForTimeout(800);
  await shot(page, '1-presence-players');

  // Smooth movement: a 4-unit move is walked over several frames, not jumped.
  const startBox = (await ada.boundingBox())!;
  server.socket().send(JSON.stringify({ type: 'presence', player: player('u2', { x: me.x + 6.5, z: me.z }) }));
  const xs: number[] = [];
  for (let i = 0; i < 25; i++) {
    xs.push((await ada.boundingBox())!.x);
    await page.waitForTimeout(50);
  }
  const endX = xs.at(-1)!;
  const between = new Set(xs.filter((x) => Math.abs(x - startBox.x) > 2 && Math.abs(x - endX) > 2).map((x) => Math.round(x)));
  expect(Math.abs(endX - startBox.x)).toBeGreaterThan(20);
  expect(between.size).toBeGreaterThanOrEqual(3);

  // Duplicate presence for the same id doesn't add a player; a leave removes one.
  server.socket().send(JSON.stringify({ type: 'presence', player: player('u2', { x: me.x + 6.5, z: me.z }) }));
  await page.waitForTimeout(300);
  await expect(chip).toBeVisible();
  await expect(page.locator('.label-presence.is-live', { hasText: 'Grace Hopper' })).toHaveCount(1);

  // Moving sends updates no faster than twice a second, with the new position.
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(1200);
  const gaps = server.updates.slice(1).map((u, i) => u.at - server.updates[i]!.at);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(450);
  expect(server.updates.some((u) => u.msg.status === 'exploring')).toBe(true);
  const moved = server.updates.at(-1)!.msg.position;
  expect(Math.hypot(moved.x - me.x, moved.z - me.z)).toBeGreaterThan(0.5);

  // People panel: count, names, districts, invite links to the Games Hub.
  await chip.click();
  const panel = page.getByRole('dialog', { name: 'Players in the city' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('2 online now')).toBeVisible();
  const rows = panel.getByTestId('live-people').locator('li');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Grace Hopper');
  await expect(rows.nth(1)).toContainText('Lin Wei');
  await expect(rows.nth(1)).toContainText('standing by');
  const href = (await panel.getByTestId('invite-u2').getAttribute('href'))!;
  const link = new URL(href);
  expect(link.pathname).toBe('/games');
  expect(link.searchParams.get('invite')).toBe('u2');
  expect(link.searchParams.get('name')).toBe('Grace Hopper');
  await shot(page, '1-presence-people-panel');
  await panel.getByRole('button', { name: /close/i }).first().click();

  server.socket().send(JSON.stringify({ type: 'leave', id: 'u3' }));
  await expect(page.getByRole('button', { name: '1 player online in the city. Open people panel.' })).toBeVisible();
  await expect(page.locator('.label-presence.is-live', { hasText: 'Lin Wei' })).toHaveCount(0);

  // Takeover: the backend closes with 4000 when the same account connects elsewhere; this tab stops and says so.
  await server.socket().close({ code: 4000, reason: 'Connected elsewhere' });
  await expect(page.getByTestId('presence-status')).toHaveText('City open in another tab');
  await expect(page.locator('.label-presence.is-live')).toHaveCount(0);
  await page.waitForTimeout(3000);
  expect(server.urls).toHaveLength(1); // no reconnect fight with the other tab
  await page.context().close();
});

test('1 · live presence: guests, refused tickets and a missing endpoint never connect and say why', async ({ browser }) => {
  const guestMock = newMock();
  const guest = await pageFor(browser, guestMock, null);
  const guestServer = await presenceServer(guest, () => undefined);
  await guest.goto('/city/?district=plaza');
  await expect(guest.getByTestId('presence-status')).toHaveText('Sign in to see players', { timeout: 45_000 });
  await guest.getByTestId('presence-status').click();
  const panel = guest.getByRole('dialog', { name: 'Players in the city' });
  await expect(panel).toContainText('Sign in to see the other players in the city');
  await expect(panel.getByRole('link', { name: /Sign in/ })).toBeVisible();
  await shot(guest, '1-presence-guest');
  expect(guestMock.writes.filter((w) => w.key === 'POST /realtime/tickets')).toEqual([]);
  expect(guestServer.urls).toEqual([]);
  await guest.context().close();

  for (const [status, text] of [
    [401, 'Sign in to see players'],
    [404, 'Live players unavailable'],
  ] as const) {
    const mock = newMock({ ticket: () => ({ status, body: null }) });
    const page = await pageFor(browser, mock, 'u1');
    const server = await presenceServer(page, () => undefined);
    await page.goto('/city/?district=plaza');
    await expect(page.getByTestId('presence-status')).toHaveText(text, { timeout: 45_000 });
    await page.waitForTimeout(2500);
    expect(mock.writes.filter((w) => w.key === 'POST /realtime/tickets')).toHaveLength(1); // not retried
    expect(server.urls).toEqual([]);
    await page.context().close();
  }
});

// ── 2. Player search and invitations ──────────────────────────────────────
test('2 · invite search covers every player; non-connections get Connect; city links preselect only connections; nothing leaks', async ({ browser }) => {
  const mock = newMock({ connections: { u1: [{ profileId: 'u2', status: 'connected', direction: 'sent' }] } });
  const page = await pageFor(browser, mock, 'u1');

  // From the city: a non-connection (Lin Wei).
  await page.goto('/games?invite=u3&name=Lin%20Wei&from=city');
  const dialog = page.getByRole('dialog', { name: 'Play with friends' });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/games\?from=city$/); // invite params are consumed
  await expect(dialog.getByLabel('Search players')).toHaveValue('Lin Wei');
  const others = dialog.getByTestId('other-players');
  await expect(others).toContainText('Lin Wei');
  await expect(others).toContainText('Product Designer');
  await expect(dialog.getByTestId('connect-u3')).toHaveText('Connect');
  await expect(dialog.getByTestId('friend-u3')).toHaveCount(0); // no invite checkbox for a non-connection
  await expect(dialog.getByTestId('send-invitations')).toBeDisabled();
  await shot(page, '2-invite-non-connection');
  await dialog.getByTestId('connect-u3').click();
  await expect(dialog.getByText('Connection request sent.', { exact: false })).toBeVisible();
  await expect(others.getByText('Request sent')).toBeVisible();
  expect(mock.writes.filter((w) => w.key === 'POST /me/connections').map((w) => w.body)).toEqual([{ profileId: 'u3' }]);
  expect(mock.writes.filter((w) => /invitations$/.test(w.key))).toEqual([]);

  // An empty search lists connections (invitable) and everyone else (Connect).
  await dialog.getByLabel('Search players').fill('');
  await expect(dialog.getByTestId('friend-u2')).toBeVisible();
  await expect(others).toContainText('Kwame Mensah');
  await expect(others).toContainText('Lin Wei');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  // From the city: a connection (Grace Hopper) is preselected.
  await page.goto('/games?invite=u2&name=Grace%20Hopper&from=city');
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByTestId('friend-u2')).toBeChecked();
  await expect(dialog.getByTestId('send-invitations')).toBeEnabled();
  await shot(page, '2-invite-connection-preselected');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Reopened from the Hub button: a fresh search, nothing chosen.
  await page.getByTestId('open-invite-friends').click();
  await expect(dialog.getByLabel('Search players')).toHaveValue('');
  await expect(dialog.getByTestId('friend-u2')).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // A malformed link opens nothing.
  await page.goto('/games?invite=..%2Fx&name=x');
  await expect(page.getByRole('heading', { name: 'Games Hub', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toHaveCount(0);
  await page.context().close();
});

// ── 5. Connection request names ───────────────────────────────────────────
test('5 · connection requests show name and title; hidden profiles get a neutral label; no ids', async ({ browser }) => {
  const mock = newMock({
    connections: {
      u1: [
        { profileId: 'u3', status: 'pending', direction: 'received' },
        { profileId: 'u-hidden-7f3a', status: 'pending', direction: 'received' },
        { profileId: 'u4', status: 'pending', direction: 'sent' },
        { profileId: 'u2', status: 'connected', direction: 'sent' },
      ],
    },
  });
  const page = await pageFor(browser, mock, 'u1');
  await page.goto('/social/people');
  const requests = page.getByTestId('connection-request');
  await expect(requests).toHaveCount(3, { timeout: 30_000 });
  await expect(requests.nth(0)).toContainText('Lin Wei');
  await expect(requests.nth(0)).toContainText('Product Designer');
  await expect(requests.nth(0)).toContainText('Incoming request');
  await expect(requests.nth(1)).toContainText('Grooveli member');
  await expect(requests.nth(1)).toContainText('this profile is not public');
  await expect(requests.nth(2)).toContainText('Kwame Mensah'); // no headline: name only, no dangling separator
  await expect(requests.nth(2)).toContainText('Outgoing request');
  const text = (await page.locator('main').innerText()).toLowerCase();
  expect(text).not.toContain('profile reference');
  expect(text).not.toContain('u-hidden-7f3a');
  await requests.nth(0).scrollIntoViewIfNeeded();
  await shot(page, '5-connection-requests');
  await page.context().close();
});

// ── 6. Captured pieces ────────────────────────────────────────────────────
test('6 · chess and draughts panels show what each side took, the same from both seats', async ({ browser }) => {
  const promo = CHESS.promotion!;
  const multi = DRAUGHTS['multi-capture']!;
  const mock = newMock();
  mock.games.set('qa-chess', { id: 'qa-chess', gameId: 'chess', status: 'active', seats: { w: 'u1', b: 'u2' }, players: ['u1', 'u2'], ply: promo.views.length - 1, seq: 9, board: promo, result: null });
  mock.games.set('qa-draughts', { id: 'qa-draughts', gameId: 'checkers', status: 'active', seats: { w: 'u1', b: 'u2' }, players: ['u1', 'u2'], ply: multi.views.length - 1, seq: 3, board: multi, result: null });
  for (const viewer of ['u1', 'u2']) {
    const page = await pageFor(browser, mock, viewer);
    await page.goto('/games/chess/play/qa-chess');
    // Final position: Q2qkbnr/2pppppp/2n5/8/8/8/1PPPPPPP/RNBQKBNR — White took a rook, a bishop and two pawns (the a8 queen is a promoted pawn).
    const w = page.getByTestId('player-w').getByTestId('captured-w');
    await expect(w).toHaveAccessibleName('White has taken 1 rook, 1 bishop, 2 pawns', { timeout: 30_000 });
    await expect(w).toContainText('+10');
    await expect(page.getByTestId('player-b').getByTestId('captured-b')).toHaveAccessibleName('Black has not taken any pieces yet');
    await shot(page, `6-chess-captured-${viewer}`);
    await page.goto('/games/international-draughts/play/qa-draughts');
    // W: 18 left (Black took 2); B: 14 left (White took 6).
    await expect(page.getByTestId('player-w').getByTestId('captured-w')).toHaveAccessibleName('White has taken 6 pieces', { timeout: 30_000 });
    await expect(page.getByTestId('player-b').getByTestId('captured-b')).toHaveAccessibleName('Black has taken 2 pieces');
    await expect(page.getByTestId('captured-w')).toContainText('× 6 taken');
    await shot(page, `6-draughts-captured-${viewer}`);
    await page.context().close();
  }
});

// ── 3 + 4. Ludo: polling, walking, captures, fireworks ─────────────────────
const ludoGame = (id: string, run: LudoRun, ply: number, seats: Record<string, string>): Game => ({
  id,
  gameId: 'ludo',
  status: 'active',
  seats,
  players: Object.values(seats).filter((v, i, a) => a.indexOf(v) === i),
  ply,
  seq: ply,
  ludo: run,
  result: null,
});
const tokenBox = (page: Page, key: string) =>
  page.locator(`[data-token="${key}"]`).evaluate((el) => ({ stepping: el.classList.contains('is-stepping'), left: (el as HTMLElement).style.left, top: (el as HTMLElement).style.top }));

test('3 · polling: 1.2 s while another player is to move, 2.5 s on your turn, never overlapping, stops when finished', async ({ browser }) => {
  const four = LUDO['four-player']!;
  const two = LUDO['two-player']!;
  const mock = newMock();
  const seats4 = { red: 'u1', green: 'u2', yellow: 'u3', blue: 'u4' };
  mock.games.set('qa-wait', ludoGame('qa-wait', four, 21, seats4)); // red (u1) to move; u2 watches
  const page = await pageFor(browser, mock, 'u2');
  await page.goto('/games/ludo/play/qa-wait');
  await expect(page.getByTestId('ludo-board')).toBeVisible({ timeout: 30_000 });
  const since = Date.now();
  await page.waitForTimeout(8000);
  const waiting = mock.polls.filter((p) => p.user === 'u2' && p.start >= since);
  const gaps = waiting.slice(1).map((p, i) => p.start - waiting[i]!.start);
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
  expect(median).toBeGreaterThan(1000);
  expect(median).toBeLessThan(1700);
  // Never two polls in flight at once.
  for (let i = 1; i < waiting.length; i++) expect(waiting[i]!.start).toBeGreaterThanOrEqual(waiting[i - 1]!.end ?? Infinity);
  await page.context().close();

  // Your own turn: the normal 2.5 s.
  const turnView = two.views.findIndex((v, i) => i > 0 && (v as { turn: string }).turn === 'red' && (v as { dice: number | null }).dice === null);
  mock.games.set('qa-mine', ludoGame('qa-mine', two, turnView, { red: 'u1', yellow: 'u2' }));
  const mine = await pageFor(browser, mock, 'u1');
  await mine.goto('/games/ludo/play/qa-mine');
  await expect(mine.getByTestId('roll-dice')).toBeVisible({ timeout: 30_000 });
  const since2 = Date.now();
  await mine.waitForTimeout(8000);
  const own = mock.polls.filter((p) => p.user === 'u1' && p.id === 'qa-mine' && p.start >= since2);
  const ownGaps = own.slice(1).map((p, i) => p.start - own[i]!.start);
  expect(Math.min(...ownGaps)).toBeGreaterThan(2200);
  await mine.context().close();
});

test('3 · a watched move walks square by square; the captured token waits for the landing; reduced motion jumps', async ({ browser }) => {
  const four = LUDO['four-player']!;
  for (const reduced of [false, true]) {
    const mock = newMock();
    const g = ludoGame('qa-walk', four, 21, { red: 'u1', green: 'u2', yellow: 'u3', blue: 'u4' });
    mock.games.set(g.id, g);
    const page = await pageFor(browser, mock, 'u2', reduced ? { reducedMotion: 'reduce' } : {});
    await page.goto('/games/ludo/play/qa-walk');
    await expect(page.getByTestId('ludo-board')).toBeVisible({ timeout: 30_000 });
    const greenBefore = await tokenBox(page, 'green-0');
    const redBefore = await tokenBox(page, 'red-0');
    ludoStep(g); // red moves token 0 from 13 to 16 and takes green's token 0 (engine view 22)
    const samples: { red: Awaited<ReturnType<typeof tokenBox>>; green: Awaited<ReturnType<typeof tokenBox>> }[] = [];
    const until = Date.now() + 4500;
    while (Date.now() < until) {
      // One snapshot of both tokens (two separate reads could straddle the end of the walk).
      samples.push(
        await page.evaluate(() => {
          const read = (key: string) => {
            const el = document.querySelector<HTMLElement>(`[data-token="${key}"]`)!;
            return { stepping: el.classList.contains('is-stepping'), left: el.style.left, top: el.style.top };
          };
          return { red: read('red-0'), green: read('green-0') };
        }),
      );
      await page.waitForTimeout(30);
    }
    const redFinal = samples.at(-1)!.red;
    const greenFinal = samples.at(-1)!.green;
    expect(redFinal.left + redFinal.top).not.toBe(redBefore.left + redBefore.top);
    expect(greenFinal.left + greenFinal.top).not.toBe(greenBefore.left + greenBefore.top); // sent back to the yard
    const stepping = samples.filter((s) => s.red.stepping);
    if (reduced) {
      expect(stepping).toHaveLength(0);
    } else {
      const squares = new Set(stepping.map((s) => s.red.left + s.red.top));
      expect(squares.size).toBeGreaterThanOrEqual(3); // from, the squares passed, the landing
      // While red walks, green's captured token stays on the board (where red lands), not in its yard.
      expect(stepping.every((s) => s.green.left + s.green.top !== greenFinal.left + greenFinal.top)).toBe(true);
      await page.screenshot({ path: resolve(OUT, '3-ludo-after-walk.png') });
    }
    await page.context().close();
  }
});

test('4 · fireworks: once for the winner and the loser when the game ends live, never on reopening; banner only with reduced motion', async ({ browser }) => {
  const home = LUDO['home-run']!;
  const startPly = (home.firstView ?? 0) + home.views.length - 2; // red rolled 5; token 3 can go home
  for (const reduced of [false, true]) {
    const mock = newMock();
    const g = ludoGame('qa-home', home, startPly, { red: 'u1', yellow: 'u2' });
    mock.games.set(g.id, g);
    const opts: BrowserContextOptions = reduced ? { reducedMotion: 'reduce' } : {};
    const winner = await pageFor(browser, mock, 'u1', opts);
    const loser = await pageFor(browser, mock, 'u2', opts);
    await winner.goto('/games/ludo/play/qa-home');
    await loser.goto('/games/ludo/play/qa-home');
    await expect(winner.getByTestId('move-token-3')).toBeEnabled({ timeout: 30_000 });
    await expect(loser.getByTestId('ludo-board')).toBeVisible();
    await winner.getByTestId('move-token-3').click();

    const fw = winner.getByTestId('ludo-fireworks');
    await expect(fw).toBeVisible();
    await expect(fw).toContainText('You win!');
    await expect(fw).toContainText('Red brought every token home');
    const lost = loser.getByTestId('ludo-fireworks');
    await expect(lost).toBeVisible({ timeout: 6000 }); // reaches the other player by polling
    await expect(lost).toContainText('Ada Lovelace (Red) wins!');
    expect(await fw.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    expect(await fw.locator('.ludo-burst').count()).toBe(reduced ? 0 : 6);
    if (!reduced) {
      await winner.waitForTimeout(900);
      await winner.screenshot({ path: resolve(OUT, '4-fireworks-winner.png') });
      await loser.screenshot({ path: resolve(OUT, '4-fireworks-loser.png') });
    } else {
      await winner.screenshot({ path: resolve(OUT, '4-fireworks-reduced-motion.png') });
    }
    // The result card isn't covered: its buttons stay usable during the celebration.
    await expect(winner.getByRole('link', { name: 'Back to Ludo' })).toBeVisible();
    await expect(fw).toHaveCount(0, { timeout: 7000 }); // plays once, then removes itself
    await winner.waitForTimeout(2000);
    await expect(fw).toHaveCount(0);

    // Finished: polling stops.
    const before = mock.polls.filter((p) => p.user === 'u1').length;
    await winner.waitForTimeout(4000);
    expect(mock.polls.filter((p) => p.user === 'u1').length - before).toBeLessThanOrEqual(1);

    // Reopening the finished game doesn't replay it.
    await winner.reload();
    await expect(winner.getByTestId('match-result')).toBeVisible({ timeout: 30_000 });
    await winner.waitForTimeout(1000);
    await expect(winner.getByTestId('ludo-fireworks')).toHaveCount(0);
    await winner.context().close();
    await loser.context().close();
  }
});

// ── Responsive: the changed web surfaces at phone width ───────────────────
test('responsive · invite search, connection names, captured trays and the win banner fit a phone screen', async ({ browser }) => {
  const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const inside = async (page: Page, testId: string) => {
    const box = (await page.getByTestId(testId).first().boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 391;
  };

  const mock = newMock({ connections: { u1: [{ profileId: 'u2', status: 'connected', direction: 'sent' }, { profileId: 'u3', status: 'pending', direction: 'received' }] } });
  const promo = CHESS.promotion!;
  mock.games.set('qa-chess', { id: 'qa-chess', gameId: 'chess', status: 'active', seats: { w: 'u1', b: 'u2' }, players: ['u1', 'u2'], ply: promo.views.length - 1, seq: 9, board: promo, result: null });
  const page = await pageFor(browser, mock, 'u1', phone);

  await page.goto('/games?invite=u4&name=Kwame%20Mensah');
  const dialog = page.getByRole('dialog', { name: 'Play with friends' });
  await expect(dialog.getByTestId('connect-u4')).toBeVisible({ timeout: 30_000 });
  expect(await inside(page, 'connect-u4')).toBe(true);
  expect(await fitsWidth(page)).toBe(true);
  await shot(page, 'r-phone-invite-search');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/social/people');
  await expect(page.getByTestId('connection-request').first()).toContainText('Lin Wei', { timeout: 30_000 });
  expect(await fitsWidth(page)).toBe(true);

  await page.goto('/games/chess/play/qa-chess');
  const tray = page.getByTestId('captured-w');
  await expect(tray).toHaveAccessibleName('White has taken 1 rook, 1 bishop, 2 pawns', { timeout: 30_000 });
  await tray.scrollIntoViewIfNeeded();
  expect(await inside(page, 'captured-w')).toBe(true);
  expect(await fitsWidth(page)).toBe(true);
  // Dark captured pieces sit on a light chip, so they stay visible on the dark Arena panel.
  const chip = await tray.locator('.match-captured-group').first().evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(chip).toMatch(/rgba?\(255, 255, 255/);
  await shot(page, 'r-phone-chess-captured');
  await page.context().close();

  const home = LUDO['home-run']!;
  const ludo = newMock();
  ludo.games.set('qa-home', ludoGame('qa-home', home, (home.firstView ?? 0) + home.views.length - 2, { red: 'u1', yellow: 'u2' }));
  const winner = await pageFor(browser, ludo, 'u1', phone);
  await winner.goto('/games/ludo/play/qa-home');
  await winner.getByTestId('move-token-3').click({ timeout: 30_000 });
  const banner = winner.locator('.ludo-winner-banner');
  await expect(banner).toBeVisible();
  const b = (await banner.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(391);
  expect(await fitsWidth(winner)).toBe(true);
  await winner.screenshot({ path: resolve(OUT, 'r-phone-ludo-win.png') });
  await winner.context().close();
});
