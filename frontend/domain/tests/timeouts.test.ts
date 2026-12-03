import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS,
  DEFAULT_TIMEOUTS,
  PROXY_MAX_DURATION_S,
  WARM_WINDOW_MS,
  createApiClient,
  createConnectivityMonitor,
  type ApiErrorCategory,
} from '../src/api';
import { DEFAULT_PROXY_TIMEOUT_MS, proxyTimeoutFromEnv } from '../src/api/proxy';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function fakeFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return handler(String(input), init);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data, message: 'OK' }), { status, headers: { 'content-type': 'application/json' } });
/** Never resolves until aborted, like a request stuck behind a cold start. */
const hang: Handler = (_u, init) => new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
/** Headers arrive at once, but the body never finishes (stalled stream). */
const stalledBody: Handler = () => new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'application/json' } });

async function settleWithin<T>(p: Promise<T>, advanceMs: number): Promise<{ settled: boolean; value?: T; error?: unknown }> {
  let state: { settled: boolean; value?: T; error?: unknown } = { settled: false };
  p.then(
    (value) => (state = { settled: true, value }),
    (error) => (state = { settled: true, error }),
  );
  await vi.advanceTimersByTimeAsync(advanceMs);
  return state;
}

afterEach(() => vi.useRealTimers());

describe('coordinated timeout defaults', () => {
  it('nest: warm read < auth < proxy upstream < cold start ≤ hosting limit', () => {
    expect(DEFAULT_TIMEOUTS.read).toBeLessThan(DEFAULT_TIMEOUTS.auth);
    expect(DEFAULT_TIMEOUTS.auth).toBeLessThan(DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS);
    // The browser waits longer than the proxy, so it receives the proxy's structured 504 rather than aborting first…
    expect(DEFAULT_TIMEOUTS.coldStart).toBeGreaterThan(DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS);
    // …and the proxy answers before the hosting platform kills the function.
    expect(DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS).toBeLessThan(PROXY_MAX_DURATION_S * 1000);
    expect(DEFAULT_PROXY_TIMEOUT_MS).toBe(DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS);
    // Render idles out after ~15 min; we assume cold after 10.
    expect(WARM_WINDOW_MS).toBeLessThan(15 * 60_000);
  });

  it('API_PROXY_TIMEOUT_MS is bounded by the hosting limit', () => {
    expect(proxyTimeoutFromEnv(undefined)).toBe(55_000);
    expect(proxyTimeoutFromEnv('30000')).toBe(30_000);
    expect(proxyTimeoutFromEnv('120000')).toBe(55_000);
    expect(proxyTimeoutFromEnv('abc')).toBe(55_000);
  });
});

describe('timeout profiles', () => {
  it('a cold backend gets the cold-start budget; a warm one the read budget', async () => {
    vi.useFakeTimers();
    let respond = true;
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch((u, i) => (respond ? ok({}) : hang(u, i))).fetch, timeouts: { read: 1_000, coldStart: 5_000 } });
    respond = false;
    const coldRequest = client.get('/city/world').catch((e: ApiError) => e);
    const cold = await settleWithin(coldRequest, 1_500);
    expect(cold.settled).toBe(false); // still waiting: cold-start budget applies
    await vi.advanceTimersByTimeAsync(3_600);
    expect(((await coldRequest) as ApiError).category).toBe('timeout'); // …and ends at the cold-start budget

    respond = true;
    await client.get('/city/world'); // a real response: now warm
    expect(client.isWarm()).toBe(true);
    respond = false;
    const warm = await settleWithin(client.get('/city/world'), 1_100);
    expect(warm.settled).toBe(true);
    expect((warm.error as ApiError).category).toBe('timeout');
  });

  it('explicit profiles apply when warm, and never shorten a cold start', async () => {
    vi.useFakeTimers();
    let respond = true;
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch((u, i) => (respond ? ok({}) : hang(u, i))).fetch, timeouts: { read: 1_000, auth: 3_000, coldStart: 6_000, transfer: 8_000 } });
    respond = false;
    const coldAuth = await settleWithin(client.post('/auth/logout'), 3_500);
    expect(coldAuth.settled).toBe(false); // cold: max(auth, coldStart)
    await vi.advanceTimersByTimeAsync(3_000);
    respond = true;
    await client.get('/city/world');
    respond = false;
    const warmAuth = await settleWithin(client.post('/auth/logout', { timeoutProfile: 'auth' }), 3_100);
    expect(warmAuth.settled).toBe(true);
    const transfer = await settleWithin(client.get('/city/world', { timeoutProfile: 'transfer' }), 7_000);
    expect(transfer.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_100);
  });

  it('gateway errors (502/503/504) do not count as the backend being awake', async () => {
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => new Response('bad gateway', { status: 502 })).fetch });
    await client.get('/city/world').catch(() => undefined);
    expect(client.isWarm()).toBe(false);
    const answered = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => new Response(JSON.stringify({ success: false, message: 'x', error: { code: 'NOT_FOUND' } }), { status: 404, headers: { 'content-type': 'application/json' } })).fetch });
    await answered.get('/city/world').catch(() => undefined);
    expect(answered.isWarm()).toBe(true); // a 404 is a real backend answer
  });

  it('the deadline also covers reading the response body', async () => {
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(stalledBody).fetch, timeouts: { read: 30, coldStart: 30 } });
    await expect(client.get('/city/world')).rejects.toMatchObject({ category: 'timeout' });
    const ctrl = new AbortController();
    const slow = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(stalledBody).fetch, timeouts: { read: 10_000, coldStart: 10_000 } });
    const p = slow.get('/city/world', { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 10);
    await expect(p).rejects.toMatchObject({ category: 'aborted' });
  });

  it('a timed-out write is "outcome unknown", never retryable-looking for the UI', async () => {
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(hang).fetch, timeouts: { read: 20, auth: 20, coldStart: 20 } });
    const write = (await client.post('/auth/logout').catch((e) => e)) as ApiError;
    expect(write).toMatchObject({ category: 'timeout', outcomeUnknown: true, idempotent: false });
    expect(write.message).toMatch(/may still have completed/);
    const read = (await client.get('/city/world').catch((e) => e)) as ApiError;
    expect(read.outcomeUnknown).toBe(false);
  });
});

describe('ensureReady (on-demand readiness, no polling)', () => {
  it('does nothing when the backend is warm', async () => {
    const f = fakeFetch(() => ok({ status: 'ok' }));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: f.fetch });
    await client.get('/city/world');
    await client.ensureReady();
    expect(f.calls.map((c) => c.url)).toEqual(['/api/v1/city/world']);
  });

  it('checks GET /health once for concurrent callers (single flight)', async () => {
    const f = fakeFetch(() => ok({ status: 'ok' }));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: f.fetch });
    await Promise.all([client.ensureReady(), client.ensureReady(), client.ensureReady()]);
    expect(f.calls.map((c) => c.url)).toEqual(['/api/v1/health']);
    expect(client.isWarm()).toBe(true);
  });

  it('survives one cold-start gateway timeout, then stops after two attempts', async () => {
    let n = 0;
    const waking = fakeFetch(() => (++n === 1 ? new Response(JSON.stringify({ success: false, message: 'timeout', error: { code: 'SERVICE_UNAVAILABLE', source: 'proxy' } }), { status: 504, headers: { 'content-type': 'application/json' } }) : ok({ status: 'ok' })));
    await createApiClient({ baseUrl: '/api/v1', fetch: waking.fetch }).ensureReady();
    expect(waking.calls).toHaveLength(2);

    const down = fakeFetch(() => new Response('down', { status: 503 }));
    const err = (await createApiClient({ baseUrl: '/api/v1', fetch: down.fetch }).ensureReady().catch((e) => e)) as ApiError;
    expect(err.category).toBe('unavailable');
    expect(down.calls).toHaveLength(2); // bounded, not a polling loop
  });

  it('stops immediately on non-retryable failures and honours cancellation', async () => {
    const forbidden = fakeFetch(() => new Response(JSON.stringify({ success: false, message: 'no', error: { code: 'FORBIDDEN' } }), { status: 403, headers: { 'content-type': 'application/json' } }));
    await expect(createApiClient({ baseUrl: '/api/v1', fetch: forbidden.fetch }).ensureReady()).rejects.toMatchObject({ category: 'forbidden' });
    expect(forbidden.calls).toHaveLength(1);

    const ctrl = new AbortController();
    const slow = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(hang).fetch, timeouts: { coldStart: 10_000 } });
    const p = slow.ensureReady({ signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ category: 'aborted' });
  });

  it('sends no further requests once ready (no keep-alive)', async () => {
    vi.useFakeTimers();
    const f = fakeFetch(() => ok({ status: 'ok' }));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: f.fetch });
    await client.ensureReady();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(f.calls).toHaveLength(1);
  });
});

describe('connectivity: slow server vs failed request', () => {
  it('reports waking (cold), slow (warm) and unreachable distinctly', () => {
    let t = 0;
    const m = createConnectivityMonitor({ now: () => t });
    const a = m.begin();
    a.markSlow();
    expect(m.getSnapshot()).toMatchObject({ status: 'waking', warm: false });
    a.end('success');
    expect(m.getSnapshot()).toMatchObject({ status: 'idle', warm: true });
    const b = m.begin();
    b.markSlow();
    expect(m.getSnapshot().status).toBe('slow');
    b.end('timeout' satisfies ApiErrorCategory, false);
    expect(m.getSnapshot()).toMatchObject({ status: 'unreachable', lastFailure: 'timeout' });
    t += WARM_WINDOW_MS + 1;
    expect(m.isWarm()).toBe(false);
  });
});
