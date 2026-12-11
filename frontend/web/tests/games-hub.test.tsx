/**
 * Games Hub, invitations, history and notification links (G06).
 *
 * The games and social services are fakes answering with payloads shaped like
 * backend games.service.ts (toApi, invitations) and social.service.ts
 * (/me/connections: ids only; /social/people: discoverable profiles). Every
 * write is counted so the tests can prove nothing is sent twice, nothing is
 * joined without Accept, and nothing private is requested before sign-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, adaptGameInvitations, adaptGameSession, createSessionEpoch, type GameInvitation, type GameSession, type GamesService } from '@grooveli/frontend-domain/api';

// ── Controlled mode, account, catalogue, services and URL ─────────────────
const state = vi.hoisted(() => ({
  dataMode: 'api' as 'api' | 'mock',
  userId: 'user-me' as string,
  authStatus: 'authenticated' as string,
  catalogue: { data: undefined as { id: string; availability: string; message?: string }[] | undefined, isError: false },
  search: '' as string,
}));
vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: new Proxy(actual.config, { get: (t, k) => (k === 'dataMode' ? state.dataMode : t[k as keyof typeof t]) }) };
});
const epoch = createSessionEpoch();
const authValue = () =>
  state.dataMode === 'api' ? { status: state.authStatus, epoch, session: state.authStatus === 'authenticated' ? { user: { id: state.userId } } : null, refresh: vi.fn() } : null;
vi.mock('@/lib/auth/api-auth', () => ({ useOptionalAuth: () => authValue(), useAuth: () => authValue() }));
const svc = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
const social = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock('@/lib/api/runtime', () => ({
  getGamesService: () => {
    if (state.dataMode !== 'api') throw new Error('Playable games need the live Grooveli Games service (API mode).');
    return svc as unknown as GamesService;
  },
  getSocialService: () => social,
}));
vi.mock('@/lib/api/hooks', () => ({
  useGamesCatalogue: () => ({ data: state.catalogue.data, isError: state.catalogue.isError, isFetching: false, refetch: vi.fn() }),
}));
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/games',
  useSearchParams: () => new URLSearchParams(state.search),
  notFound: () => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
}));

const { GamesHub } = await import('@/components/games/hub/games-hub');
const { GamesCatalogue } = await import('@/components/games/games-catalogue');
const { InvitationsPage } = await import('@/components/games/hub/invitations');
const { GameHistoryPage } = await import('@/components/games/hub/game-history');
const { InviteFriendsDialog } = await import('@/components/games/hub/friend-invite');
const { WaitingLobby } = await import('@/components/games/multiplayer/waiting-lobby');
const H = await import('@/lib/games/hub');

// ── Payloads (shaped like backend games.service.ts toApi) ─────────────────
const ME = 'user-me';
const ADA = 'user-ada';
const GRACE = 'user-grace';
const LIN = 'user-lin';
const NAMES: Record<string, string> = { [ME]: 'Me', [ADA]: 'Ada Lovelace', [GRACE]: 'Grace Hopper', [LIN]: 'Lin Wei' };
const players = (ids: string[]) => ids.map((p) => ({ playerId: p, displayName: NAMES[p] ?? 'Player' }));
const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function chessWire(id: string, o: { status?: 'active' | 'finished'; myTurn?: boolean; result?: { outcomes: Record<string, string>; reason: string } } = {}) {
  const status = o.status ?? 'active';
  const turn = o.myTurn === false ? 'b' : 'w';
  return {
    sessionId: id,
    gameId: 'chess',
    status,
    // The backend promises no player order: Ada is listed first though Me plays White.
    players: players([ADA, ME]),
    state: {
      seats: { w: ME, b: ADA },
      toMove: status === 'active' ? [turn] : [],
      yourSeats: ['w'],
      clocksMs: { w: 600_000, b: 600_000 },
      drawOfferBy: null,
      seq: 3,
      fen: FEN.replace(' w ', ` ${turn} `),
      turn,
      check: false,
      san: [],
      ...(o.result ? { result: o.result } : {}),
    },
  };
}
const waitingWire = (id: string, gameId: 'chess' | 'checkers' | 'ludo', ids: string[]) => ({ sessionId: id, gameId, status: 'waiting', players: players(ids) });
const cancelledWire = (id: string) => ({ sessionId: id, gameId: 'checkers', status: 'cancelled', players: players([ME]) });
const S = (dto: unknown): GameSession => adaptGameSession(dto, 'test');
const inviteDto = (o: Partial<{ inviteId: string; sessionId: string; gameId: string; from: string; players: number; maxPlayers: number }> = {}) => ({
  inviteId: o.inviteId ?? 'inv-1',
  sessionId: o.sessionId ?? 'sess-l',
  gameId: o.gameId ?? 'ludo',
  from: { playerId: o.from ?? ADA, displayName: NAMES[o.from ?? ADA]! },
  players: o.players ?? 1,
  maxPlayers: o.maxPlayers ?? 4,
  createdAt: '2026-12-10T09:30:00.000Z',
});
const INV = (list: ReturnType<typeof inviteDto>[]): GameInvitation[] => adaptGameInvitations({ invitations: list });
const profile = (id: string) => ({ id, name: NAMES[id]!, headline: 'Engineer', district: 'tech', avatar: { body: 1, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 }, interests: [] });
const reject = (category: ConstructorParameters<typeof ApiError>[0]['category'], message = 'x', status?: number) => new ApiError({ category, operation: 'test', message, ...(status ? { status } : {}) });

let qc: QueryClient;
const renderWith = (ui: ReactNode) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
const press = (el: Element) => act(async () => void fireEvent.click(el));

beforeEach(() => {
  state.dataMode = 'api';
  state.userId = ME;
  state.authStatus = 'authenticated';
  state.search = '';
  state.catalogue = {
    data: [
      { id: 'chess', availability: 'available' },
      // The backend keeps Draughts off until its capture defect is fixed: the Hub follows the catalogue.
      { id: 'checkers', availability: 'coming-soon' },
      { id: 'ludo', availability: 'available' },
      { id: 'pool', availability: 'coming-soon' },
      { id: 'puzzle', availability: 'available' },
    ],
    isError: false,
  };
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const k of Object.keys(svc)) delete svc[k];
  for (const k of Object.keys(social)) delete social[k];
  svc.listMySessions = vi.fn(async (statuses: string[]) => (statuses.includes('finished') ? [] : []));
  svc.listInvitations = vi.fn(async () => []);
  svc.getSession = vi.fn(async () => {
    throw reject('not-found');
  });
  social.listConnections = vi.fn(async () => [
    { profileId: ADA, status: 'connected' },
    { profileId: GRACE, status: 'connected' },
    { profileId: LIN, status: 'pending', direction: 'sent' },
    { profileId: 'user-hidden', status: 'connected' },
  ]);
  social.listPeople = vi.fn(async () => ({ items: [profile(ADA), profile(GRACE), profile(LIN)], page: 1, pageSize: 100, total: 3, hasNextPage: false }));
  push.mockReset();
});
afterEach(() => {
  qc.clear();
  vi.useRealTimers();
});

// ── Pure helpers ─────────────────────────────────────────────────────────
describe('hub helpers', () => {
  it('reads seats from the seat map, never from the order of players', () => {
    const s = H.summariseSession(S(chessWire('c1')), ME);
    expect(s).toMatchObject({ game: 'Chess', seats: 'You play White', status: 'Your move (White)', tone: 'your-turn', participants: 'You, Ada Lovelace', action: 'Play your turn' });
    const theirs = H.summariseSession(S(chessWire('c2', { myTurn: false })), ME);
    expect(theirs).toMatchObject({ status: 'Ada Lovelace to move (Black)', tone: 'active', action: 'Resume' });
  });

  it('describes a waiting table without guessing its mode, host or size beyond the game rules', () => {
    const s = H.summariseSession(S(waitingWire('w1', 'ludo', [GRACE, ME])), ME);
    expect(s).toMatchObject({ status: 'Waiting for players · 2 of up to 4 joined', tone: 'waiting', seats: null, action: 'Open lobby', participants: 'You, Grace Hopper' });
    expect(JSON.stringify(s)).not.toMatch(/host|invite-friend|matchmaking/i);
  });

  it('lists your-turn games first and otherwise keeps the server order', () => {
    const a = S(chessWire('a', { myTurn: false }));
    const b = S(waitingWire('b', 'ludo', [ME]));
    const c = S(chessWire('c'));
    expect(H.orderForContinue([a, b, c]).map((s) => s.sessionId)).toEqual(['c', 'a', 'b']);
  });

  it('summarises results as recorded: win, loss, cancellation', () => {
    const won = S(chessWire('f1', { status: 'finished', myTurn: false, result: { outcomes: { [ME]: 'win', [ADA]: 'loss' }, reason: 'checkmate' } }));
    expect(H.historyEntry(won, ME)).toMatchObject({ headline: 'You won', tone: 'win' });
    expect(H.historyEntry(won, ADA)).toMatchObject({ tone: 'loss' });
    expect(H.historyEntry(S(cancelledWire('x')), ME)).toMatchObject({ headline: 'Cancelled', tone: 'neutral' });
  });

  it('maps every invitation outcome without claiming delivery', () => {
    expect(H.inviteState({ status: 'applied', value: { inviteId: 'i' } })).toBe('sent');
    expect(H.inviteState({ status: 'conflict', error: reject('conflict', 'Already invited') })).toBe('already');
    expect(H.inviteState({ status: 'rejected', error: reject('forbidden', 'You can only invite your connections') })).toBe('not-connected');
    expect(H.inviteState({ status: 'rejected', error: reject('invalid-state', 'This session is not taking invitations') })).toBe('closed');
    expect(H.inviteState({ status: 'uncertain', error: reject('unavailable', 'x', 502) })).toBe('uncertain');
    expect(H.INVITE_STATE_TEXT.sent).toBe('Invitation sent');
    expect(Object.values(H.INVITE_STATE_TEXT).join(' ')).not.toMatch(/\b(delivered|seen|read)\b/i);
  });

  it('explains why an invitation can no longer be accepted', () => {
    expect(H.acceptFeedback({ status: 'rejected', error: reject('invalid-state') })?.text).toMatch(/full or the game has started/);
    expect(H.acceptFeedback({ status: 'rejected', error: reject('not-found') })?.text).toMatch(/no longer available/);
    expect(H.acceptFeedback({ status: 'uncertain', error: reject('unavailable', 'x', 504) })?.text).toMatch(/couldn't confirm whether you joined/);
    expect(H.acceptFeedback({ status: 'applied', value: null })).toBeNull();
  });

  it('resolves a notification link only against the account’s own invitations and games', () => {
    const invs = INV([inviteDto({ inviteId: 'inv-1', sessionId: 'sess-l' })]);
    const mine = [S(waitingWire('sess-j', 'chess', [ADA, ME]))];
    expect(H.resolveInviteLink({ sessionId: 'sess-l', inviteId: 'inv-1' }, invs, mine)).toMatchObject({ kind: 'pending' });
    expect(H.resolveInviteLink({ sessionId: 'sess-l', inviteId: 'inv-other' }, invs, mine)).toEqual({ kind: 'unavailable' });
    expect(H.resolveInviteLink({ sessionId: 'sess-j', inviteId: 'inv-9' }, invs, mine)).toMatchObject({ kind: 'joined' });
    expect(H.resolveInviteLink({ sessionId: 'sess-unknown', inviteId: null }, invs, mine)).toEqual({ kind: 'unavailable' });
  });

  it('offers only connected, nameable friends (never a raw id, never yourself)', () => {
    const { friends, connectedIds } = H.connectedFriends(
      [
        { profileId: ADA, status: 'connected' },
        { profileId: LIN, status: 'pending', direction: 'sent' },
        { profileId: ME, status: 'connected' },
        { profileId: 'user-hidden', status: 'connected' },
      ],
      [profile(ADA), profile(LIN)] as never,
      ME,
    );
    expect(friends.map((f) => f.name)).toEqual(['Ada Lovelace']);
    expect([...connectedIds].sort()).toEqual([ADA, 'user-hidden']);
  });
});

// ── Hub page ─────────────────────────────────────────────────────────────
describe('Games Hub', () => {
  it('shows every game with the platform’s availability: Draughts follows the catalogue, Pool stays Coming soon', () => {
    renderWith(<GamesCatalogue />);
    const list = screen.getByRole('list', { name: 'Games' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    const card = (id: string) => screen.getByTestId(`game-card-${id}`);
    expect(within(card('chess')).getByText('Ready to play')).toBeInTheDocument();
    expect(within(card('chess')).getByRole('link', { name: 'Play Chess' })).toHaveAttribute('href', '/games/chess');
    expect(within(card('checkers')).getByText('Coming soon')).toBeInTheDocument();
    expect(within(card('checkers')).queryByRole('link', { name: /Play/ })).toBeNull();
    expect(within(card('pool')).getByText('Coming soon')).toBeInTheDocument();
    expect(within(card('pool')).queryByRole('link')).toBeNull();
    expect(within(card('puzzle')).getByText('Single player · Puzzle')).toBeInTheDocument();
    expect(document.querySelectorAll('img[src], image')).toHaveLength(0); // art is inline vector only
    expect(screen.queryByText(/computer opponent|rating|leaderboard|achievement/i)).toBeNull();
  });

  it('shows Draughts as ready when the platform switches it on (nothing hardcoded)', () => {
    state.catalogue.data = state.catalogue.data!.map((g) => (g.id === 'checkers' ? { ...g, availability: 'available' } : g));
    renderWith(<GamesCatalogue />);
    expect(within(screen.getByTestId('game-card-checkers')).getByRole('link', { name: 'Play International Draughts' })).toHaveAttribute('href', '/games/international-draughts');
  });

  it('signed out: a sign-in prompt and no private requests', () => {
    state.authStatus = 'anonymous';
    renderWith(<GamesHub />);
    expect(screen.getByRole('heading', { name: 'Games Hub', level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/Sign in to continue your games/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?next=%2Fgames');
    expect(svc.listMySessions).not.toHaveBeenCalled();
    expect(svc.listInvitations).not.toHaveBeenCalled();
  });

  it('while the session is being checked: the panels hold their place, hidden, and nothing private is requested', () => {
    state.authStatus = 'loading';
    renderWith(<GamesHub />);
    expect(screen.getByTestId('hub-panels-pending')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByText(/Sign in to continue your games/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Continue playing' })).toBeNull();
    expect(svc.listMySessions).not.toHaveBeenCalled();
    expect(svc.listInvitations).not.toHaveBeenCalled();
  });

  it('mock mode: a demo notice, the catalogue, and no games requests', () => {
    state.dataMode = 'mock';
    renderWith(<GamesHub />);
    expect(screen.getByText(/cannot start or simulate a game, invitation or result/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(5);
    expect(screen.queryByText('Continue playing')).toBeNull();
    expect(svc.listMySessions).not.toHaveBeenCalled();
  });

  it('signed in: continue playing, invitations and history, from one request each', async () => {
    svc.listMySessions = vi.fn(async () => [S(chessWire('c-1', { myTurn: false })), S(waitingWire('w-1', 'ludo', [ME])), S(chessWire('c-2'))]);
    svc.listInvitations = vi.fn(async () => INV([inviteDto()]));
    renderWith(<GamesHub />);
    const mine = await screen.findByTestId('my-games');
    const rows = within(mine).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['my-game-c-2', 'my-game-c-1', 'my-game-w-1']);
    expect(within(rows[0]!).getByRole('link', { name: 'Play your turn: Chess' })).toHaveAttribute('href', '/games/chess/play/c-2');
    expect(within(rows[2]!).getByRole('link', { name: 'Open lobby: Ludo' })).toHaveAttribute('href', '/games/ludo/play/w-1');
    expect(await screen.findByText('Ada Lovelace invited you to Ludo')).toBeInTheDocument();
    expect(screen.getByTestId('hub-summary')).toHaveTextContent('3 games in progress · your turn in 1');
    expect(screen.getByRole('link', { name: 'Game history' })).toHaveAttribute('href', '/games/history');
    expect(screen.getByRole('link', { name: 'Past games' })).toHaveAttribute('href', '/games/history');
    expect(screen.getByRole('link', { name: 'Visit the Games Zone in the city' }).getAttribute('href')).toContain('district=plaza');
    expect(svc.listMySessions).toHaveBeenCalledTimes(1);
    expect(svc.listInvitations).toHaveBeenCalledTimes(1);
    expect(svc.createSession).toBeUndefined(); // nothing is ever created by opening the Hub
  });

  it('leaving a waiting table needs a confirmation and is sent once', async () => {
    svc.listMySessions = vi.fn(async () => [S(waitingWire('w-1', 'chess', [ME]))]);
    svc.leave = vi.fn(async () => ({ sessionId: 'w-1', status: 'cancelled' }));
    renderWith(<GamesHub />);
    await press(await screen.findByRole('button', { name: 'Leave the Chess table' }));
    expect(screen.getByText(/leaving closes it for everyone/)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Leave table' });
    await press(confirm);
    if (confirm.isConnected) await press(confirm);
    await waitFor(() => expect(svc.leave).toHaveBeenCalledTimes(1));
    expect(svc.leave).toHaveBeenCalledWith('w-1');
    expect(await screen.findByText('You left this table')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Leave/ })).toBeNull();
  });

  it('a started game offers no Leave (resigning happens on the board)', async () => {
    svc.listMySessions = vi.fn(async () => [S(chessWire('c-1'))]);
    renderWith(<GamesHub />);
    await screen.findByTestId('my-game-c-1');
    expect(screen.queryByRole('button', { name: /Leave/ })).toBeNull();
  });
});

// ── Invitations ──────────────────────────────────────────────────────────
describe('pending invitations', () => {
  it('accepting joins once, on the press, then opens the table', async () => {
    svc.listInvitations = vi.fn(async () => INV([inviteDto()]));
    let resolveJoin: (v: GameSession) => void = () => {};
    svc.join = vi.fn(() => new Promise<GameSession>((r) => (resolveJoin = r)));
    renderWith(<InvitationsPage />);
    const accept = await screen.findByRole('button', { name: "Accept Ada Lovelace's Ludo invitation" });
    expect(svc.join).not.toHaveBeenCalled();
    await press(accept);
    await press(accept);
    expect(svc.join).toHaveBeenCalledTimes(1);
    expect(svc.join).toHaveBeenCalledWith('sess-l');
    await act(async () => resolveJoin(S(waitingWire('sess-l', 'ludo', [ADA, ME]))));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/games/ludo/play/sess-l'));
  });

  it('a table that filled or started can’t be joined: explained, lists refreshed, nothing retried', async () => {
    svc.listInvitations = vi.fn(async () => INV([inviteDto()]));
    svc.join = vi.fn(async () => {
      throw reject('invalid-state', 'This session is full or has started', 409);
    });
    renderWith(<InvitationsPage />);
    await press(await screen.findByRole('button', { name: /^Accept/ }));
    expect(await screen.findByText(/already full or the game has started/)).toBeInTheDocument();
    expect(svc.join).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    await waitFor(() => expect(svc.listInvitations.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('declining sends one request and confirms', async () => {
    svc.listInvitations = vi.fn(async () => INV([inviteDto()]));
    svc.declineInvitation = vi.fn(async () => {
      svc.listInvitations = vi.fn(async () => []); // the refreshed list no longer has it
      return { inviteId: 'inv-1', declined: true };
    });
    renderWith(<InvitationsPage />);
    await press(await screen.findByRole('button', { name: "Decline Ada Lovelace's Ludo invitation" }));
    expect(svc.declineInvitation).toHaveBeenCalledTimes(1);
    expect(svc.declineInvitation).toHaveBeenCalledWith('inv-1');
    expect(await screen.findByText(/You declined the Ludo invitation from Ada Lovelace/)).toBeInTheDocument();
    await waitFor(() => expect(svc.listInvitations).toHaveBeenCalled());
    expect(await screen.findByText('No pending invitations')).toBeInTheDocument();
    expect(screen.getByText(/You declined the Ludo invitation from Ada Lovelace/)).toBeInTheDocument(); // confirmation outlives the emptied list
    expect(svc.join).toBeUndefined();
  });

  it('a stale invitation that has gone says so when declined', async () => {
    svc.listInvitations = vi.fn(async () => INV([inviteDto()]));
    svc.declineInvitation = vi.fn(async () => {
      throw reject('not-found', 'Invitation not found', 404);
    });
    renderWith(<InvitationsPage />);
    await press(await screen.findByRole('button', { name: /^Decline/ }));
    expect(await screen.findByText(/had already gone/)).toBeInTheDocument();
  });

  it('empty and error states', async () => {
    renderWith(<InvitationsPage />);
    expect(await screen.findByText('No pending invitations')).toBeInTheDocument();
    qc.clear();
    svc.listInvitations = vi.fn(async () => {
      throw reject('server', 'boom', 500);
    });
    renderWith(<InvitationsPage />);
    expect(await screen.findByText("We couldn't load your invitations")).toBeInTheDocument();
  });
});

describe('notification links (/city?gameSession=…&invite=… → /games/invitations)', () => {
  it('shows the opened invitation first and waits for Accept or Decline', async () => {
    state.search = '?gameSession=sess-2&invite=inv-2';
    svc.listInvitations = vi.fn(async () => INV([inviteDto(), inviteDto({ inviteId: 'inv-2', sessionId: 'sess-2', gameId: 'chess', from: GRACE, maxPlayers: 2 })]));
    svc.join = vi.fn();
    renderWith(<InvitationsPage />);
    expect(await screen.findByTestId('invite-link-pending')).toHaveTextContent(/Nothing happens until you choose/);
    const items = within(screen.getByTestId('invitation-list')).getAllByRole('listitem');
    expect(items[0]).toHaveAttribute('data-testid', 'invitation-inv-2');
    expect(items[0]).toHaveTextContent('Grace Hopper invited you to Chess');
    expect(items[0]).toHaveTextContent('1 of 2 seats taken');
    expect(svc.join).not.toHaveBeenCalled();
    expect(svc.getSession).not.toHaveBeenCalled(); // an id is not authorisation: the session is never fetched
  });

  it('after accepting (refresh or Back), the link finds you at the table and joins nothing again', async () => {
    state.search = '?gameSession=sess-l&invite=inv-1';
    svc.listMySessions = vi.fn(async () => [S(waitingWire('sess-l', 'ludo', [ADA, ME]))]);
    svc.join = vi.fn();
    renderWith(<InvitationsPage />);
    expect(await screen.findByTestId('invite-link-joined')).toHaveTextContent("You're already at this Ludo table.");
    expect(screen.getByRole('link', { name: 'Open lobby' })).toHaveAttribute('href', '/games/ludo/play/sess-l');
    expect(svc.join).not.toHaveBeenCalled();
  });

  it('a cancelled, started, declined or unknown invitation shows one neutral message', async () => {
    state.search = '?gameSession=sess-gone&invite=inv-gone';
    renderWith(<InvitationsPage />);
    expect(await screen.findByTestId('invite-link-unavailable')).toHaveTextContent('This invitation is no longer available.');
  });

  it('a malformed link is rejected without any lookup by its ids', async () => {
    state.search = `?gameSession=${encodeURIComponent('../../admin')}&invite=x`;
    renderWith(<InvitationsPage />);
    expect(await screen.findByText(/This invitation link isn.t valid/)).toBeInTheDocument();
    expect(screen.queryByTestId('invite-link-unavailable')).toBeNull();
  });

  it('signed out: nothing about the invitation is shown or fetched; sign-in returns to the validated link', () => {
    state.authStatus = 'anonymous';
    state.search = '?gameSession=sess-2&invite=inv-2&next=https://evil.test';
    renderWith(<InvitationsPage />);
    expect(screen.getByText(/Sign in to see this game invitation/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/login?next=${encodeURIComponent('/games/invitations?gameSession=sess-2&invite=inv-2')}`);
    expect(svc.listInvitations).not.toHaveBeenCalled();
    expect(screen.queryByText(/Grace|Ada/)).toBeNull();
  });

  it('mock mode answers no invitation', () => {
    state.dataMode = 'mock';
    state.search = '?gameSession=sess-2&invite=inv-2';
    renderWith(<InvitationsPage />);
    expect(screen.getByText(/no invitations to answer/)).toBeInTheDocument();
  });
});

// ── Inviting friends ─────────────────────────────────────────────────────
async function openInviteDialog() {
  renderWith(<InviteFriendsDialog open onClose={() => {}} />);
  return screen.findByTestId('invite-friends');
}
const friendBox = (id: string) => screen.findByTestId(`friend-${id}`);

describe('inviting friends', () => {
  it('sets up one friend table and sends each invitation once, in order; "sent" is not "seen"', async () => {
    svc.createSession = vi.fn(async () => S(waitingWire('sess-new', 'ludo', [ME])));
    svc.invite = vi.fn(async (_s: string, id: string) => ({ inviteId: `inv-${id}` }));
    await openInviteDialog();
    await press(screen.getByRole('radio', { name: /Ludo/ }));
    expect(screen.getByRole('radio', { name: /International Draughts/ })).toBeDisabled(); // switched off by the catalogue
    await press(await friendBox(ADA));
    await press(await friendBox(GRACE));
    expect(screen.queryByTestId(`friend-${LIN}`)).toBeNull(); // pending, not connected
    expect(screen.getByText(/1 connection is not listed because their profile is hidden/)).toBeInTheDocument();
    const send = screen.getByTestId('send-invitations');
    expect(send).toHaveTextContent('Set up table and invite 2');
    await press(send);
    await press(send);
    await screen.findByText(/2 invitations sent/);
    expect(svc.createSession).toHaveBeenCalledTimes(1);
    expect(svc.createSession).toHaveBeenCalledWith('ludo', { mode: 'invite-friend' });
    expect(svc.invite.mock.calls).toEqual([
      ['sess-new', ADA],
      ['sess-new', GRACE],
    ]);
    await press(screen.getByTestId('open-friend-lobby'));
    expect(push).toHaveBeenCalledWith('/games/ludo/play/sess-new');
  });

  it('chess allows one friend', async () => {
    await openInviteDialog();
    await press(screen.getByRole('radio', { name: /Chess/ }));
    await press(await friendBox(ADA));
    expect(await friendBox(GRACE)).toBeDisabled();
    expect(screen.getByText(/Choose one connection/)).toBeInTheDocument();
  });

  it('partial success: the table exists, one invitation failed — no second table, recovery through the lobby', async () => {
    svc.createSession = vi.fn(async () => S(waitingWire('sess-new', 'ludo', [ME])));
    svc.invite = vi.fn(async (_s: string, id: string) => {
      if (id === GRACE) throw reject('forbidden', 'You can only invite your connections', 403);
      return { inviteId: 'inv-a' };
    });
    await openInviteDialog();
    await press(screen.getByRole('radio', { name: /Ludo/ }));
    await press(await friendBox(ADA));
    await press(await friendBox(GRACE));
    await press(screen.getByTestId('send-invitations'));
    expect(await screen.findByText('1 of 2 invitations were sent. See each friend below.')).toBeInTheDocument();
    expect(screen.getByText(/You can invite again from the lobby; no second table will be set up/)).toBeInTheDocument();
    expect(screen.getAllByText('Not sent: you can only invite your connections').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('send-invitations')).toBeNull();
    expect(svc.createSession).toHaveBeenCalledTimes(1);
    expect(svc.invite).toHaveBeenCalledTimes(2);
  });

  it('an unconfirmed table set-up sends no invitation and is never retried', async () => {
    svc.createSession = vi.fn(async () => {
      throw reject('unavailable', 'Bad gateway', 502);
    });
    svc.invite = vi.fn();
    await openInviteDialog();
    await press(screen.getByRole('radio', { name: /Ludo/ }));
    await press(await friendBox(ADA));
    await press(screen.getByTestId('send-invitations'));
    expect(await screen.findByText(/couldn't confirm whether the table was set up/)).toBeInTheDocument();
    expect(svc.createSession).toHaveBeenCalledTimes(1);
    expect(svc.invite).not.toHaveBeenCalled();
  });

  it('a table already waiting for that game is reused through its lobby, not duplicated', async () => {
    svc.listMySessions = vi.fn(async () => [S(waitingWire('sess-w', 'chess', [ME]))]);
    svc.createSession = vi.fn();
    await openInviteDialog();
    await press(screen.getByRole('radio', { name: /Chess/ }));
    expect(await screen.findByText(/You already have a Chess table waiting/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the lobby' })).toHaveAttribute('href', '/games/chess/play/sess-w');
    expect(screen.getByTestId('send-invitations')).toBeDisabled();
    expect(svc.createSession).not.toHaveBeenCalled();
  });

  it('no connections: explains and links to People', async () => {
    social.listConnections = vi.fn(async () => []);
    await openInviteDialog();
    expect(await screen.findByText(/You have no connections yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find people to connect with' })).toHaveAttribute('href', '/social/people');
  });

  it('from a waiting lobby: invites go to that table; a table that takes no invitations is explained', async () => {
    svc.invite = vi.fn(async () => {
      throw reject('invalid-state', 'This session is not taking invitations', 409);
    });
    const session = S(waitingWire('sess-m', 'ludo', [GRACE, ME])) as Extract<GameSession, { gameId: 'ludo' }>;
    renderWith(<WaitingLobby session={session} viewerId={ME} fetching={false} refreshError={false} onRefresh={() => {}} />);
    await press(screen.getByTestId('lobby-invite-toggle'));
    expect(screen.queryByTestId(`friend-${GRACE}`)).toBeNull(); // already at the table
    await press(await friendBox(ADA));
    await press(screen.getByTestId('lobby-send-invitations'));
    expect(await screen.findByText('No invitation was sent. See each friend below.')).toBeInTheDocument();
    expect(screen.getByText('Not sent: this table is no longer taking invitations')).toBeInTheDocument();
    expect(svc.invite).toHaveBeenCalledWith('sess-m', ADA);
    expect(svc.invite).toHaveBeenCalledTimes(1);
  });

  it('an account switch starts the form afresh', async () => {
    const { rerender } = renderWith(<InviteFriendsDialog open onClose={() => {}} />);
    await press(screen.getByRole('radio', { name: /Ludo/ }));
    await press(await friendBox(ADA));
    expect(await friendBox(ADA)).toBeChecked();
    state.userId = 'user-other';
    rerender(
      <QueryClientProvider client={qc}>
        <InviteFriendsDialog open onClose={() => {}} />
      </QueryClientProvider>,
    );
    expect(await friendBox(ADA)).not.toBeChecked();
  });
});

// ── History ──────────────────────────────────────────────────────────────
describe('game history', () => {
  it('lists finished and cancelled games with results and View links (limit stated)', async () => {
    svc.listMySessions = vi.fn(async () => [
      S(chessWire('f-1', { status: 'finished', myTurn: false, result: { outcomes: { [ME]: 'win', [ADA]: 'loss' }, reason: 'checkmate' } })),
      S(cancelledWire('x-1')),
    ]);
    renderWith(<GameHistoryPage />);
    const list = await screen.findByTestId('game-history');
    expect(svc.listMySessions).toHaveBeenCalledWith(['finished', 'cancelled'], expect.anything());
    const [won, cancelled] = within(list).getAllByRole('listitem');
    expect(won).toHaveTextContent('You won');
    expect(won).toHaveTextContent('You play White');
    expect(within(won!).getByRole('link', { name: 'View result: Chess' })).toHaveAttribute('href', '/games/chess/play/f-1');
    expect(cancelled).toHaveTextContent('Cancelled');
    expect(within(cancelled!).getByRole('link', { name: 'View: International Draughts' })).toHaveAttribute('href', '/games/international-draughts/play/x-1');
    expect(screen.getByText(/50 most recent finished or cancelled games/)).toBeInTheDocument();
    expect(screen.queryByText(/win rate|streak|rating|replay/i)).toBeNull();
  });

  it('empty and signed-out states', async () => {
    renderWith(<GameHistoryPage />);
    expect(await screen.findByText('No finished games yet')).toBeInTheDocument();
    qc.clear();
    state.authStatus = 'anonymous';
    renderWith(<GameHistoryPage />);
    expect(screen.getAllByText(/Sign in to see your past games/).length).toBeGreaterThan(0);
  });
});

// ── Routing and links ────────────────────────────────────────────────────
describe('routes and links', () => {
  it('the web app forwards invitation links from /city to /games/invitations (fixed destination)', async () => {
    const { default: nextConfig } = await import('../next.config.mjs');
    const redirects = await (nextConfig as { redirects: () => Promise<{ source: string; destination: string; has?: { type: string; key: string }[]; permanent: boolean }[]> }).redirects();
    expect(redirects).toEqual([
      { source: '/city', has: [{ type: 'query', key: 'gameSession' }], destination: '/games/invitations', permanent: false },
      { source: '/city/', has: [{ type: 'query', key: 'gameSession' }], destination: '/games/invitations', permanent: false },
    ]);
  });

  it('hub pages exist beside the game pages and never collide with a game slug', async () => {
    const { GAME_SLUGS } = await import('@/lib/games/catalogue');
    expect(Object.values(GAME_SLUGS)).not.toContain('invitations');
    expect(Object.values(GAME_SLUGS)).not.toContain('history');
    const inv = await import('@/app/(public)/games/invitations/page');
    const hist = await import('@/app/(public)/games/history/page');
    expect(typeof inv.default).toBe('function');
    expect(typeof hist.default).toBe('function');
  });
});
