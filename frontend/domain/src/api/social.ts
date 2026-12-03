/**
 * Social networking, communities, events, messaging and safety (API mode).
 *
 * Contract facts this module relies on:
 * - People: `GET /social/people` (signed in) already excludes blocked users and
 *   anyone with `profileDiscoverable: false`. A social profile id is the
 *   person's account id; there is no separate public-profile endpoint.
 * - Connections: `POST /me/connections` sends a request, or accepts one when the
 *   other person already asked; `DELETE /me/connections/{profileId}` removes a
 *   connection, withdraws a request or declines an incoming one.
 * - Invitations are EVENT invitations (not connection or organisation invitations).
 * - Communities: public; `joinedByMe` when signed in. Posting needs membership.
 *   Posts carry the author's display name only; delete is author-or-moderator.
 * - Events: list is public; detail is personalised (`attendingByMe`) and lists
 *   only attendees whose privacy settings allow it.
 * - Messaging is REST only (no realtime, typing or presence). Conversations are
 *   scoped to their two members (404 otherwise). Sending takes an
 *   Idempotency-Key: the same key returns the original message, never a second one.
 * - Reports: targets profile, community-post, organization, job, event, message.
 * Writes are sent once and never retried.
 */
import type { CityEvent, SocialProfile } from '../types';
import type { ApiClient } from './client';
import { adaptCityEvent, adaptPage } from './adapters';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions, Paginated } from './types';

type Call = Pick<CallOptions, 'signal'>;

export type ApiConnection = ApiSchemas['Connection'];
export type ApiEventInvitation = ApiSchemas['EventInvitation'];
export type ApiCommunityPost = ApiSchemas['CommunityPost'];
export type ReportInput = ApiSchemas['ReportInput'];
export type ReportTargetType = NonNullable<ReportInput['targetType']>;
export type ReportReason = ReportInput['reason'];
export interface ApiCommunity {
  id: string;
  name: string;
  description: string;
  topic: string;
  members: number;
  district: SocialProfile['district'];
  posts: ApiCommunityPost[];
  /** Present only for signed-in viewers. */
  joinedByMe?: boolean;
}
export type ApiEventDetail = CityEvent & { attendees: { id: string; name: string }[]; attendingByMe?: boolean };
export interface ApiConversation {
  id: string;
  with: SocialProfile;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unread: number;
}
export interface ApiMessage {
  id: string;
  conversationId: string;
  fromMe: boolean;
  text: string;
  at: string;
  /** Set by the backend when the other person opened the conversation. */
  readAt: string | null;
}
export interface PeopleSearch {
  q?: string;
  district?: SocialProfile['district'];
  page?: number;
  pageSize?: number;
}
export interface CommunitySearch {
  q?: string;
  district?: SocialProfile['district'];
  page?: number;
  pageSize?: number;
}

// ── limits and rules (mirror the backend) ───────────────────────────────
export const POST_MAX = 2000;
export const MESSAGE_MAX = 4000;
export const REPORT_DETAILS_MAX = 2000;
export const SEARCH_MAX = 100;
export const PAGE_MAX = 100;

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'spam', label: 'Spam' },
  { value: 'scam', label: 'Scam or fraud' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'other', label: 'Something else' },
];
const REASONS = new Set(REPORT_REASONS.map((r) => r.value));
const TARGETS = new Set<ReportTargetType>(['profile', 'community-post', 'organization', 'job', 'event', 'message']);

export function validatePostText(text: string): string | null {
  const t = text.trim();
  if (!t) return 'Write something first.';
  if (t.length > POST_MAX) return `Posts can be up to ${POST_MAX.toLocaleString()} characters.`;
  return null;
}
export function validateMessageText(text: string): string | null {
  const t = text.trim();
  if (!t) return 'Write a message first.';
  if (t.length > MESSAGE_MAX) return `Messages can be up to ${MESSAGE_MAX.toLocaleString()} characters.`;
  return null;
}
/** Self-targeted social actions are refused by the backend; refuse them here too. */
export function validateOtherPerson(profileId: string, selfId: string | null | undefined): string | null {
  if (!profileId) return 'Choose a person.';
  if (selfId && profileId === selfId) return 'You can’t do that with your own profile.';
  return null;
}
export function validateReport(r: ReportInput): string | null {
  if (!r.targetId) return 'Nothing to report was selected.';
  if (r.targetType && !TARGETS.has(r.targetType)) return 'This can’t be reported.';
  if (!REASONS.has(r.reason)) return 'Choose a reason.';
  if ((r.details ?? '').length > REPORT_DETAILS_MAX) return `Details can be up to ${REPORT_DETAILS_MAX.toLocaleString()} characters.`;
  return null;
}

/** Upcoming, happening now or past, from the event's own start and end instants. */
export function eventPhase(e: Pick<CityEvent, 'start' | 'end'>, now = Date.now()): 'upcoming' | 'ongoing' | 'past' {
  const s = Date.parse(e.start);
  const end = Date.parse(e.end);
  if (Number.isFinite(end) && end <= now) return 'past';
  if (Number.isFinite(s) && s <= now) return 'ongoing';
  return 'upcoming';
}

/** Only http(s) links are ever made clickable in user-written text. */
export function safeExternalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

// ── adapters ───────────────────────────────────────────────────────────────
const str = (v: unknown) => (typeof v === 'string' ? v : '');
export function adaptSocialProfile(p: ApiSchemas['SocialProfile'], op: string): SocialProfile {
  if (!p || typeof p.id !== 'string' || !p.id) throw contractViolation(op, 'Profile is malformed');
  const a = (p.avatar ?? {}) as Partial<SocialProfile['avatar']>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  // Public fields only: anything else the backend might add is not carried.
  return {
    id: p.id,
    name: str(p.name) || 'Grooveli member',
    headline: str(p.headline),
    district: p.district,
    avatar: { body: ([0, 1, 2].includes(a.body as number) ? a.body : 1) as 0 | 1 | 2, skin: n(a.skin), hair: n(a.hair), hairColor: n(a.hairColor), outfit: n(a.outfit), outfitColor: n(a.outfitColor), accessory: n(a.accessory) },
    interests: Array.isArray(p.interests) ? p.interests.filter((i): i is string => typeof i === 'string') : [],
  };
}
const adaptPost = (p: ApiCommunityPost, op: string): ApiCommunityPost => {
  if (!p || typeof p.id !== 'string') throw contractViolation(op, 'Post is malformed');
  return { id: p.id, author: str(p.author) || 'Grooveli member', text: str(p.text), at: p.at };
};
function adaptCommunity(c: ApiSchemas['Community'], op: string): ApiCommunity {
  if (!c || typeof c.id !== 'string') throw contractViolation(op, 'Community is malformed');
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    topic: c.topic,
    members: c.members,
    district: c.district,
    posts: (c.posts ?? []).map((p) => adaptPost(p, op)),
    ...(typeof c.joinedByMe === 'boolean' ? { joinedByMe: c.joinedByMe } : {}),
  };
}
function adaptConnection(c: ApiConnection, op: string): ApiConnection {
  if (!c || typeof c.profileId !== 'string' || (c.status !== 'pending' && c.status !== 'connected')) throw contractViolation(op, 'Connection is malformed');
  return { profileId: c.profileId, status: c.status, ...(c.direction ? { direction: c.direction } : {}) };
}
function adaptConversation(c: ApiSchemas['Conversation'], op: string): ApiConversation {
  if (!c || typeof c.id !== 'string' || !c.with) throw contractViolation(op, 'Conversation is malformed');
  return {
    id: c.id,
    with: adaptSocialProfile(c.with, op),
    lastMessageAt: c.lastMessageAt ?? null,
    lastMessagePreview: c.lastMessagePreview ?? null,
    unread: typeof c.unread === 'number' && c.unread > 0 ? c.unread : 0,
  };
}
function adaptMessage(m: ApiSchemas['Message'], op: string): ApiMessage {
  if (!m || typeof m.id !== 'string' || typeof m.conversationId !== 'string') throw contractViolation(op, 'Message is malformed');
  return { id: m.id, conversationId: m.conversationId, fromMe: m.fromMe === true, text: str(m.text), at: m.at, readAt: m.readAt ?? null };
}

// ── service ────────────────────────────────────────────────────────────────
export interface SocialService {
  listPeople(search: PeopleSearch, opts?: Call): Promise<Paginated<SocialProfile>>;
  listConnections(opts?: Call): Promise<ApiConnection[]>;
  requestConnection(profileId: string, opts?: Call): Promise<ApiConnection>;
  removeConnection(profileId: string, opts?: Call): Promise<void>;
  listCommunities(search: CommunitySearch, opts?: Call): Promise<Paginated<ApiCommunity>>;
  getCommunity(communityId: string, opts?: Call): Promise<ApiCommunity>;
  setMembership(communityId: string, join: boolean, opts?: Call): Promise<{ joined: boolean }>;
  listPosts(communityId: string, page: number, opts?: Call): Promise<Paginated<ApiCommunityPost>>;
  createPost(communityId: string, text: string, opts?: Call): Promise<ApiCommunityPost>;
  deletePost(communityId: string, postId: string, opts?: Call): Promise<void>;
  getEvent(eventId: string, opts?: Call): Promise<ApiEventDetail>;
  setRsvp(eventId: string, attending: boolean, opts?: Call): Promise<{ attending: boolean }>;
  listInvitations(opts?: Call): Promise<ApiEventInvitation[]>;
  inviteToEvent(eventId: string, profileId: string, opts?: Call): Promise<{ invitationId: string }>;
  respondToInvitation(invitationId: string, accept: boolean, opts?: Call): Promise<void>;
  block(profileId: string, opts?: Call): Promise<void>;
  unblock(profileId: string, opts?: Call): Promise<void>;
  report(input: ReportInput, opts?: Call): Promise<{ reportId: string }>;
  listConversations(page: number, opts?: Call): Promise<Paginated<ApiConversation>>;
  startConversation(profileId: string, opts?: Call): Promise<ApiConversation>;
  listMessages(conversationId: string, search: { before?: string; pageSize?: number }, opts?: Call): Promise<Paginated<ApiMessage>>;
  sendMessage(conversationId: string, text: string, opts: Call & { idempotencyKey: string }): Promise<ApiMessage>;
  markRead(conversationId: string, opts?: Call): Promise<void>;
}

const W = { timeoutProfile: 'auth' as const };
const clampPage = (n: number | undefined, d: number) => Math.min(PAGE_MAX, Math.max(1, Math.floor(n ?? d)));
const q = (s: string | undefined) => (s && s.trim() ? s.trim().slice(0, SEARCH_MAX) : undefined);

export function createSocialService(client: ApiClient): SocialService {
  return {
    async listPeople(search, opts = {}) {
      const op = 'GET /social/people';
      const query = { page: Math.max(1, search.page ?? 1), pageSize: clampPage(search.pageSize, 24), q: q(search.q), district: search.district };
      return adaptPage(await client.get('/social/people', { params: { query }, signal: opts.signal }), (p) => adaptSocialProfile(p, op), op);
    },
    async listConnections(opts = {}) {
      const r = await client.get('/me/connections', { signal: opts.signal });
      if (!Array.isArray(r)) throw contractViolation('GET /me/connections', 'Connections are missing');
      return r.map((c) => adaptConnection(c, 'GET /me/connections'));
    },
    async requestConnection(profileId, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      return adaptConnection(await client.post('/me/connections', { body: { profileId }, ...W, signal: opts.signal }), 'POST /me/connections');
    },
    async removeConnection(profileId, opts = {}) {
      await client.delete('/me/connections/{profileId}', { params: { path: { profileId } }, ...W, signal: opts.signal });
    },
    async listCommunities(search, opts = {}) {
      const op = 'GET /social/communities';
      const query = { page: Math.max(1, search.page ?? 1), pageSize: clampPage(search.pageSize, 24), q: q(search.q), district: search.district };
      return adaptPage(await client.get('/social/communities', { params: { query }, signal: opts.signal }), (c) => adaptCommunity(c, op), op);
    },
    async getCommunity(communityId, opts = {}) {
      return adaptCommunity(await client.get('/social/communities/{communityId}', { params: { path: { communityId } }, signal: opts.signal }), 'GET /social/communities/{id}');
    },
    async setMembership(communityId, join, opts = {}) {
      const params = { path: { communityId } };
      const r = join ? await client.put('/me/communities/{communityId}', { params, ...W, signal: opts.signal }) : await client.delete('/me/communities/{communityId}', { params, ...W, signal: opts.signal });
      if (typeof r?.joined !== 'boolean') throw contractViolation('PUT/DELETE /me/communities/{id}', 'Membership state is missing');
      return { joined: r.joined };
    },
    async listPosts(communityId, page, opts = {}) {
      const op = 'GET /social/communities/{id}/posts';
      return adaptPage(await client.get('/social/communities/{communityId}/posts', { params: { path: { communityId }, query: { page: Math.max(1, page), pageSize: 20 } }, signal: opts.signal }), (p) => adaptPost(p, op), op);
    },
    async createPost(communityId, text, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      return adaptPost(await client.post('/social/communities/{communityId}/posts', { params: { path: { communityId } }, body: { text: text.trim() }, ...W, signal: opts.signal }), 'POST …/posts');
    },
    async deletePost(communityId, postId, opts = {}) {
      await client.delete('/social/communities/{communityId}/posts/{postId}', { params: { path: { communityId, postId } }, ...W, signal: opts.signal });
    },
    async getEvent(eventId, opts = {}) {
      const op = 'GET /social/events/{eventId}';
      const e = await client.get('/social/events/{eventId}', { params: { path: { eventId } }, signal: opts.signal });
      return {
        ...adaptCityEvent(e, op),
        attendees: (Array.isArray(e?.attendees) ? e.attendees : []).filter((a) => a && typeof a.id === 'string').map((a) => ({ id: a.id, name: str(a.name) || 'Grooveli member' })),
        ...(typeof e?.attendingByMe === 'boolean' ? { attendingByMe: e.attendingByMe } : {}),
      };
    },
    async setRsvp(eventId, attending, opts = {}) {
      const params = { path: { eventId } };
      const r = attending ? await client.put('/me/events/{eventId}/rsvp', { params, ...W, signal: opts.signal }) : await client.delete('/me/events/{eventId}/rsvp', { params, ...W, signal: opts.signal });
      if (typeof r?.attending !== 'boolean') throw contractViolation('PUT/DELETE /me/events/{id}/rsvp', 'RSVP state is missing');
      return { attending: r.attending };
    },
    async listInvitations(opts = {}) {
      const r = await client.get('/me/invitations', { signal: opts.signal });
      if (!Array.isArray(r)) throw contractViolation('GET /me/invitations', 'Invitations are missing');
      return r.filter((i) => i && typeof i.id === 'string').map((i) => ({ id: i.id, eventId: i.eventId, fromName: str(i.fromName), toName: str(i.toName), status: i.status, direction: i.direction }));
    },
    async inviteToEvent(eventId, profileId, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/social/events/{eventId}/invitations', { params: { path: { eventId } }, body: { profileId }, ...W, signal: opts.signal });
      if (typeof r?.invitationId !== 'string') throw contractViolation('POST …/invitations', 'No invitation id');
      return { invitationId: r.invitationId };
    },
    async respondToInvitation(invitationId, accept, opts = {}) {
      await client.post('/me/invitations/{invitationId}/response', { params: { path: { invitationId } }, body: { accept }, ...W, signal: opts.signal });
    },
    async block(profileId, opts = {}) {
      await client.put('/me/blocks/{profileId}', { params: { path: { profileId } }, ...W, signal: opts.signal });
    },
    async unblock(profileId, opts = {}) {
      await client.delete('/me/blocks/{profileId}', { params: { path: { profileId } }, ...W, signal: opts.signal });
    },
    async report(input, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const body: ReportInput = { targetId: input.targetId, reason: input.reason, ...(input.targetType ? { targetType: input.targetType } : {}), ...(input.details?.trim() ? { details: input.details.trim() } : {}) };
      const r = await client.post('/reports', { body, ...W, signal: opts.signal });
      if (typeof r?.reportId !== 'string') throw contractViolation('POST /reports', 'No report id');
      return { reportId: r.reportId };
    },
    async listConversations(page, opts = {}) {
      const op = 'GET /me/conversations';
      return adaptPage(await client.get('/me/conversations', { params: { query: { page: Math.max(1, page), pageSize: 50 } }, signal: opts.signal }), (c) => adaptConversation(c, op), op);
    },
    async startConversation(profileId, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      return adaptConversation(await client.post('/me/conversations', { body: { profileId }, ...W, signal: opts.signal }), 'POST /me/conversations');
    },
    async listMessages(conversationId, search, opts = {}) {
      const op = 'GET /me/conversations/{id}/messages';
      const query = { pageSize: clampPage(search.pageSize, 50), ...(search.before ? { before: search.before } : {}) };
      const page = adaptPage(await client.get('/me/conversations/{conversationId}/messages', { params: { path: { conversationId }, query }, signal: opts.signal }), (m) => adaptMessage(m, op), op);
      // Never show a message that belongs to another conversation.
      return { ...page, items: page.items.filter((m) => m.conversationId === conversationId) };
    },
    async sendMessage(conversationId, text, opts) {
      await client.ensureReady({ signal: opts.signal });
      const m = adaptMessage(
        await client.post('/me/conversations/{conversationId}/messages', { params: { path: { conversationId } }, body: { text: text.trim() }, idempotencyKey: opts.idempotencyKey, ...W, signal: opts.signal }),
        'POST …/messages',
      );
      if (m.conversationId !== conversationId) throw contractViolation('POST …/messages', 'Message belongs to another conversation');
      return m;
    },
    async markRead(conversationId, opts = {}) {
      await client.post('/me/conversations/{conversationId}/read', { params: { path: { conversationId } }, ...W, signal: opts.signal });
    },
  };
}

// ── query keys: signed-in data is user-scoped (cleared on sign-out/switch) ─
type Viewer = string | null;
const viewerKey = (viewer: Viewer, resource: string, params?: object) => (viewer ? queryKeys.user('api', viewer, resource, params) : queryKeys.public('api', resource, params));

export const socialQueries = {
  people: (svc: SocialService, userId: string, search: PeopleSearch) => ({
    queryKey: queryKeys.user('api', userId, 'social-people', search),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listPeople(search, { signal }),
    staleTime: STALE_TIME.private,
  }),
  connections: (svc: SocialService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'social-connections'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listConnections({ signal }),
    staleTime: STALE_TIME.private,
  }),
  invitations: (svc: SocialService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'social-invitations'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listInvitations({ signal }),
    staleTime: STALE_TIME.private,
  }),
  /** Personalised (`joinedByMe`) when signed in, so keyed per viewer. */
  communities: (svc: SocialService, viewer: Viewer, search: CommunitySearch) => ({
    queryKey: viewerKey(viewer, 'social-communities', search),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listCommunities(search, { signal }),
    staleTime: viewer ? STALE_TIME.private : STALE_TIME.public,
  }),
  community: (svc: SocialService, viewer: Viewer, communityId: string) => ({
    queryKey: viewerKey(viewer, 'social-community', { communityId }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getCommunity(communityId, { signal }),
    staleTime: viewer ? STALE_TIME.private : STALE_TIME.public,
  }),
  posts: (svc: SocialService, viewer: Viewer, communityId: string, page: number) => ({
    queryKey: viewerKey(viewer, 'social-posts', { communityId, page }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listPosts(communityId, page, { signal }),
    staleTime: viewer ? STALE_TIME.private : STALE_TIME.public,
  }),
  event: (svc: SocialService, viewer: Viewer, eventId: string) => ({
    queryKey: viewerKey(viewer, 'social-event', { eventId }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getEvent(eventId, { signal }),
    staleTime: viewer ? STALE_TIME.private : STALE_TIME.public,
  }),
  conversations: (svc: SocialService, userId: string, page = 1) => ({
    queryKey: queryKeys.user('api', userId, 'conversations', { page }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listConversations(page, { signal }),
    staleTime: STALE_TIME.private,
  }),
  messages: (svc: SocialService, userId: string, conversationId: string, search: { before?: string; pageSize?: number } = {}) => ({
    queryKey: queryKeys.user('api', userId, 'messages', { conversationId, ...search }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listMessages(conversationId, search, { signal }),
    staleTime: STALE_TIME.private,
  }),
};
