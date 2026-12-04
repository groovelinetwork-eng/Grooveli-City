/**
 * AI career assistant and in-app notifications (signed-in, API mode).
 *
 * - Assistant replies come only from the backend (503 when no AI is
 *   configured). A message is sent once and never retried; after any failure
 *   the caller re-reads the thread to see what was stored.
 * - Applications proposed by the assistant are submitted only after explicit
 *   confirmation, with an Idempotency-Key.
 * - Unread counts come from the backend's `total` for `unread=true`.
 * - Notification links are used only when they are safe in-app paths.
 */
import type { Application } from '../types';
import type { ApiClient } from './client';
import { adaptPage } from './adapters';
import { adaptApplication } from './candidate-applications';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions, Paginated } from './types';

type Call = Pick<CallOptions, 'signal'>;
export const ASSISTANT_MAX_CHARS = 2000;
export const ASSISTANT_MAX_CONFIRM = 10;

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
  jobIds: string[];
  pendingApplicationJobIds: string[];
}
export interface ConfirmResult {
  submitted: Omit<Application, 'simulated'>[];
  skipped: { jobId: string; reason: string }[];
}
export type NotificationKind = ApiSchemas['NotificationItem']['kind'];
export interface AppNotification {
  id: string;
  at: string;
  title: string;
  body: string;
  /** A validated in-app path, or null when the backend sent none or an unsafe one. */
  href: string | null;
  read: boolean;
  kind: NotificationKind;
}
export interface NotificationSearch {
  page?: number;
  pageSize?: number;
  unread?: boolean;
}

const IN_APP_PREFIXES = ['/app', '/org', '/account', '/companies', '/opportunities', '/social', '/city'];

/** Accepts only same-origin, in-app paths (no scheme, no protocol-relative or backslash tricks). */
export function safeNotificationHref(href: unknown): string | null {
  if (typeof href !== 'string' || href.length > 300) return null;
  if (!href.startsWith('/') || href.startsWith('//') || /[\\\s]/.test(href) || /^\/[^/]*:/.test(href)) return null;
  let path: string;
  try {
    const u = new URL(href, 'https://in-app.invalid');
    if (u.origin !== 'https://in-app.invalid') return null;
    path = u.pathname;
  } catch {
    return null;
  }
  return IN_APP_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`)) ? href : null;
}

const ROLES = new Set(['user', 'assistant']);
export function adaptAssistantMessage(m: ApiSchemas['AIMessage'], op: string): AssistantMessage {
  if (!m || typeof m.id !== 'string' || !ROLES.has(m.role) || typeof m.text !== 'string') throw contractViolation(op, 'Assistant message is malformed');
  return { id: m.id, role: m.role, text: m.text, at: m.at, jobIds: [...(m.jobIds ?? [])], pendingApplicationJobIds: [...(m.pendingApplicationJobIds ?? [])] };
}

export function adaptNotification(n: ApiSchemas['NotificationItem']): AppNotification {
  if (!n || typeof n.id !== 'string' || typeof n.read !== 'boolean') throw contractViolation('GET /me/notifications', 'Notification is malformed');
  return { id: n.id, at: n.at, title: n.title, body: n.body, href: safeNotificationHref(n.href), read: n.read, kind: n.kind };
}

export interface AssistantService {
  getThread(opts?: Call): Promise<AssistantMessage[]>;
  send(text: string, opts?: Call): Promise<AssistantMessage>;
  clearThread(opts?: Call): Promise<void>;
  confirmApplications(jobIds: string[], opts: Call & { idempotencyKey: string }): Promise<ConfirmResult>;
  listNotifications(search?: NotificationSearch, opts?: Call): Promise<Paginated<AppNotification>>;
  unreadCount(opts?: Call): Promise<number>;
  markRead(ids: string[] | 'all', opts?: Call): Promise<void>;
}

export function createAssistantService(client: ApiClient): AssistantService {
  return {
    async getThread(opts = {}) {
      const rows = await client.get('/me/assistant/thread', { signal: opts.signal });
      if (!Array.isArray(rows)) throw contractViolation('GET /me/assistant/thread', 'Thread is not an array');
      return rows.map((m) => adaptAssistantMessage(m, 'GET /me/assistant/thread'));
    },
    async send(text, opts = {}) {
      const t = text.trim();
      if (!t || t.length > ASSISTANT_MAX_CHARS) throw contractViolation('POST /me/assistant/messages', 'Message must be 1–2000 characters');
      await client.ensureReady({ signal: opts.signal });
      // Model replies can be slow: the transfer budget (bounded by the proxy timeout).
      const r = await client.post('/me/assistant/messages', { body: { text: t }, timeoutProfile: 'transfer', signal: opts.signal });
      return adaptAssistantMessage(r, 'POST /me/assistant/messages');
    },
    async clearThread(opts = {}) {
      await client.delete('/me/assistant/thread', { timeoutProfile: 'auth', signal: opts.signal });
    },
    async confirmApplications(jobIds, opts) {
      const op = 'POST /me/assistant/confirm-applications';
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/me/assistant/confirm-applications', {
        body: { jobIds: jobIds.slice(0, ASSISTANT_MAX_CONFIRM) },
        idempotencyKey: opts.idempotencyKey,
        timeoutProfile: 'transfer',
        signal: opts.signal,
      });
      if (!r || !Array.isArray(r.submitted) || !Array.isArray(r.skipped)) throw contractViolation(op, 'Confirmation result is malformed');
      return { submitted: r.submitted.map((a) => adaptApplication(a, op)), skipped: r.skipped.map((s) => ({ jobId: s.jobId, reason: s.reason })) };
    },
    async listNotifications(search = {}, opts = {}) {
      const op = 'GET /me/notifications';
      const page = await client.get('/me/notifications', { params: { query: search }, signal: opts.signal });
      return adaptPage(page, adaptNotification, op);
    },
    async unreadCount(opts = {}) {
      const page = await client.get('/me/notifications', { params: { query: { unread: true, page: 1, pageSize: 1 } }, signal: opts.signal });
      if (typeof page?.total !== 'number') throw contractViolation('GET /me/notifications', 'Missing total');
      return page.total;
    },
    async markRead(ids, opts = {}) {
      if (Array.isArray(ids) && ids.length === 0) return;
      await client.post('/me/notifications/read', { body: { ids }, timeoutProfile: 'auth', signal: opts.signal });
    },
  };
}

export const assistantQueries = {
  thread: (svc: AssistantService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'assistant-thread'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getThread({ signal }),
    staleTime: STALE_TIME.private,
  }),
  notifications: (svc: AssistantService, userId: string, search: NotificationSearch = {}) => ({
    queryKey: queryKeys.user('api', userId, 'notifications', search),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listNotifications(search, { signal }),
    staleTime: STALE_TIME.private,
  }),
  unreadCount: (svc: AssistantService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'notifications', { count: 'unread' }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.unreadCount({ signal }),
    staleTime: STALE_TIME.private,
  }),
};
