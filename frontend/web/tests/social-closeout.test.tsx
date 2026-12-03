import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});

const nav = { search: new URLSearchParams() };
vi.mock('next/navigation', () => ({
  useSearchParams: () => nav.search,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const { ApiCommunityPage, ApiMessagesPage } = await import('@/components/social/api-social-views');

type Handler = (init: RequestInit) => Response | Promise<Response>;
let routes: Record<string, Handler>;
const calls: { key: string; init: RequestInit }[] = [];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
const fail = (status: number, message: string) =>
  json({ success: false, message, error: { code: 'UNAVAILABLE' } }, status);
const session = () => ({
  user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true },
  memberships: [],
  activeOrganizationId: null,
  onboardingComplete: true,
});
const profile = {
  id: 'u2',
  name: 'Grace Hopper',
  headline: 'Engineer',
  district: 'tech',
  avatar: { body: 1, skin: 1, hair: 1, hairColor: 1, outfit: 1, outfitColor: 1, accessory: 0 },
  interests: [],
};
const page = (items: unknown[]) => ({ items, page: 1, pageSize: 50, total: items.length, hasNextPage: false });
const wrap = (ui: React.ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);

beforeEach(() => {
  calls.length = 0;
  nav.search = new URLSearchParams();
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok(session()),
    'GET /me/conversations': () => ok(page([{ id: 'c1', with: profile, lastMessageAt: null, lastMessagePreview: null, unread: 2 }])),
    'GET /me/conversations/c1/messages': () => ok(page([])),
    'POST /me/conversations/c1/read': () => ok(null),
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
    calls.push({ key, init });
    const handler = routes[key];
    return handler ? handler(init) : fail(404, `No simulated route for ${key}`);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('social API closeout', () => {
  it('keeps the same idempotency key for an unchanged failed draft and prevents duplicate in-flight sends', async () => {
    nav.search = new URLSearchParams('conversationId=c1');
    const keys: string[] = [];
    let finishFirst: (() => void) | null = null;
    routes['POST /me/conversations/c1/messages'] = (init) => {
      keys.push(new Headers(init.headers).get('idempotency-key') ?? '');
      if (keys.length === 1) return new Promise((resolve) => {
        finishFirst = () => resolve(fail(503, 'Temporary failure'));
      });
      return ok({ id: `m${keys.length}`, conversationId: 'c1', fromMe: true, text: 'hello', at: '2026-01-01T10:00:00Z', readAt: null });
    };

    wrap(<ApiMessagesPage />);
    const field = await screen.findByLabelText('Message');
    await waitFor(() => expect(calls.filter(({ key }) => key === 'POST /me/conversations/c1/read')).toHaveLength(1));
    await userEvent.type(field, 'hello');
    const send = screen.getByRole('button', { name: 'Send' });
    await userEvent.click(send);
    await waitFor(() => expect(keys).toHaveLength(1));
    await userEvent.click(send);
    expect(keys).toHaveLength(1);
    await act(async () => finishFirst?.());

    expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily unavailable/i);
    expect((field as HTMLTextAreaElement).value).toBe('hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);
    await waitFor(() => expect((field as HTMLTextAreaElement).value).toBe(''));

    await userEvent.type(field, 'a new message');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[2]).not.toBe(keys[1]);
    expect(calls.filter(({ key }) => key === 'POST /me/conversations/c1/read')).toHaveLength(1);
  }, 10_000);

  it('only acknowledges a selected conversation after its backend unread state is known and positive', async () => {
    nav.search = new URLSearchParams('conversationId=c1');
    routes['GET /me/conversations'] = () => ok(page([{ id: 'c1', with: profile, lastMessageAt: null, lastMessagePreview: null, unread: 0 }]));

    wrap(<ApiMessagesPage />);

    await screen.findByLabelText('Message');
    await waitFor(() => expect(calls.some(({ key }) => key === 'GET /me/conversations/c1/messages')).toBe(true));
    expect(calls.filter(({ key }) => key === 'POST /me/conversations/c1/read')).toHaveLength(0);
  });

  it('does not present community-post deletion controls when the API exposes only author display names', async () => {
    routes['GET /social/communities/c1'] = () => ok({
      id: 'c1',
      name: 'Builders',
      description: 'Community',
      topic: 'technology',
      members: 12,
      district: 'tech',
      joinedByMe: true,
      posts: [{ id: 'p1', author: 'Ada Lovelace', text: 'Hello', at: '2026-01-01T10:00:00Z' }],
    });

    wrap(<ApiCommunityPage communityId="c1" />);

    expect(await screen.findByText('Hello')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    expect(screen.getByText(/author-specific deletion is unavailable/i)).toBeInTheDocument();
  });
});
