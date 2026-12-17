/**
 * Grooveli Games Hub: plain-language summaries of sessions, invitations and
 * results, and the feedback for inviting, accepting and declining.
 *
 * Everything here reads the backend's session payload as it is. It has no
 * mode, table size, host or "last updated" field, so none of those is shown
 * or guessed: seats come from the referee's seat map (`play.seats`, never the
 * order of `players`), table size only from GAME_RULES for the game, and
 * "who set the table up" is never claimed.
 */
import {
  GAME_NAMES,
  GAME_RULES,
  type ApiConnection,
  type GameActionOutcome,
  type GameId,
  type GameInvitation,
  type GameSession,
} from '@grooveli/frontend-domain/api';
import type { SocialProfile } from '@grooveli/frontend-domain';
import { COLOUR_LABEL, summariseLudoResult, viewerColours, ludoTurnText } from './ludo';
import { SIDE_LABEL, summariseResult, turnText, viewerSides, type ActionFeedback } from './multiplayer';

/** Games that can be played with invited friends (Grooveli Movers is single-player; Pool has no engine). */
export const FRIEND_GAMES = ['chess', 'checkers', 'ludo'] as const;
export type FriendGameId = (typeof FRIEND_GAMES)[number];
export const isFriendGame = (id: unknown): id is FriendGameId => typeof id === 'string' && (FRIEND_GAMES as readonly string[]).includes(id);

/** Seats still free at a waiting friend table (from the game's rules, not the payload). */
export function openSeats(gameId: FriendGameId, players: number): number {
  return Math.max(0, GAME_RULES[gameId].maxPlayers - players);
}

/** How many friends one invitation round may include for a new table (the viewer takes one seat). */
export const inviteLimit = (gameId: FriendGameId) => GAME_RULES[gameId].maxPlayers - 1;

// ── Sessions ───────────────────────────────────────────────────────────────
export type SessionTone = 'your-turn' | 'waiting' | 'active' | 'finished' | 'cancelled';

export interface SessionSummary {
  game: string;
  /** "Waiting for players", "Your move", "Grace Hopper to move"… */
  status: string;
  tone: SessionTone;
  /** "You play White", "You play Red", "You play every colour" — from the seat map. */
  seats: string | null;
  /** Everyone at the table, the viewer as "You". */
  participants: string;
  /** Resume / open-lobby wording. */
  action: string;
}

function names(session: GameSession, viewerId: string): string {
  const list = session.players.map((p) => (p.playerId === viewerId ? 'You' : p.displayName.trim() || 'Player'));
  // "You" first so the line reads naturally; the rest keep the server's order.
  return [...list.filter((n) => n === 'You'), ...list.filter((n) => n !== 'You')].join(', ') || 'No players';
}

function seatText(session: GameSession): string | null {
  const play = session.play;
  if (!play) return null;
  if (session.gameId === 'puzzle') return null;
  if (session.kind === 'practice') return session.gameId === 'ludo' ? 'You play every colour' : 'You play both sides';
  if (session.gameId === 'ludo') {
    const mine = viewerColours(session).map((c) => COLOUR_LABEL[c]);
    return mine.length ? `You play ${mine.join(' and ')}` : null;
  }
  if (session.gameId === 'chess' || session.gameId === 'checkers') {
    const mine = viewerSides(session).map((s) => SIDE_LABEL[s]);
    return mine.length ? `You play ${mine.join(' and ')}` : null;
  }
  return null;
}

function activeStatus(session: GameSession, viewerId: string): { status: string; tone: SessionTone } {
  const mine = !!session.play?.myTurn;
  if (session.gameId === 'puzzle') {
    const b = session.board;
    return { status: b ? `Level ${b.level} of ${b.levelCount}` : 'In progress', tone: 'your-turn' };
  }
  if (session.gameId === 'ludo') return { status: ludoTurnText(session, viewerId) || 'In play', tone: mine ? 'your-turn' : 'active' };
  if (session.gameId === 'chess' || session.gameId === 'checkers') return { status: turnText(session) || 'In play', tone: mine ? 'your-turn' : 'active' };
  return { status: 'In play', tone: 'active' };
}

export function summariseSession(session: GameSession, viewerId: string): SessionSummary {
  const game = GAME_NAMES[session.gameId];
  const participants = names(session, viewerId);
  switch (session.status) {
    case 'waiting': {
      const n = session.players.length;
      const max = session.gameId === 'chess' || session.gameId === 'checkers' || session.gameId === 'ludo' ? GAME_RULES[session.gameId].maxPlayers : null;
      return {
        game,
        status: max ? `Waiting for players · ${n} of up to ${max} joined` : 'Waiting for players',
        tone: 'waiting',
        seats: null,
        participants,
        action: 'Open lobby',
      };
    }
    case 'active': {
      const { status, tone } = activeStatus(session, viewerId);
      return { game, status, tone, seats: seatText(session), participants, action: tone === 'your-turn' && session.gameId !== 'puzzle' ? 'Play your turn' : 'Resume' };
    }
    case 'finished':
      return { game, status: 'Finished', tone: 'finished', seats: seatText(session), participants, action: 'View result' };
    case 'cancelled':
      return { game, status: 'Cancelled before it started', tone: 'cancelled', seats: null, participants, action: 'View' };
  }
}

/** Your-turn games first, then the server's order (newest activity first). Never reorders anything else. */
export function orderForContinue(sessions: readonly GameSession[]): GameSession[] {
  const yourTurn = sessions.filter((s) => s.status === 'active' && s.play?.myTurn);
  return [...yourTurn, ...sessions.filter((s) => !yourTurn.includes(s))];
}

// ── History ────────────────────────────────────────────────────────────────
export interface HistoryEntry {
  headline: string;
  detail: string | null;
  tone: 'win' | 'loss' | 'draw' | 'neutral';
}

/** Result of a finished or cancelled session as the server recorded it (no scores, ranks or stats). */
export function historyEntry(session: GameSession, viewerId: string): HistoryEntry {
  if (session.status === 'cancelled') return { headline: 'Cancelled', detail: 'The game was closed before it started. No result was recorded.', tone: 'neutral' };
  if (session.status !== 'finished') return { headline: session.status === 'waiting' ? 'Waiting for players' : 'In play', detail: null, tone: 'neutral' };
  if (session.gameId === 'chess' || session.gameId === 'checkers') {
    const s = summariseResult(session, viewerId);
    if (s) return { headline: s.headline, detail: s.detail, tone: s.tone };
  }
  if (session.gameId === 'ludo') {
    const s = summariseLudoResult(session, viewerId);
    if (s) return { headline: s.headline, detail: s.detail, tone: s.tone };
  }
  if (session.gameId === 'puzzle') {
    const o = session.play?.result?.outcomes[viewerId];
    if (o === 'win') return { headline: 'Run completed', detail: 'You cleared every level.', tone: 'win' };
    return { headline: 'Run ended', detail: null, tone: 'neutral' };
  }
  return { headline: 'Finished', detail: 'The result could not be read for this game.', tone: 'neutral' };
}

// ── Invitations ────────────────────────────────────────────────────────────
export function invitationLine(inv: GameInvitation): string {
  const seats = `${inv.players} of ${inv.maxPlayers} ${inv.maxPlayers === 1 ? 'seat' : 'seats'} taken`;
  return `${inv.from.displayName.trim() || 'A connection'} invited you to ${GAME_NAMES[inv.gameId]} · ${seats}`;
}

/** Date only from an ISO timestamp the server sent; nothing if it can't be read. */
export function formatSentAt(iso: string, now: Date = new Date()): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? `Today, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** Feedback after Accept. Any refusal means the table can't be joined any more; nothing is retried. */
export function acceptFeedback(out: GameActionOutcome<unknown>): ActionFeedback | null {
  switch (out.status) {
    case 'applied':
    case 'busy':
    case 'aborted':
      return null;
    case 'uncertain':
      return { tone: 'error', text: "We couldn't confirm whether you joined. Your games and invitations have been refreshed: check them before accepting again." };
    case 'conflict':
      return { tone: 'info', text: 'This table changed while you were accepting. Your invitations have been refreshed.' };
    case 'rejected':
      switch (out.error.category) {
        case 'invalid-state':
          return { tone: 'info', text: 'This table is already full or the game has started, so it can no longer be joined.' };
        case 'not-found':
        case 'forbidden':
          return { tone: 'info', text: 'This invitation is no longer available. The table may have been cancelled, or the invitation withdrawn.' };
        case 'unauthenticated':
          return { tone: 'error', text: 'Your session has ended. Sign in again to answer this invitation.' };
        case 'rate-limited':
          return { tone: 'error', text: 'Too many requests from your account. Wait a moment, then try again.' };
        case 'network':
        case 'timeout':
          return { tone: 'error', text: 'There is no connection to Grooveli. You have not joined the table.' };
        default:
          return { tone: 'error', text: 'The invitation could not be accepted right now. You have not joined the table.' };
      }
  }
}

export function declineFeedback(out: GameActionOutcome<unknown>): ActionFeedback | null {
  switch (out.status) {
    case 'applied':
    case 'busy':
    case 'aborted':
      return null;
    case 'uncertain':
      return { tone: 'error', text: "We couldn't confirm whether the invitation was declined. Your invitations have been refreshed." };
    case 'conflict':
      return { tone: 'info', text: 'Your invitations have been refreshed.' };
    case 'rejected':
      if (out.error.category === 'not-found') return { tone: 'info', text: 'This invitation had already gone, so there was nothing to decline.' };
      if (out.error.category === 'unauthenticated') return { tone: 'error', text: 'Your session has ended. Sign in again to answer this invitation.' };
      if (out.error.category === 'network' || out.error.category === 'timeout') return { tone: 'error', text: 'There is no connection to Grooveli. The invitation was not declined.' };
      return { tone: 'error', text: 'The invitation could not be declined right now.' };
  }
}

/** What happened to one friend's invitation. */
export type InviteState = 'sending' | 'sent' | 'already' | 'not-connected' | 'closed' | 'uncertain' | 'failed';

export function inviteState(out: GameActionOutcome<unknown>): InviteState {
  switch (out.status) {
    case 'applied':
      return 'sent';
    case 'conflict':
      return 'already'; // 409 CONFLICT "Already invited"
    case 'uncertain':
      return 'uncertain';
    case 'busy':
    case 'aborted':
      return 'failed';
    case 'rejected':
      if (out.error.category === 'forbidden') return 'not-connected';
      if (out.error.category === 'invalid-state' || out.error.category === 'not-found') return 'closed';
      return 'failed';
  }
}

/** "Sent" means the server recorded the invitation, not that the friend has seen it. */
export const INVITE_STATE_TEXT: Record<InviteState, string> = {
  sending: 'Sending…',
  sent: 'Invitation sent',
  already: 'Already invited to this table',
  'not-connected': 'Not sent: you can only invite your connections',
  closed: 'Not sent: this table is no longer taking invitations',
  uncertain: 'Not confirmed: check the lobby before inviting again',
  failed: 'Not sent',
};

export const inviteStateOk = (s: InviteState) => s === 'sent' || s === 'already';

// ── Friends ────────────────────────────────────────────────────────────────
export interface Friend {
  id: string;
  name: string;
  headline: string;
}

/**
 * Connected friends that can be named. GET /me/connections returns ids only;
 * names come from the people directory, which lists discoverable profiles. A
 * connection that isn't in the directory can't be named, so it isn't offered
 * (its count is reported instead of showing a raw id).
 */
export function connectedFriends(connections: readonly ApiConnection[], people: readonly SocialProfile[], viewerId: string): { friends: Friend[]; connectedIds: Set<string> } {
  const connectedIds = new Set(connections.filter((c) => c.status === 'connected' && c.profileId !== viewerId).map((c) => c.profileId));
  const friends = people.filter((p) => connectedIds.has(p.id)).map((p) => ({ id: p.id, name: p.name, headline: p.headline }));
  return { friends, connectedIds };
}

/** Players in the directory who are not connections yet, with any pending request between you. */
export interface DirectoryPlayer {
  id: string;
  name: string;
  headline: string;
  relation: 'none' | 'sent' | 'received';
}
export function directoryPlayers(connections: readonly ApiConnection[], people: readonly SocialProfile[], viewerId: string): DirectoryPlayer[] {
  const byId = new Map(connections.map((c) => [c.profileId, c]));
  return people
    .filter((p) => p.id !== viewerId && byId.get(p.id)?.status !== 'connected')
    .map((p) => {
      const c = byId.get(p.id);
      return { id: p.id, name: p.name, headline: p.headline, relation: c ? (c.direction === 'received' ? 'received' : 'sent') : 'none' } as DirectoryPlayer;
    });
}

/**
 * The player named by an "Invite to play" link from the 3D city
 * (`?invite=<profileId>&name=<display name>`), or null. The id is only a
 * preselection: the picker keeps it only if that player is a connection.
 */
export function parseInviteParams(search: string): { id: string; name: string } | null {
  const params = new URLSearchParams(search);
  const id = params.get('invite')?.trim() ?? '';
  if (!/^[\w-]{1,64}$/.test(id)) return null;
  const name = (params.get('name') ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  return { id, name };
}

// ── Deep links ─────────────────────────────────────────────────────────────
export type InviteLinkState =
  | { kind: 'pending'; invitation: GameInvitation }
  | { kind: 'joined'; session: GameSession }
  | { kind: 'unavailable' };

/**
 * Resolves a notification link (ids already validated) against what the
 * signed-in account can see. The session itself is never fetched: the backend
 * only shows a session to its players, and an id is not authorisation.
 */
export function resolveInviteLink(link: { sessionId: string; inviteId: string | null }, invitations: readonly GameInvitation[], mySessions: readonly GameSession[]): InviteLinkState {
  const invitation = invitations.find((i) => i.sessionId === link.sessionId && (!link.inviteId || i.inviteId === link.inviteId));
  if (invitation) return { kind: 'pending', invitation };
  const session = mySessions.find((s) => s.sessionId === link.sessionId);
  if (session) return { kind: 'joined', session };
  return { kind: 'unavailable' };
}

export function gameName(id: GameId): string {
  return GAME_NAMES[id];
}

