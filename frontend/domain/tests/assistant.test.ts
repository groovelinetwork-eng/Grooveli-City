import { describe, expect, it, vi } from 'vitest';
import { assistantQueries, createApiClient, createAssistantService, safeNotificationHref } from '../src/api';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
function backend(handler: (key: string, init: RequestInit) => Response) {
  const calls: { key: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const u = new URL(String(input), 'http://x');
    const key = `${init.method ?? 'GET'} ${u.pathname.replace('/api/v1', '')}${u.search}`;
    if (key === 'GET /health') return ok({ status: 'ok' });
    calls.push({ key, init });
    return handler(key, init);
  }) as unknown as typeof globalThis.fetch;
  return { svc: createAssistantService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}

describe('assistant', () => {
  it('sends a trimmed message once and adapts the reply', async () => {
    const { svc, calls } = backend(() => ok({ id: 'r1', role: 'assistant', text: '<b>Hi</b>', at: 'x', jobIds: ['j1'] }));
    const r = await svc.send('  hello  ');
    expect(r).toEqual({ id: 'r1', role: 'assistant', text: '<b>Hi</b>', at: 'x', jobIds: ['j1'], pendingApplicationJobIds: [] }); // text kept verbatim; rendered as text
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ text: 'hello' });
    expect(calls).toHaveLength(1);
  });

  it('503 (no AI configured) surfaces as unavailable and is not retried; empty or oversized text is rejected locally', async () => {
    const { svc, calls } = backend(() => json({ success: false, message: 'The AI assistant is not configured yet', error: { code: 'SERVICE_UNAVAILABLE' } }, 503));
    await expect(svc.send('hi')).rejects.toMatchObject({ category: 'unavailable' });
    expect(calls).toHaveLength(1);
    await expect(svc.send('   ')).rejects.toBeTruthy();
    await expect(svc.send('x'.repeat(2001))).rejects.toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it('confirms proposed applications with an idempotency key', async () => {
    const app = { id: 'a1', jobId: 'j1', candidateId: 'u1', candidateName: 'Ada', status: 'submitted', submittedAt: 'x', coverLetter: '', fitScore: 70, history: [] };
    const { svc, calls } = backend(() => ok({ submitted: [app], skipped: [{ jobId: 'j2', reason: 'Already applied' }] }));
    const r = await svc.confirmApplications(['j1', 'j2'], { idempotencyKey: 'k1' });
    expect(r.submitted[0]!.id).toBe('a1');
    expect(r.skipped).toEqual([{ jobId: 'j2', reason: 'Already applied' }]);
    expect(new Headers(calls[0]!.init.headers).get('Idempotency-Key')).toBe('k1');
  });
});

describe('notifications', () => {
  it('unread count is the backend total for unread=true; mark read sends ids or "all"', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('GET') ? ok({ items: [], page: 1, pageSize: 1, total: 7 }) : ok(null)));
    expect(await svc.unreadCount()).toBe(7);
    expect(calls[0]!.key).toBe('GET /me/notifications?unread=true&page=1&pageSize=1');
    await svc.markRead(['n1']);
    await svc.markRead('all');
    await svc.markRead([]); // nothing to send
    expect(calls.filter((c) => c.key === 'POST /me/notifications/read').map((c) => JSON.parse(String(c.init.body)))).toEqual([{ ids: ['n1'] }, { ids: 'all' }]);
  });

  it('keeps only safe in-app links', async () => {
    for (const ok_ of ['/app/applications', '/app/jobs/j1?x=1', '/org/hr/leave', '/companies/o1']) expect(safeNotificationHref(ok_)).toBe(ok_);
    for (const bad of ['https://evil.test', '//evil.test/app', '/\evil.test', 'javascript:alert(1)', '/api/v1/me', '/login?next=//evil', 'app/jobs', ' /app', undefined]) expect(safeNotificationHref(bad)).toBeNull();
    const { svc } = backend(() => ok({ items: [{ id: 'n1', at: 'x', title: 't', body: 'b', href: 'https://evil.test', read: false, kind: 'system' }], page: 1, pageSize: 20, total: 1 }));
    expect((await svc.listNotifications()).items[0]!.href).toBeNull();
  });

  it('keys conversations and notifications per user', () => {
    const { svc } = backend(() => ok([]));
    expect(assistantQueries.thread(svc, 'u1').queryKey).not.toEqual(assistantQueries.thread(svc, 'u2').queryKey);
    expect(assistantQueries.unreadCount(svc, 'u1').queryKey.slice(0, 5)).toEqual(assistantQueries.notifications(svc, 'u1').queryKey.slice(0, 5));
  });
});
