import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import {
  ApiError,
  adaptCityWorld,
  adaptGameList,
  adaptJob,
  adaptPage,
  classifySessionTransition,
  clearModeQueries,
  clearOrganizationQueries,
  clearSessionScopedQueries,
  createApiClient,
  createApiServices,
  createConnectivityMonitor,
  createMockServices,
  createQueryClientConfig,
  createServices,
  parseDataMode,
  parseRetryAfter,
  publicQueries,
  queryKeys,
  reconcileSessionCache,
  resolveOrganizationContext,
  retryDelay,
  sessionQuery,
  shouldRetryQuery,
  viewState,
  type AuthenticatedSession,
  type JobDto,
} from '../src/api';
import { OPERATIONS } from '../src/api/generated/operations';
import { BARE_RESPONSE_OPERATIONS } from '../src/api/generated/bare-responses';
import { JOBS } from '../src/fixtures/jobs';

// ── helpers ──────────────────────────────────────────────────────────────
type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function fakeFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_server', ...headers } });
const ok = <T>(data: T) => json({ success: true, data, message: 'OK' });
const fail = (status: number, code: string, message: string, extra: object = {}) => json({ success: false, message, error: { code, requestId: 'req_err', ...extra } }, status);

const job: JobDto = { ...(JOBS.find((j) => j.status === 'published')! as JobDto) };

afterEach(() => {
  vi.useRealTimers();
});

// ── generated contract ───────────────────────────────────────────────────
describe('generated contract', () => {
  it('catalogues every documented operation once', () => {
    // 215 since the games backend (6eafbcd): + session discovery, invitations list/decline, leave, realtime tickets.
    expect(OPERATIONS.length).toBe(215);
    const keys = new Set(OPERATIONS.map((o) => `${o.method} ${o.path}`));
    expect(keys.size).toBe(OPERATIONS.length);
  });
  it('knows which responses are not enveloped (only /games)', () => {
    expect([...BARE_RESPONSE_OPERATIONS].every((k) => k.includes(' /games'))).toBe(true);
    expect(BARE_RESPONSE_OPERATIONS.has('GET /games')).toBe(true);
    expect(OPERATIONS.find((o) => o.path === '/jobs' && o.method === 'GET')).toMatchObject({ auth: 'public', response: 'envelope', paginated: true });
    expect(OPERATIONS.find((o) => o.path === '/orgs/{orgId}/payroll/previews' && o.method === 'GET')).toMatchObject({ auth: 'session', orgScoped: true, module: 'payroll' });
  });
});

// ── transport ────────────────────────────────────────────────────────────
describe('API client', () => {
  it('unwraps the standard envelope and builds typed paths and queries', async () => {
    const f = fakeFetch(() => ok({ items: [job], page: 2, pageSize: 1, total: 3 }));
    const client = createApiClient({ baseUrl: '/api/v1/', fetch: f.fetch, clientName: 'test' });
    const page = await client.get('/jobs', { params: { query: { q: 'data & ai', page: 2, pageSize: 1, minSalary: undefined } } });
    expect(page.total).toBe(3);
    expect(f.calls[0]!.url).toBe('/api/v1/jobs?q=data+%26+ai&page=2&pageSize=1');
    const h = new Headers(f.calls[0]!.init.headers);
    expect(h.get('accept')).toBe('application/json');
    expect(h.get('x-request-id')).toMatch(/^test_[\w]+$/);
    expect(f.calls[0]!.init.credentials).toBe('same-origin');
    expect(f.calls[0]!.init.method).toBe('GET');
  });

  it('encodes path params and uses credentials: include for an absolute base URL', async () => {
    const f = fakeFetch(() => ok(job));
    const client = createApiClient({ baseUrl: 'https://api.example.test/api/v1', fetch: f.fetch });
    await client.get('/jobs/{jobId}', { params: { path: { jobId: 'a/b c' } } });
    expect(f.calls[0]!.url).toBe('https://api.example.test/api/v1/jobs/a%2Fb%20c');
    expect(f.calls[0]!.init.credentials).toBe('include');
  });

  it('returns documented bare responses as-is', async () => {
    const f = fakeFetch(() => json({ games: [{ id: 'chess', availability: 'coming-soon' }] }));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: f.fetch });
    expect(await client.get('/games')).toEqual({ games: [{ id: 'chess', availability: 'coming-soon' }] });
  });

  it('does not blindly unwrap: an enveloped operation without the envelope is an unexpected response', async () => {
    const f = fakeFetch(() => json({ data: { hqs: [] } }));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: f.fetch });
    await expect(client.get('/city/world')).rejects.toMatchObject({ category: 'unexpected-response', requestId: 'req_server' });
  });

  it('rejects malformed JSON, non-JSON bodies and unexpected empty bodies', async () => {
    const bad = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => new Response('{oops', { headers: { 'content-type': 'application/json' } })).fetch });
    await expect(bad.get('/city/world')).rejects.toMatchObject({ category: 'unexpected-response' });
    const html = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => new Response('<html>', { headers: { 'content-type': 'text/html' } })).fetch });
    await expect(html.get('/city/world')).rejects.toMatchObject({ category: 'unexpected-response' });
    const empty = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => new Response(null, { status: 204 })).fetch });
    await expect(empty.get('/city/world')).rejects.toMatchObject({ category: 'unexpected-response' });
  });

  it('sends JSON bodies, multipart FormData and idempotency keys', async () => {
    const f = fakeFetch(() => ok({ id: 'x' }));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: f.fetch });
    await client.post('/auth/login', { body: { email: 'a@example.test', password: 'not-a-real-secret' } }).catch(() => undefined);
    const h0 = new Headers(f.calls[0]!.init.headers);
    expect(h0.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(f.calls[0]!.init.body))).toMatchObject({ email: 'a@example.test' });

    const form = new FormData();
    form.set('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'cv.pdf');
    await client.post('/me/cv', { body: form, idempotencyKey: '7d9f1d2e-1c1a-4a0f-9c37-0d8d3f1f1f11' }).catch(() => undefined);
    const h1 = new Headers(f.calls[1]!.init.headers);
    expect(f.calls[1]!.init.body).toBe(form);
    expect(h1.get('content-type')).toBeNull(); // browser sets the multipart boundary
    expect(h1.get('idempotency-key')).toBe('7d9f1d2e-1c1a-4a0f-9c37-0d8d3f1f1f11');
  });

  it('supports blob responses and never lets callers set cookie/authorization headers', async () => {
    const f = fakeFetch(() => new Response(new Blob(['abc']), { headers: { 'content-type': 'application/pdf' } }));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: f.fetch });
    const blob = await client.get('/city/world', { responseType: 'blob', headers: { Cookie: 'x=1', Authorization: 'Bearer y', 'X-Trace': '1' } });
    expect(blob).toBeInstanceOf(Blob);
    const h = new Headers(f.calls[0]!.init.headers);
    expect(h.get('cookie')).toBeNull();
    expect(h.get('authorization')).toBeNull();
    expect(h.get('x-trace')).toBe('1');
    expect(h.get('accept')).toBe('*/*');
  });

  it.each([
    [401, 'UNAUTHENTICATED', 'Please sign in', 'unauthenticated', false],
    [403, 'FORBIDDEN', 'Missing permission', 'forbidden', false],
    [403, 'MODULE_NOT_IN_PLAN', 'Upgrade', 'plan-restricted', false],
    [404, 'NOT_FOUND', 'Not found', 'not-found', false],
    [409, 'NOT_ALLOWED_IN_STATE', 'Already approved', 'invalid-state', false],
    [503, 'SERVICE_UNAVAILABLE', 'Market data is not configured', 'unavailable', true],
    [500, 'INTERNAL', 'Something went wrong', 'server', false],
  ] as const)('maps HTTP %i %s to %s', async (status, code, message, category, retryable) => {
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => fail(status, code, message)).fetch });
    const err = (await client.get('/city/world').catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status, code, category, requestId: 'req_err', operation: 'GET /city/world' });
    expect(err.retryable).toBe(retryable);
    // 4xx keep the backend's user-facing message; 5xx get a safe generic one
    if (status < 500) expect(err.message).toBe(message);
    else expect(err.message).not.toContain('Market data');
  });

  it('keeps validation details', async () => {
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => fail(400, 'VALIDATION_FAILED', 'Check the form', { fields: { email: 'Invalid email', n: 3 } })).fetch });
    const err = (await client.post('/auth/login', { body: { email: 'x', password: 'y' } }).catch((e) => e)) as ApiError;
    expect(err).toMatchObject({ category: 'validation', fields: { email: 'Invalid email' } });
    expect(err.toJSON()).not.toHaveProperty('cause');
  });

  it('handles 429 Retry-After and non-JSON gateway errors', async () => {
    const limited = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => fail(429, 'RATE_LIMITED', 'Too many requests', {})).fetch });
    const e1 = (await limited.get('/city/world').catch((e) => e)) as ApiError;
    expect(e1.category).toBe('rate-limited');
    expect(e1.retryable).toBe(false); // no Retry-After
    const gateway = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => new Response('<html>Bad gateway</html>', { status: 502 })).fetch });
    const e2 = (await gateway.get('/city/world').catch((e) => e)) as ApiError;
    expect(e2).toMatchObject({ category: 'unavailable', status: 502, code: null });
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter(null)).toBeNull();
  });

  it('classifies network failures', async () => {
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => Promise.reject(new TypeError('Failed to fetch'))).fetch });
    const err = (await client.get('/city/world').catch((e) => e)) as ApiError;
    expect(err).toMatchObject({ category: 'network', status: null });
    expect(err.retryable).toBe(true);
  });

  it('times out and distinguishes timeout from caller cancellation', async () => {
    const hanging: Handler = (_u, init) =>
      new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(hanging).fetch, timeouts: { read: 20, coldStart: 20 } });
    await expect(client.get('/city/world')).rejects.toMatchObject({ category: 'timeout' });

    const ctrl = new AbortController();
    const slowClient = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(hanging).fetch, timeouts: { read: 10_000, coldStart: 10_000 } });
    const p = slowClient.get('/city/world', { signal: ctrl.signal });
    ctrl.abort();
    const err = (await p.catch((e) => e)) as ApiError;
    expect(err.category).toBe('aborted');
    expect(err.retryable).toBe(false);

    const pre = new AbortController();
    pre.abort();
    await expect(slowClient.get('/city/world', { signal: pre.signal })).rejects.toMatchObject({ category: 'aborted' });
  });

  it('reports slow requests and reachability to the connectivity monitor', async () => {
    const monitor = createConnectivityMonitor();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(async () => (await gate, ok({ hqs: [], events: [], jobCounts: {} }))).fetch, slowThresholdMs: 5, monitor });
    const seen: string[] = [];
    monitor.subscribe(() => seen.push(monitor.getSnapshot().status));
    const p = client.get('/city/world');
    expect(monitor.getSnapshot().status).toBe('busy');
    await new Promise((r) => setTimeout(r, 20));
    expect(monitor.getSnapshot().status).toBe('waking'); // cold backend: most likely a cold start
    release();
    await p;
    expect(monitor.getSnapshot()).toMatchObject({ status: 'idle', pending: 0, slow: 0 });
    expect(seen).toEqual(['busy', 'waking', 'idle']);

    const down = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => Promise.reject(new TypeError('offline'))).fetch, monitor });
    await down.get('/city/world').catch(() => undefined);
    expect(monitor.getSnapshot()).toMatchObject({ status: 'unreachable', lastFailure: 'network' });
  });

  it('rejects unsafe base URLs and missing path params', async () => {
    expect(() => createApiClient({ baseUrl: '//evil.test/api' })).toThrow();
    expect(() => createApiClient({ baseUrl: 'https://user:pw@api.test/api/v1' })).toThrow(/credentials/);
    expect(() => createApiClient({ baseUrl: 'javascript:alert(1)' })).toThrow();
    const client = createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => ok(job)).fetch });
    await expect(client.get('/jobs/{jobId}', { params: { path: { jobId: '' } } })).rejects.toMatchObject({ category: 'invalid-request' });
  });
});

// ── data modes ───────────────────────────────────────────────────────────
describe('data modes', () => {
  it('parses explicit modes and rejects invalid ones', () => {
    expect(parseDataMode('api', { source: 'X' })).toBe('api');
    expect(parseDataMode(' mock ', { source: 'X' })).toBe('mock');
    expect(parseDataMode(undefined, { source: 'X' })).toBe('mock');
    expect(() => parseDataMode('live', { source: 'X' })).toThrow(/Invalid X/);
    expect(() => parseDataMode(undefined, { source: 'X', requireExplicit: true })).toThrow(/must be set explicitly/);
  });

  it('mock mode uses mock implementations and makes no HTTP calls', async () => {
    const f = fakeFetch(() => ok({}));
    const services = createServices('mock', { client: createApiClient({ baseUrl: '/api/v1', fetch: f.fetch }) });
    expect(services.mode).toBe('mock');
    const page = await services.catalog.listJobs({ pageSize: 5 });
    expect(page.items).toHaveLength(5);
    expect(page.items.every((j) => j.status === 'published')).toBe(true);
    expect(f.calls).toHaveLength(0);
  });

  it('api mode uses API implementations, and failures never fall back to mock data', async () => {
    const f = fakeFetch(() => Promise.reject(new TypeError('offline')));
    const services = createServices('api', { client: createApiClient({ baseUrl: '/api/v1', fetch: f.fetch }) });
    expect(services.mode).toBe('api');
    await expect(services.catalog.listJobs()).rejects.toMatchObject({ category: 'network' });
    await expect(services.city.getWorld()).rejects.toBeInstanceOf(ApiError);
    expect(f.calls.length).toBe(2);
    expect(() => createServices('api', {})).toThrow(/requires an ApiClient/);
  });

  it('mock and API data never share cache entries', () => {
    const api = createApiServices(createApiClient({ baseUrl: '/api/v1' }));
    const mock = createMockServices();
    expect(publicQueries.jobs(api, {}).queryKey).not.toEqual(publicQueries.jobs(mock, {}).queryKey);
    expect(publicQueries.cityWorld(mock).queryKey).toEqual(['grooveli', 'mock', 'public', 'city-world']);
  });
});

// ── query infrastructure ─────────────────────────────────────────────────
describe('query infrastructure', () => {
  it('builds stable, normalised keys', () => {
    expect(queryKeys.public('api', 'jobs', { q: '', page: 1, district: undefined })).toEqual(['grooveli', 'api', 'public', 'jobs', { page: 1 }]);
    expect(queryKeys.public('api', 'jobs', {})).toEqual(['grooveli', 'api', 'public', 'jobs']);
    expect(queryKeys.org('api', 'u1', 'org-a', 'employees', { page: 1 })).toEqual(['grooveli', 'api', 'org', 'u1', 'org-a', 'employees', { page: 1 }]);
    expect(queryKeys.user('api', 'u1', 'applications')).not.toEqual(queryKeys.user('api', 'u2', 'applications'));
    expect(queryKeys.org('api', 'u1', 'org-a', 'x')).not.toEqual(queryKeys.org('api', 'u1', 'org-b', 'x'));
  });

  it('retries only transient failures of reads, at most twice', () => {
    const err = (category: ApiError['category'], op = 'GET /jobs', retryAfterMs: number | null = null) => new ApiError({ category, message: '', operation: op, retryAfterMs });
    expect(shouldRetryQuery(0, err('timeout'))).toBe(true);
    expect(shouldRetryQuery(1, err('network'))).toBe(true);
    expect(shouldRetryQuery(2, err('network'))).toBe(false);
    for (const c of ['unauthenticated', 'forbidden', 'plan-restricted', 'validation', 'not-found', 'unexpected-response', 'aborted'] as const) {
      expect(shouldRetryQuery(0, err(c))).toBe(false);
    }
    expect(shouldRetryQuery(0, err('timeout', 'POST /auth/login'))).toBe(false);
    expect(shouldRetryQuery(0, err('rate-limited', 'GET /jobs', 2000))).toBe(true);
    expect(shouldRetryQuery(0, err('rate-limited', 'GET /jobs', 60_000))).toBe(false);
    expect(shouldRetryQuery(0, new Error('boom'))).toBe(false);
    expect(retryDelay(0, err('timeout'))).toBe(1000);
    expect(retryDelay(5, err('timeout'))).toBe(8000);
    expect(retryDelay(0, err('rate-limited', 'GET /jobs', 2500))).toBe(2500);
  });

  it('never retries mutations and retries queries through the configured policy', async () => {
    const config = createQueryClientConfig();
    expect(config.defaultOptions?.mutations?.retry).toBe(false);
    let attempts = 0;
    const client = new QueryClient(createQueryClientConfig({ queries: { retryDelay: 0 } }));
    const services = createApiServices(
      createApiClient({
        baseUrl: '/api/v1',
        fetch: fakeFetch(() => (++attempts < 3 ? new Response('down', { status: 503 }) : ok({ hqs: [], events: [], jobCounts: {} }))).fetch,
      }),
    );
    const world = await client.fetchQuery({ ...publicQueries.cityWorld(services), retry: config.defaultOptions!.queries!.retry, retryDelay: 0 });
    expect(attempts).toBe(3);
    expect(world.hqs).toEqual([]);

    let denied = 0;
    const deniedServices = createApiServices(createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => (denied++, fail(401, 'UNAUTHENTICATED', 'Please sign in'))).fetch }));
    await expect(client.fetchQuery({ ...publicQueries.cityWorld(deniedServices), queryKey: ['other'], retry: config.defaultOptions!.queries!.retry, retryDelay: 0 })).rejects.toMatchObject({ category: 'unauthenticated' });
    expect(denied).toBe(1);
  });

  it('cancels the HTTP request when the query is cancelled', async () => {
    let aborted = false;
    const services = createApiServices(
      createApiClient({
        baseUrl: '/api/v1',
        fetch: fakeFetch(
          (_u, init) =>
            new Promise((_r, reject) =>
              init.signal!.addEventListener('abort', () => {
                aborted = true;
                reject(new DOMException('Aborted', 'AbortError'));
              }),
            ),
        ).fetch,
      }),
    );
    const client = new QueryClient(createQueryClientConfig());
    const observer = new QueryObserver(client, publicQueries.cityWorld(services));
    const unsubscribe = observer.subscribe(() => undefined);
    await new Promise((r) => setTimeout(r, 5));
    await client.cancelQueries({ queryKey: publicQueries.cityWorld(services).queryKey });
    unsubscribe();
    expect(aborted).toBe(true);
  });

  it('isolates and cleans up user, organisation and mode scopes', async () => {
    const client = new QueryClient(createQueryClientConfig());
    const set = (key: readonly unknown[]) => client.setQueryData(key, 1);
    set(queryKeys.public('api', 'jobs'));
    set(queryKeys.session('api'));
    set(queryKeys.user('api', 'u1', 'applications'));
    set(queryKeys.org('api', 'u1', 'org-a', 'employees'));
    set(queryKeys.org('api', 'u1', 'org-b', 'employees'));
    set(queryKeys.public('mock', 'jobs'));
    client.getMutationCache().build(client, { mutationKey: ['m'] });

    await clearOrganizationQueries(client, { userId: 'u1', organizationId: 'org-b' });
    expect(client.getQueryData(queryKeys.org('api', 'u1', 'org-a', 'employees'))).toBeUndefined();
    expect(client.getQueryData(queryKeys.org('api', 'u1', 'org-b', 'employees'))).toBe(1);

    await clearSessionScopedQueries(client);
    expect(client.getQueryData(queryKeys.session('api'))).toBeUndefined();
    expect(client.getQueryData(queryKeys.user('api', 'u1', 'applications'))).toBeUndefined();
    expect(client.getQueryData(queryKeys.org('api', 'u1', 'org-b', 'employees'))).toBeUndefined();
    expect(client.getQueryData(queryKeys.public('api', 'jobs'))).toBe(1); // public data survives logout
    expect(client.getMutationCache().getAll()).toHaveLength(0);

    await clearModeQueries(client, 'mock');
    expect(client.getQueryData(queryKeys.public('mock', 'jobs'))).toBeUndefined();
    expect(client.getQueryData(queryKeys.public('api', 'jobs'))).toBe(1);
  });

  it('reconciles the cache on session transitions', async () => {
    expect(classifySessionTransition(null, { userId: 'u1', activeOrganizationId: null })).toBe('user-changed');
    expect(classifySessionTransition({ userId: 'u1', activeOrganizationId: null }, { userId: 'u1', activeOrganizationId: 'o' })).toBe('organization-changed');
    expect(classifySessionTransition({ userId: 'u1', activeOrganizationId: 'o' }, { userId: 'u1', activeOrganizationId: 'o' })).toBe('none');
    const client = new QueryClient();
    client.setQueryData(queryKeys.user('api', 'u1', 'x'), 1);
    expect(await reconcileSessionCache(client, { userId: 'u1', activeOrganizationId: null }, { userId: 'u2', activeOrganizationId: null })).toBe('user-changed');
    expect(client.getQueryData(queryKeys.user('api', 'u1', 'x'))).toBeUndefined();
  });
});

// ── session & organisation context ───────────────────────────────────────
describe('session and organisation context', () => {
  const base: AuthenticatedSession = {
    status: 'authenticated',
    user: { id: 'u1', displayName: 'Test', email: 't@example.test' },
    memberships: [
      { organizationId: 'org-a', roles: ['hr-manager'] },
      { organizationId: 'org-b', roles: ['org-admin'] },
    ],
    activeOrganizationId: null,
    onboardingComplete: true,
  };

  it('never auto-selects an organisation when none is active', () => {
    expect(resolveOrganizationContext(base)).toEqual({ kind: 'selection-required', memberships: base.memberships });
    expect(resolveOrganizationContext({ ...base, memberships: [base.memberships[0]!] }).kind).toBe('selection-required');
  });
  it('describes active, stale, no-membership and anonymous contexts', () => {
    expect(resolveOrganizationContext({ ...base, activeOrganizationId: 'org-b' })).toMatchObject({ kind: 'active', membership: { organizationId: 'org-b' } });
    expect(resolveOrganizationContext({ ...base, activeOrganizationId: 'gone' }).kind).toBe('stale');
    expect(resolveOrganizationContext({ ...base, memberships: [] }).kind).toBe('no-memberships');
    expect(resolveOrganizationContext({ status: 'anonymous' }).kind).toBe('anonymous');
  });
  it('maps 401 from GET /auth/session to anonymous, and other failures to errors', async () => {
    const anon = createApiServices(createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => fail(401, 'UNAUTHENTICATED', 'Please sign in')).fetch }));
    expect(await anon.session.getSession()).toEqual({ status: 'anonymous' });
    const down = createApiServices(createApiClient({ baseUrl: '/api/v1', fetch: fakeFetch(() => new Response('x', { status: 503 })).fetch }));
    await expect(down.session.getSession()).rejects.toMatchObject({ category: 'unavailable' });
  });
  it('adapts the documented Session payload, preserving null and absent fields', async () => {
    const svc = createApiServices(
      createApiClient({
        baseUrl: '/api/v1',
        fetch: fakeFetch(() => ok({ user: { id: 'u1', displayName: 'T', email: 't@example.test' }, memberships: [{ organizationId: 'org-a', roles: ['employee'], employeeId: 'e1' }], activeOrganizationId: null, onboardingComplete: false })).fetch,
      }),
    );
    const s = await svc.session.getSession();
    expect(s).toEqual({ status: 'authenticated', user: { id: 'u1', displayName: 'T', email: 't@example.test' }, memberships: [{ organizationId: 'org-a', roles: ['employee'], employeeId: 'e1' }], activeOrganizationId: null, onboardingComplete: false });
    expect(sessionQuery(svc).queryKey).toEqual(['grooveli', 'api', 'session']);
  });
});

// ── adapters ─────────────────────────────────────────────────────────────
describe('domain adapters', () => {
  it('converts jobs and pages, deriving hasNextPage', () => {
    const page = adaptPage({ items: [job], page: 1, pageSize: 1, total: 2 }, (j) => adaptJob(j, 'GET /jobs'), 'GET /jobs');
    expect(page).toMatchObject({ total: 2, hasNextPage: true });
    expect(page.items[0]).toEqual(job);
    expect(adaptPage({ items: [], page: 1, pageSize: 20, total: 0 }, (j: JobDto) => j, 'GET /jobs')).toEqual({ items: [], page: 1, pageSize: 20, total: 0, hasNextPage: false });
  });
  it('rejects values outside the domain union instead of guessing', () => {
    // Simulates a backend sending a value outside the documented enum.
    expect(() => adaptJob({ ...job, status: 'archived' } as unknown as JobDto, 'GET /jobs')).toThrow(ApiError);
  });
  it('keeps optional event fields absent, and job counts as reported', () => {
    const world = adaptCityWorld(
      {
        hqs: [],
        events: [{ id: 'e', title: 'T', kind: 'meetup', district: 'tech', venue: 'V', start: '2026-12-01T10:00:00Z', end: '2026-12-01T12:00:00Z', host: 'H', description: 'D', capacity: 10, attendeeCount: 0, tags: [] }],
        jobCounts: { tech: 3 },
      },
      'GET /city/world',
    );
    expect(world.events[0]).not.toHaveProperty('hostOrganizationId');
    expect(world.jobCounts).toEqual({ tech: 3 });
    expect(world.jobCounts.finance).toBeUndefined(); // not invented as 0
  });
  it('adapts the bare games list and rejects a malformed one', () => {
    expect(adaptGameList({ games: [{ id: 'chess', availability: 'maintenance', message: 'Back soon' }] }, 'GET /games')).toEqual([{ id: 'chess', availability: 'maintenance', message: 'Back soon' }]);
    expect(adaptGameList({ games: [] }, 'GET /games')).toEqual([]);
    expect(() => adaptGameList({} as never, 'GET /games')).toThrow(ApiError);
  });
});

describe('view states', () => {
  const q = <T>(status: 'pending' | 'error' | 'success', data?: T, error?: unknown, isFetching = false) => ({ status, data, error, isFetching });
  it('distinguishes loading, slow, empty, data and refresh', () => {
    expect(viewState(q('pending')).kind).toBe('loading');
    expect(viewState(q('pending'), { connectivity: { status: 'slow' } }).kind).toBe('slow');
    expect(viewState(q('success', [])).kind).toBe('empty');
    expect(viewState(q('success', [1], null, true))).toMatchObject({ kind: 'data', refreshing: true });
  });
  it('never turns a failure into an empty state', () => {
    const e = (category: ApiError['category']) => new ApiError({ category, message: '', operation: 'GET /jobs' });
    expect(viewState(q('error', undefined, e('network')))).toMatchObject({ kind: 'network', canRetry: true });
    expect(viewState(q('error', undefined, e('unauthenticated'))).kind).toBe('unauthenticated');
    expect(viewState(q('error', undefined, e('plan-restricted'))).kind).toBe('plan-restricted');
    expect(viewState(q('error', undefined, e('forbidden'))).kind).toBe('forbidden');
    expect(viewState(q('error', undefined, e('timeout'))).kind).toBe('unavailable');
    expect(viewState(q('error', undefined, e('unexpected-response'))).kind).toBe('unexpected');
    expect(viewState(q('error', undefined, new Error('x'))).kind).toBe('unexpected');
  });
});
