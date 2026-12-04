/** Step 4B AI career centre and notifications in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/app/career-center',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const { ApiCareerCenterPage, ApiNotificationsPage, ApiNotificationBell } = await import('@/components/assistant/api-assistant-views');

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: { key: string; init: RequestInit }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
let thread: Record<string, unknown>[];
const writes = (k: string) => calls.filter((c) => c.key === k);

beforeEach(() => {
  calls.length = 0;
  thread = [];
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'a@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }),
    'GET /me/assistant/thread': () => ok(thread),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push({ key, init });
      const h = routes[key];
      return h ? h(init, url) : json({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);

describe('AI career centre (API mode)', () => {
  it('sends once, shows the stored reply as plain text, and never renders HTML', async () => {
    let release!: () => void;
    routes['POST /me/assistant/messages'] = async (init) => {
      await new Promise<void>((r) => (release = r));
      const { text } = JSON.parse(String(init.body));
      thread = [
        { id: 'm1', role: 'user', text, at: '2026-11-30T09:00:00.000Z' },
        { id: 'm2', role: 'assistant', text: 'Try <img src=x onerror=alert(1)> SQL', at: '2026-11-30T09:00:01.000Z' },
      ];
      return ok(thread[1]);
    };
    const { container } = wrap(<ApiCareerCenterPage />);
    await screen.findByText(/Ask about jobs, skills, your CV or interviews/);
    await userEvent.type(screen.getByLabelText('Message the assistant'), 'What should I learn?');
    const send = screen.getByRole('button', { name: 'Send' });
    await userEvent.click(send);
    await userEvent.click(screen.getByRole('button', { name: 'What skills should I learn?' }));
    await waitFor(() => expect(writes('POST /me/assistant/messages')).toHaveLength(1));
    release();
    expect(await screen.findByText('Try <img src=x onerror=alert(1)> SQL')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(writes('POST /me/assistant/messages')).toHaveLength(1);
    expect(screen.getByLabelText('Message the assistant')).toHaveValue('');
  });

  it('a 503 (assistant not configured) is explained, the draft is kept, and nothing is retried', async () => {
    routes['POST /me/assistant/messages'] = () => json({ success: false, message: 'The AI assistant is not configured yet', error: { code: 'SERVICE_UNAVAILABLE' } }, 503);
    wrap(<ApiCareerCenterPage />);
    await screen.findByText(/Ask about jobs/);
    await userEvent.type(screen.getByLabelText('Message the assistant'), 'Help with my CV');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/The AI assistant isn't available right now/)).toBeInTheDocument();
    expect(screen.getByLabelText('Message the assistant')).toHaveValue('Help with my CV');
    expect(writes('POST /me/assistant/messages')).toHaveLength(1);
    expect(calls.filter((c) => c.key === 'GET /me/assistant/thread').length).toBeGreaterThan(1); // re-read after the failure
  });

  it('submits proposed applications only after confirmation, once, with an idempotency key', async () => {
    thread = [{ id: 'm1', role: 'assistant', text: 'I can apply to these for you.', at: 'x', pendingApplicationJobIds: ['j1'] }];
    routes['GET /jobs/j1'] = () => json({ success: false, message: 'gone', error: { code: 'NOT_FOUND' } }, 404);
    routes['POST /me/assistant/confirm-applications'] = () => ok({ submitted: [{ id: 'a1', jobId: 'j1', candidateId: 'u1', candidateName: 'Ada', status: 'submitted', submittedAt: 'x', coverLetter: '', fitScore: 60, history: [] }], skipped: [] });
    wrap(<ApiCareerCenterPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Review & submit…' }));
    expect(writes('POST /me/assistant/confirm-applications')).toHaveLength(0);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit 1' }));
    expect(await within(dialog).findByText('1 application submitted.')).toBeInTheDocument();
    const w = writes('POST /me/assistant/confirm-applications');
    expect(w).toHaveLength(1);
    expect(new Headers(w[0]!.init.headers).get('Idempotency-Key')).toBeTruthy();
  });
});

describe('notifications (API mode)', () => {
  it('shows the backend unread count, marks read, and links only to safe in-app paths', async () => {
    let unread = new Set(['n1', 'n2']);
    const items = () => [
      { id: 'n1', at: '2026-11-30T09:00:00.000Z', title: 'Interview scheduled', body: 'b', href: '/app/interviews', read: !unread.has('n1'), kind: 'interview' },
      { id: 'n2', at: '2026-11-30T08:00:00.000Z', title: 'Phishy', body: 'b', href: 'https://evil.test/login', read: !unread.has('n2'), kind: 'system' },
    ];
    routes['GET /me/notifications'] = (_i, url) => (url.searchParams.get('unread') === 'true' ? ok({ items: [], page: 1, pageSize: 1, total: unread.size }) : ok({ items: items(), page: 1, pageSize: 20, total: 2 }));
    routes['POST /me/notifications/read'] = (init) => {
      const { ids } = JSON.parse(String(init.body));
      unread = ids === 'all' ? new Set() : new Set([...unread].filter((id) => !ids.includes(id)));
      return ok(null);
    };
    wrap(
      <>
        <ApiNotificationBell />
        <ApiNotificationsPage />
      </>,
    );
    expect(await screen.findByRole('link', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
    const [first, second] = await screen.findAllByRole('article');
    expect(within(first!).getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/app/interviews');
    expect(within(second!).queryByRole('link', { name: 'Open' })).toBeNull(); // unsafe destination dropped
    await userEvent.click(within(first!).getByRole('button', { name: 'Mark read' }));
    expect(await screen.findByRole('link', { name: 'Notifications, 1 unread' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(await screen.findByRole('link', { name: 'Notifications, 0 unread' })).toBeInTheDocument();
    expect(writes('POST /me/notifications/read').map((c) => JSON.parse(String(c.init.body)))).toEqual([{ ids: ['n1'] }, { ids: 'all' }]);
  });
});
