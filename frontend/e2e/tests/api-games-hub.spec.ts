/**
 * G06 Games Hub, friend invitations, notification links, history and the
 * City Games Zone on the API-mode production build, with the backend mocked
 * in the browser (page.route). No network, no credentials, no hosted API.
 *
 * Independent browser contexts (separately signed-in accounts u1–u3) share
 * one in-memory mock, so what one account does reaches the others only
 * through their own HTTP requests. The mock follows backend games.service.ts
 * for the lobby rules it exercises: invite-friend tables, invitations only to
 * connections (403), "Already invited" (409), join only with an invitation,
 * full/started tables (409), the invitations list (waiting tables you haven't
 * joined), leave by the creator cancels and withdraws invitations, and the
 * notification href /city?gameSession=…&invite=… . Chess positions are views
 * the real backend engine produced (web/tests/fixtures/chess-engine.json).
 * It is a controlled fixture, not a game server, and not a hosted
 * multiplayer acceptance test.
 *
 * Screenshots (local evidence, gitignored): e2e/visual/out/g06-games-hub/.
 */
import { expect, test, type Browser, type Page, type Route } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectDialogCentred } from './support/dialog-centring';
import chessFixture from '../../web/tests/fixtures/chess-engine.json';

const OUT = resolve(__dirname, '..', 'visual', 'out', 'g06-games-hub');
mkdirSync(OUT, { recursive: true });

type Move = { from: string; to: string; promotion?: string };
type Run = { name: string; moves: Move[]; views: Record<string, unknown>[]; firstView?: number; result: { outcomes: Record<string, string>; reason: string } | null };
const CHESS = Object.fromEntries((chessFixture.runs as unknown as Run[]).map((r) => [r.name, r]));
const USERS: Record<string, string> = { u1: 'Ada Lovelace', u2: 'Grace Hopper', u3: 'Lin Wei' };
const CONNECTED: Record<string, string[]> = { u1: ['u2', 'u3'], u2: ['u1'], u3: ['u1'] };
const MAX: Record<string, number> = { chess: 2, checkers: 2, ludo: 4 };

const bare = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) });
const ok = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const fail = (status: number, code: string, message: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, message, error: { code } }) });

interface Game {
  id: string;
  gameId: 'chess' | 'ludo';
  mode: 'invite-friend';
  createdBy: string;
  status: 'waiting' | 'active' | 'finished' | 'cancelled';
  players: string[];
  run: Run;
  ply: number;
  seq: number;
  seats: Record<string, string> | null;
  result: { outcomes: Record<string, string>; reason: string } | null;
}
interface Invite {
  id: string;
  sessionId: string;
  from: string;
  to: string;
}
interface Shared {
  games: Map<string, Game>;
  invites: Invite[];
  writes: { user: string; key: string; body: unknown }[];
  n: number;
}
const newShared = (): Shared => ({ games: new Map(), invites: [], writes: [], n: 0 });

const viewAt = (g: Game) => g.run.views[g.ply - (g.run.firstView ?? 0)] as { turn: string } & Record<string, unknown>;

function wire(g: Game, viewer: string) {
  const players = g.players.map((p) => ({ playerId: p, displayName: USERS[p] ?? 'Player' }));
  if (g.status === 'waiting' || g.status === 'cancelled' || !g.seats) return { sessionId: g.id, gameId: g.gameId, status: g.status, players };
  const view = viewAt(g);
  return {
    sessionId: g.id,
    gameId: g.gameId,
    status: g.status,
    players,
    state: {
      ...view,
      seats: g.seats,
      toMove: g.status === 'active' ? [view.turn] : [],
      yourSeats: Object.keys(g.seats).filter((s) => g.seats![s] === viewer),
      clocksMs: { w: 600_000, b: 600_000 },
      incrementMs: 0,
      drawOfferBy: null,
      seq: g.seq,
      ...(g.result ? { result: g.result } : {}),
    },
  };
}

/** Signs `page`'s context in as `user` (or leaves it signed out) and answers its API calls from the shared mock. */
async function mockBackend(page: Page, shared: Shared, user: string | null) {
  if (user) await page.context().addCookies([{ name: 'grooveli_session', value: `mock-${user}`, url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    const body = req.method() === 'GET' ? null : (req.postDataJSON() as Record<string, unknown> | null);
    if (req.method() !== 'GET') shared.writes.push({ user: user ?? 'anon', key, body });
    if (key === 'GET /health') return route.fulfill(ok({ status: 'ok' }));
    if (key === 'GET /games')
      return route.fulfill(
        bare({
          games: [
            { id: 'chess', availability: 'available' },
            // Kept off by the platform until the Draughts capture defect is fixed (release blocker).
            { id: 'checkers', availability: 'coming-soon' },
            { id: 'ludo', availability: 'available' },
            { id: 'pool', availability: 'coming-soon' },
            { id: 'puzzle', availability: 'available' },
          ],
        }),
      );
    if (!user) return route.fulfill(fail(401, 'UNAUTHENTICATED', 'Sign in'));
    if (key === 'GET /auth/session') return route.fulfill(ok({ user: { id: user, displayName: USERS[user], email: `${user}@example.test`, emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
    if (key === 'GET /me/connections') return route.fulfill(ok((CONNECTED[user] ?? []).map((p) => ({ profileId: p, status: 'connected', direction: 'sent' }))));
    if (key === 'GET /social/people') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const items = Object.keys(USERS)
        .filter((id) => id !== user && USERS[id]!.toLowerCase().includes(q))
        .map((id) => ({ id, name: USERS[id], headline: 'Grooveli member', district: 'tech', avatar: { body: 1, skin: 1, hair: 1, hairColor: 1, outfit: 1, outfitColor: 1, accessory: 0 }, interests: [] }));
      return route.fulfill(ok({ items, page: 1, pageSize: 100, total: items.length }));
    }
    if (key === 'GET /games/invitations') {
      const invitations = shared.invites
        .filter((i) => i.to === user)
        .map((i) => ({ i, g: shared.games.get(i.sessionId)! }))
        .filter(({ g }) => g.status === 'waiting' && !g.players.includes(user))
        .reverse()
        .map(({ i, g }) => ({ inviteId: i.id, sessionId: g.id, gameId: g.gameId, from: { playerId: i.from, displayName: USERS[i.from] }, players: g.players.length, maxPlayers: MAX[g.gameId], createdAt: '2026-12-10T10:00:00.000Z' }));
      return route.fulfill(bare({ invitations }));
    }
    if (key === 'GET /games/sessions') {
      const statuses = (url.searchParams.get('status') ?? 'waiting,active').split(',');
      return route.fulfill(bare({ sessions: [...shared.games.values()].filter((g) => g.players.includes(user) && statuses.includes(g.status)).reverse().map((g) => wire(g, user)) }));
    }
    const create = /^POST \/games\/(chess|ludo)\/sessions$/.exec(key);
    if (create) {
      if ((body as { mode?: string })?.mode !== 'invite-friend') return route.fulfill(fail(400, 'VALIDATION_FAILED', 'Only invite-friend is mocked here'));
      const g: Game = { id: `sess-${++shared.n}`, gameId: create[1] as 'chess' | 'ludo', mode: 'invite-friend', createdBy: user, status: 'waiting', players: [user], run: CHESS.opening!, ply: 0, seq: 0, seats: null, result: null };
      shared.games.set(g.id, g);
      return route.fulfill(bare(wire(g, user), 201));
    }
    const dec = /^POST \/games\/invitations\/([\w-]+)\/decline$/.exec(key);
    if (dec) {
      const i = shared.invites.findIndex((x) => x.id === dec[1] && x.to === user);
      if (i < 0) return route.fulfill(fail(404, 'NOT_FOUND', 'Invitation not found'));
      shared.invites.splice(i, 1);
      return route.fulfill(bare({ inviteId: dec[1], declined: true }));
    }
    const m = /^(GET|POST) \/games\/sessions\/([\w-]+)(?:\/(invitations|join|leave|moves))?$/.exec(key);
    const g = m ? shared.games.get(m[2]!) : undefined;
    if (!m || !g) return route.fulfill(fail(404, 'NOT_FOUND', 'Game session not found'));
    const action = m[3];
    if (action === 'join') {
      if (g.players.includes(user)) return route.fulfill(bare(wire(g, user)));
      if (!shared.invites.some((i) => i.sessionId === g.id && i.to === user)) return route.fulfill(fail(404, 'NOT_FOUND', 'Game session not found'));
      if (g.status !== 'waiting' || g.players.length >= MAX[g.gameId]!) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This session is full or has started'));
      g.players.push(user);
      if (g.players.length >= MAX[g.gameId]!) {
        g.status = 'active';
        g.seats = { w: g.players[0]!, b: g.players[1]! }; // the backend deals seats at random; fixed for repeatable runs
      }
      return route.fulfill(bare(wire(g, user)));
    }
    if (!g.players.includes(user)) return route.fulfill(fail(404, 'NOT_FOUND', 'Game session not found'));
    if (!action && m[1] === 'GET') return route.fulfill(bare(wire(g, user)));
    if (action === 'invitations') {
      const to = (body as { connectionId?: string })?.connectionId ?? '';
      if (g.status !== 'waiting') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This session is not taking invitations'));
      if (!(CONNECTED[user] ?? []).includes(to)) return route.fulfill(fail(403, 'FORBIDDEN', 'You can only invite your connections'));
      if (shared.invites.some((i) => i.sessionId === g.id && i.to === to)) return route.fulfill(fail(409, 'CONFLICT', 'Already invited'));
      const inv: Invite = { id: `inv-${++shared.n}`, sessionId: g.id, from: user, to };
      shared.invites.push(inv);
      return route.fulfill(bare({ inviteId: inv.id }, 201));
    }
    if (action === 'leave') {
      if (g.status !== 'waiting') return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', 'This game has started: resign instead'));
      if (g.createdBy === user || g.players.length === 1) {
        g.status = 'cancelled';
        shared.invites = shared.invites.filter((i) => i.sessionId !== g.id);
        return route.fulfill(bare({ sessionId: g.id, status: 'cancelled' }));
      }
      g.players = g.players.filter((p) => p !== user);
      return route.fulfill(bare({ sessionId: g.id, status: 'left' }));
    }
    if (action === 'moves') {
      const { move, expectedSeq } = body as { move: Move; expectedSeq: number };
      if (g.status !== 'active' || g.seats![viewAt(g).turn] !== user) return route.fulfill(fail(409, 'NOT_ALLOWED_IN_STATE', "It isn't your turn"));
      if (expectedSeq !== g.seq) return route.fulfill(fail(409, 'CONFLICT', 'Out of date'));
      const next = g.run.moves[g.ply];
      if (!next || next.from !== move.from || next.to !== move.to) return route.fulfill(fail(400, 'VALIDATION_FAILED', 'This scripted fixture only accepts the recorded moves'));
      g.ply++;
      g.seq++;
      return route.fulfill(bare(wire(g, user)));
    }
    return route.fulfill(fail(404, 'NOT_FOUND', 'Not found'));
  });
}

async function pageFor(browser: Browser, shared: Shared, user: string | null, viewport?: { width: number; height: number }) {
  const ctx = await browser.newContext({ baseURL: 'http://localhost:3100', ...(viewport ? { viewport } : {}) });
  const page = await ctx.newPage();
  await mockBackend(page, shared, user);
  return page;
}

const shot = (page: Page, name: string, project: string) => page.screenshot({ path: resolve(OUT, `${name}-${project}.png`), fullPage: true });
const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const writes = (s: Shared, user: string, key: string | RegExp) => s.writes.filter((w) => w.user === user && (typeof key === 'string' ? w.key === key : key.test(w.key)));
const square = (page: Page, s: string) => page.locator(`[data-square="${s}"]`);

test.describe.configure({ mode: 'serial' });

test('friend game: A invites B, B opens the notification link and accepts, a move syncs, both resume from the Hub', async ({ browser }, info) => {
  const shared = newShared();
  const a = await pageFor(browser, shared, 'u1');
  const b = await pageFor(browser, shared, 'u2');
  const sockets: string[] = [];
  for (const p of [a, b]) p.on('websocket', (ws) => sockets.push(ws.url()));
  const requests: string[] = [];
  a.on('request', (r) => requests.push(r.url()));

  // A: the Hub, catalogue first; Draughts follows the platform (kept off), Pool is Coming soon.
  await a.goto('/games');
  await expect(a.getByRole('heading', { name: 'Games Hub', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(a.getByTestId('game-card-chess').getByText('Ready to play')).toBeVisible();
  await expect(a.getByTestId('game-card-checkers').getByText('Coming soon')).toBeVisible();
  await expect(a.getByTestId('game-card-pool').getByText('Coming soon')).toBeVisible();
  await expect(a.getByTestId('game-card-checkers').getByRole('link', { name: /Play/ })).toHaveCount(0);
  await expect(a.getByText('No games in progress.', { exact: false })).toBeVisible();
  const cardTop = await a.getByTestId('game-card-chess').boundingBox();
  expect(cardTop!.y).toBeLessThan(860); // games are above the fold
  await shot(a, '01-hub', info.project.name);
  await a.getByRole('list', { name: 'Games' }).screenshot({ path: resolve(OUT, `02-catalogue-${info.project.name}.png`) });
  await a.getByTestId('game-card-checkers').screenshot({ path: resolve(OUT, `11-disabled-game-${info.project.name}.png`) });

  // A: invite Grace to Chess. One table, one invitation.
  await a.getByTestId('open-invite-friends').click();
  const dialog = a.getByRole('dialog', { name: 'Play with friends' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: /Chess/ }).check();
  await dialog.getByTestId('friend-u2').check();
  await expect(dialog.getByTestId('friend-u3')).toBeDisabled(); // chess: one friend
  await expectDialogCentred(a, dialog);
  await a.screenshot({ path: resolve(OUT, `04-friend-selection-${info.project.name}.png`) });
  await dialog.getByTestId('send-invitations').dblclick();
  await expect(dialog.getByText('Invitation sent. Your friend will find it in their Grooveli game invitations.')).toBeVisible();
  await shot(a, '05-invitation-sent', info.project.name);
  expect(writes(shared, 'u1', 'POST /games/chess/sessions')).toHaveLength(1);
  expect(writes(shared, 'u1', 'POST /games/chess/sessions')[0]!.body).toEqual({ mode: 'invite-friend' });
  expect(writes(shared, 'u1', 'POST /games/sessions/sess-1/invitations').map((w) => w.body)).toEqual([{ connectionId: 'u2' }]);
  await dialog.getByTestId('open-friend-lobby').click();
  await expect(a).toHaveURL(/\/games\/chess\/play\/sess-1$/);
  await expect(a.getByTestId('waiting-lobby')).toBeVisible();
  await shot(a, '07-waiting-lobby', info.project.name);

  // B: the invitation is in the Hub; nothing is joined by looking at it.
  await b.goto('/games');
  await expect(b.getByText('Ada Lovelace invited you to Chess')).toBeVisible({ timeout: 30_000 });
  await b.locator('#game-invitations').screenshot({ path: resolve(OUT, `03-pending-invitations-${info.project.name}.png`) });

  // B: opens the notification link the backend sent: /city?… goes straight to the invitation (no 3D city).
  const inviteId = shared.invites[0]!.id;
  await b.goto(`/city?gameSession=sess-1&invite=${inviteId}`);
  await expect(b).toHaveURL(new RegExp(`/games/invitations\\?gameSession=sess-1&invite=${inviteId}$`));
  await expect(b.getByTestId('invite-link-pending')).toBeVisible({ timeout: 30_000 });
  await expect(b.getByTestId(`invitation-${inviteId}`)).toContainText('1 of 2 seats taken');
  await shot(b, '06-accept-invitation', info.project.name);
  expect(writes(shared, 'u2', /join/)).toHaveLength(0);

  // B accepts (double click sends one join) and lands at the table; the game starts with both seats filled.
  await b.getByTestId('accept-invitation').dblclick();
  await expect(b).toHaveURL(/\/games\/chess\/play\/sess-1$/);
  expect(writes(shared, 'u2', 'POST /games/sessions/sess-1/join')).toHaveLength(1);
  await expect(b.getByTestId('chess-board')).toHaveAttribute('data-bottom', 'b', { timeout: 30_000 });

  // A's lobby becomes the board by polling; A plays 1.e4 and B sees it without reloading.
  await expect(a.getByTestId('chess-board')).toHaveAttribute('data-bottom', 'w', { timeout: 15_000 });
  await square(a, 'e2').click();
  await square(a, 'e4').click();
  await expect(square(b, 'e4')).toHaveAttribute('aria-label', 'e4, White pawn, last move', { timeout: 15_000 });

  // Both return to the Hub and resume. B's turn comes first in Continue playing.
  await b.goto('/games');
  const bRow = b.getByTestId('my-game-sess-1');
  await expect(bRow).toContainText('Your move (Black)', { timeout: 30_000 });
  await expect(bRow).toContainText('You play Black');
  await expect(b.getByTestId('hub-summary')).toContainText('your turn in 1');
  await b.locator('#continue-playing').screenshot({ path: resolve(OUT, `03-active-sessions-${info.project.name}.png`) });
  await a.goto('/games');
  await expect(a.getByTestId('my-game-sess-1')).toContainText('Grace Hopper to move (Black)', { timeout: 30_000 });
  await a.getByRole('link', { name: 'Resume: Chess' }).click();
  await expect(a).toHaveURL(/\/games\/chess\/play\/sess-1$/);
  await b.getByRole('link', { name: 'Play your turn: Chess' }).click();
  await expect(b.getByTestId('chess-board')).toBeVisible();

  // B refreshes the old notification link: already at the table, nothing joined again.
  await b.goto(`/city?gameSession=sess-1&invite=${inviteId}`);
  await expect(b.getByTestId('invite-link-joined')).toContainText("You're already at this Chess table.", { timeout: 30_000 });
  expect(writes(shared, 'u2', /join/)).toHaveLength(1);
  // Back to the city from the Hub uses the existing city link with the plaza as the place.
  await b.goto('/games');
  await expect(b.getByRole('link', { name: 'Visit the Games Zone in the city' })).toHaveAttribute('href', /\/city\/?\?district=plaza/);

  expect(sockets).toEqual([]); // WebSocket stays off
  expect(requests.filter((u) => /three|\/city\/assets\//.test(u))).toEqual([]); // no city/3D code on web game routes
});

test('decline, cancellation by the host, stale links and history', async ({ browser }, info) => {
  const shared = newShared();
  const a = await pageFor(browser, shared, 'u1');
  const b = await pageFor(browser, shared, 'u2');
  const c = await pageFor(browser, shared, 'u3');

  // A sets up a Ludo table for Grace and Lin.
  await a.goto('/games');
  await a.getByTestId('open-invite-friends').click({ timeout: 30_000 });
  const dialog = a.getByRole('dialog', { name: 'Play with friends' });
  await dialog.getByRole('radio', { name: /Ludo/ }).check();
  await dialog.getByTestId('friend-u2').check();
  await dialog.getByTestId('friend-u3').check();
  await dialog.getByTestId('send-invitations').click();
  await expect(dialog.getByText('2 invitations sent.', { exact: false })).toBeVisible();
  expect(writes(shared, 'u1', /\/invitations$/).map((w) => w.body)).toEqual([{ connectionId: 'u2' }, { connectionId: 'u3' }]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const [inviteB, inviteC] = shared.invites;

  // B declines from the Hub.
  await b.goto('/games');
  await b.getByRole('button', { name: "Decline Ada Lovelace's Ludo invitation" }).click({ timeout: 30_000 });
  await expect(b.getByText('You declined the Ludo invitation from Ada Lovelace.')).toBeVisible();
  await expect(b.getByText(/No invitations right now/)).toBeVisible();
  expect(writes(shared, 'u2', /decline$/)).toHaveLength(1);

  // A leaves the table (confirmation first): as the one who set it up, that cancels it for everyone.
  await a.reload();
  await a.getByRole('button', { name: 'Leave the Ludo table' }).click({ timeout: 30_000 });
  await a.getByRole('button', { name: 'Leave table' }).click();
  await expect(a.getByText(/No games in progress/)).toBeVisible();
  expect(writes(shared, 'u1', /\/leave$/)).toHaveLength(1);

  // Lin opens the now-stale notification link: one neutral message, nothing joined.
  await c.goto(`/city?gameSession=${inviteC!.sessionId}&invite=${inviteC!.id}`);
  await expect(c.getByTestId('invite-link-unavailable')).toBeVisible({ timeout: 30_000 });
  await shot(c, '12-cancelled-invitation', info.project.name);
  // B's declined link says the same.
  await b.goto(`/city?gameSession=${inviteB!.sessionId}&invite=${inviteB!.id}`);
  await expect(b.getByTestId('invite-link-unavailable')).toBeVisible({ timeout: 30_000 });
  expect(writes(shared, 'u3', /join/)).toHaveLength(0);

  // A's history shows the cancelled table.
  await a.goto('/games/history');
  await expect(a.getByTestId(`history-${inviteC!.sessionId}`)).toContainText('Cancelled', { timeout: 30_000 });
  await shot(a, '08-history', info.project.name);
});

test('invalid and signed-out notification links reveal nothing and join nothing', async ({ browser }, info) => {
  const shared = newShared();
  const a = await pageFor(browser, shared, 'u1');
  await a.goto(`/city?gameSession=${encodeURIComponent('../../admin')}&invite=x`);
  await expect(a).toHaveURL(/\/games\/invitations\?/);
  await expect(a.getByText(/This invitation link isn.t valid/)).toBeVisible({ timeout: 30_000 });
  await shot(a, '12-invalid-invitation', info.project.name);
  await a.goto('/city?gameSession=sess-404&invite=inv-404');
  await expect(a.getByTestId('invite-link-unavailable')).toBeVisible({ timeout: 30_000 });

  const anon = await pageFor(browser, shared, null);
  await anon.goto('/city?gameSession=sess-9&invite=inv-9');
  await expect(anon.getByText(/Sign in to see this game invitation/)).toBeVisible({ timeout: 30_000 });
  await expect(anon.locator('.game-page').getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', `/login?next=${encodeURIComponent('/games/invitations?gameSession=sess-9&invite=inv-9')}`);
  expect(shared.writes).toEqual([]);
});

test('City Games Zone (non-3D directory) links to the web Hub and games', async ({ browser }, info) => {
  const shared = newShared();
  const a = await pageFor(browser, shared, 'u1');
  await a.goto('/city/?renderer=2d&district=plaza');
  const hubButton = a.getByRole('button', { name: /Grooveli Games Hub/ });
  await expect(hubButton).toBeVisible({ timeout: 30_000 });
  await expect(hubButton).toContainText('games ready to play on Grooveli web');
  await hubButton.click();
  const hub = a.getByRole('dialog', { name: 'Grooveli Games Hub' });
  await expect(hub.getByRole('link', { name: /Open the Games Hub/ })).toHaveAttribute('href', /\/games\?from=city&district=plaza$/);
  await shot(a, '10-city-games-zone', info.project.name);
  await hub.getByRole('button', { name: /^Chess/ }).click();
  const chess = a.getByRole('dialog', { name: 'Chess' });
  await expect(chess.getByRole('link', { name: /Play Chess on Grooveli web/ })).toHaveAttribute('href', /\/games\/chess\?from=city&district=plaza$/);
  await shot(a, '10-city-game-panel', info.project.name);
  // The web origin comes from the city's VITE_WEB_URL (set per deployment; this test build uses the default),
  // so the same path is opened on the test server.
  const href = (await chess.getByRole('link', { name: /Play Chess on Grooveli web/ }).getAttribute('href'))!;
  await a.goto(new URL(href).pathname + new URL(href).search);
  await expect(a).toHaveURL(/\/games\/chess\?from=city&district=plaza$/);
  await expect(a.getByRole('heading', { name: 'Chess', level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(shared.writes).toEqual([]); // the city starts nothing
});

test('Games Hub on a phone: no overflow, games first, sessions and invitations reachable @mobile', async ({ browser }, info) => {
  const shared = newShared();
  const host = await pageFor(browser, shared, 'u1');
  await host.goto('/games');
  await host.getByTestId('open-invite-friends').click({ timeout: 30_000 });
  const dialog = host.getByRole('dialog', { name: 'Play with friends' });
  await dialog.getByRole('radio', { name: /Chess/ }).check();
  await dialog.getByTestId('friend-u2').check();
  await dialog.getByTestId('send-invitations').click();
  await expect(dialog.getByText('Invitation sent. Your friend will find it', { exact: false })).toBeVisible();

  const phone = await pageFor(browser, shared, 'u2', { width: 412, height: 915 });
  await phone.goto('/games');
  await expect(phone.getByRole('heading', { name: 'Games Hub', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(phone.getByTestId('hub-summary')).toContainText('1 invitation');
  const first = await phone.getByTestId('game-card-chess').boundingBox();
  expect(first!.y).toBeLessThan(915);
  expect(await noHorizontalOverflow(phone)).toBe(true);
  await shot(phone, '01-hub-mobile', info.project.name);
  await phone.getByTestId('hub-summary').getByRole('link', { name: '1 invitation' }).click();
  await expect(phone.getByRole('button', { name: "Accept Ada Lovelace's Chess invitation" })).toBeInViewport();
  await phone.goto(`/games/invitations?gameSession=sess-1&invite=${shared.invites[0]!.id}`);
  await expect(phone.getByTestId('invite-link-pending')).toBeVisible({ timeout: 30_000 });
  expect(await noHorizontalOverflow(phone)).toBe(true);
  await shot(phone, '06-accept-invitation-mobile', info.project.name);
});

// G06.1 Games Arena redesign: every arena page at the required widths, with no sideways scrolling, one page
// heading, no unlabelled images, and no 3D city, Three.js or WebSocket traffic. Screenshots: visual/out/g061-arena.
test('Games Arena pages fit 320–1920 px without horizontal scrolling and load no 3D city or WebSocket', async ({ browser }) => {
  test.setTimeout(420_000);
  const ARENA = resolve(__dirname, '..', 'visual', 'out', 'g061-arena');
  mkdirSync(ARENA, { recursive: true });
  const shared = newShared();
  // A chess game in progress (u1 white, u2 black) and a table waiting for friends (u1 alone).
  shared.games.set('sess-live', { id: 'sess-live', gameId: 'chess', mode: 'invite-friend', createdBy: 'u1', status: 'active', players: ['u1', 'u2'], run: CHESS.castling!, ply: 4, seq: 4, seats: { w: 'u1', b: 'u2' }, result: null });
  shared.games.set('sess-wait', { id: 'sess-wait', gameId: 'ludo', mode: 'invite-friend', createdBy: 'u1', status: 'waiting', players: ['u1'], run: CHESS.opening!, ply: 0, seq: 0, seats: null, result: null });
  shared.invites.push({ id: 'inv-arena', sessionId: 'sess-wait', from: 'u1', to: 'u2' });
  const PAGES: [string, string, string | RegExp][] = [
    ['hub', '/games', 'Games Hub'],
    ['chess-entry', '/games/chess', 'Chess'],
    ['draughts-unavailable', '/games/international-draughts', 'International Draughts'],
    ['ludo-entry', '/games/ludo', 'Ludo'],
    ['movers-entry', '/games/grooveli-movers', 'Grooveli Movers'],
    ['pool-coming-soon', '/games/pool', 'Pool'],
    ['history', '/games/history', /history/i],
    ['invitations', '/games/invitations', /invitations/i],
    ['chess-match', '/games/chess/play/sess-live', 'Chess'],
    ['waiting-lobby', '/games/ludo/play/sess-wait', 'Ludo'],
  ];
  const WIDTHS: [number, number][] = [[320, 720], [375, 812], [390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]];
  const cls: Record<string, number> = {};
  const shiftSources: Record<string, string[]> = {};
  const siteHeader: Record<string, number> = {};
  for (const [width, height] of WIDTHS) {
    const page = await pageFor(browser, shared, 'u1', { width, height });
    // Cumulative layout shift of each load (shifts not caused by input), read once the page has settled.
    await page.addInitScript(() => {
      type Shift = { value: number; hadRecentInput: boolean; sources?: { node?: Node; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] };
      const w = window as unknown as { __cls: number; __chrome: number; __shifts: string[] };
      w.__cls = 0;
      w.__chrome = 0;
      w.__shifts = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as Shift[]) {
          if (e.hadRecentInput) continue;
          // Shifts caused by the shared site header (an element inside it actually moved; everything below it
          // then moves too) are counted separately: the header is site chrome outside the games pages.
          const chrome = (e.sources ?? []).some(
            (x) => x.node instanceof Element && !!x.node.closest('.site-header') && (x.previousRect.y !== x.currentRect.y || x.previousRect.height !== x.currentRect.height),
          );
          if (chrome) w.__chrome += e.value;
          else w.__cls += e.value;
          const what = (e.sources ?? []).map((x) => `${x.node instanceof Element ? `${x.node.tagName.toLowerCase()}.${x.node.className}`.slice(0, 60) : 'text'} y${Math.round(x.previousRect.y)}→${Math.round(x.currentRect.y)}`);
          w.__shifts.push(`${chrome ? 'site-header ' : ''}${e.value.toFixed(3)} ${what.join(' | ')}`);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const heavy: string[] = [];
    page.on('request', (r) => /three|\/city\/|\.glb|\.gltf|\.ktx2/i.test(r.url()) && heavy.push(r.url()));
    page.on('websocket', (ws) => heavy.push(ws.url()));
    for (const [name, path, h1] of PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('navigation', { name: 'Games Arena' })).toBeVisible();
      expect(await page.locator('h1').count(), `${name} @${width}`).toBe(1);
      expect(await page.locator('svg[role="img"]:not([aria-label]):not([aria-labelledby])').count(), `${name} @${width}`).toBe(0);
      expect(await noHorizontalOverflow(page), `${name} @${width}`).toBe(true);
      await page.waitForTimeout(400);
      const { shift, chrome, shifts } = await page.evaluate(() => {
        const w = window as unknown as { __cls: number; __chrome: number; __shifts: string[] };
        return { shift: w.__cls, chrome: w.__chrome, shifts: w.__shifts };
      });
      cls[`${name}@${width}`] = Math.round(shift * 1000) / 1000;
      if (chrome) siteHeader[`${name}@${width}`] = Math.round(chrome * 1000) / 1000;
      if (shift + chrome >= 0.01) shiftSources[`${name}@${width}`] = shifts;
      expect(shift, `layout shift ${name} @${width}: ${shifts.join(' ; ')}`).toBeLessThan(0.1); // games content: "good" Core Web Vitals threshold
      await page.screenshot({ path: resolve(ARENA, `${name}-${width}.png`), fullPage: width <= 390 || width >= 1440 });
    }
    expect(heavy, `@${width}`).toEqual([]);
    await page.context().close();
  }
  writeFileSync(resolve(ARENA, 'layout-shift.json'), JSON.stringify({ cls, siteHeader, sources: shiftSources }, null, 2));
  expect(shared.writes).toEqual([]); // looking around starts, joins or sends nothing
});
