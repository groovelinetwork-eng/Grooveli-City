import { describe, expect, it, vi } from 'vitest';
import {
  PROXY_CLIENT_IP_HEADER,
  PROXY_SECRET_HEADER,
  PROXY_SECRET_MIN_LENGTH,
  createApiProxy,
  filterCookieHeader,
  parseApiPath,
  parseProxyForwarding,
  parseProxyTarget,
  parseVisitorIp,
  rewriteSetCookies,
} from '../src/api/proxy';
import { createApiClient } from '../src/api/client';
import type { ApiError } from '../src/api/errors';

const ORIGIN = 'http://localhost:3000';
const TARGET = 'https://api.example.test';

function upstream(respond: (req: { url: string; init: RequestInit }) => Response | Promise<Response> = () => new Response('{}', { headers: { 'content-type': 'application/json' } })) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const c = { url: String(input), init };
    calls.push(c);
    return respond(c);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const req = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => new Request(`${ORIGIN}${path}`, init);

describe('proxy configuration', () => {
  it('accepts an https origin (optionally ending in /api/v1) and http only for localhost', () => {
    expect(parseProxyTarget('https://grooveli-city.onrender.com')).toEqual({ ok: true, origin: 'https://grooveli-city.onrender.com' });
    expect(parseProxyTarget('https://grooveli-city.onrender.com/api/v1/')).toEqual({ ok: true, origin: 'https://grooveli-city.onrender.com' });
    expect(parseProxyTarget('http://localhost:4000')).toMatchObject({ ok: true });
    expect(parseProxyTarget('http://api.example.test')).toMatchObject({ ok: false });
    expect(parseProxyTarget('https://u:p@api.example.test')).toMatchObject({ ok: false });
    expect(parseProxyTarget('https://api.example.test/other')).toMatchObject({ ok: false });
    expect(parseProxyTarget(undefined)).toMatchObject({ ok: false });
  });

  it('returns 503 when no target is configured (never guesses one)', async () => {
    const up = upstream();
    const res = await createApiProxy({ target: undefined, fetch: up.fetch })(req('/api/v1/jobs'));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ success: false, error: { code: 'SERVICE_UNAVAILABLE', source: 'proxy' } });
    expect(up.calls).toHaveLength(0);
  });
});

describe('proxy forwarding', () => {
  it('targets the configured upstream with the same method, path and query', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    const res = await proxy(req('/api/v1/jobs?q=data%20ai&page=2', { headers: { accept: 'application/json', 'x-request-id': 'web_abc' } }));
    expect(res.status).toBe(200);
    expect(up.calls[0]!.url).toBe('https://api.example.test/api/v1/jobs?q=data%20ai&page=2');
    expect(up.calls[0]!.init.method).toBe('GET');
    const h = new Headers(up.calls[0]!.init.headers);
    expect(h.get('accept')).toBe('application/json');
    expect(h.get('x-request-id')).toBe('web_abc');
    expect(up.calls[0]!.init.redirect).toBe('manual');
  });

  it('only reaches documented operations (no arbitrary upstream forwarding)', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    expect((await proxy(req('/api/v1/not-documented'))).status).toBe(404);
    expect((await proxy(req('/api/v1/jobs', { method: 'DELETE', headers: { origin: ORIGIN } }))).status).toBe(404);
    expect((await proxy(req('/api/v1/docs'))).status).toBe(404);
    expect((await proxy(req('/other/path'))).status).toBe(400);
    // WHATWG URL resolves %2E%2E before the handler sees it; the result is still not a documented operation.
    expect([400, 404]).toContain((await proxy(req('/api/v1/jobs/%2E%2E/admin'))).status);
    expect((await proxy(req('/api/v1/%2E%2E/%2E%2E/etc/passwd'))).status).toBe(400);
    expect((await proxy(req('/api/v1/jobs/a%2Fb'))).status).toBe(400);
    expect(up.calls).toHaveLength(0);
    expect((await proxy(req('/api/v1/orgs/kestrel-systems/recruitment/vacancies'))).status).toBe(200);
    expect(up.calls[0]!.url).toBe('https://api.example.test/api/v1/orgs/kestrel-systems/recruitment/vacancies');
  });

  it('forwards only the session cookie and allow-listed headers', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    await proxy(
      req('/api/v1/auth/session', {
        headers: { cookie: 'grooveli_demo_session=candidate; grooveli_session=s3cr3t; _ga=1', authorization: 'Bearer x', 'x-forwarded-host': 'evil.test', referer: `${ORIGIN}/app`, 'x-request-id': 'bad id with spaces' },
      }),
    );
    const h = new Headers(up.calls[0]!.init.headers);
    expect(h.get('cookie')).toBe('grooveli_session=s3cr3t');
    expect(h.get('authorization')).toBeNull();
    expect(h.get('x-forwarded-host')).toBeNull();
    expect(h.get('referer')).toBeNull();
    expect(h.get('origin')).toBeNull();
    expect(h.get('x-request-id')).toBeNull(); // invalid ids are dropped
  });

  it('rewrites Set-Cookie to the frontend origin and keeps its security attributes', async () => {
    const up = upstream(
      () =>
        new Response('{"success":true,"data":{},"message":"OK"}', {
          headers: [
            ['content-type', 'application/json'],
            ['set-cookie', 'grooveli_session=tok; Path=/; Domain=grooveli-city.onrender.com; Expires=Wed, 30 Dec 2026 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax'],
            ['set-cookie', 'tracking=1; Path=/'],
            ['x-internal', 'secret'],
            ['x-request-id', 'req_1'],
          ],
        }),
    );
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    const res = await proxy(req('/api/v1/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: '{"email":"a@example.test","password":"x"}' }));
    const cookies = res.headers.getSetCookie();
    expect(cookies).toEqual(['grooveli_session=tok; Path=/; Expires=Wed, 30 Dec 2026 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax']);
    expect(res.headers.get('x-internal')).toBeNull();
    expect(res.headers.get('x-request-id')).toBe('req_1');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(new TextDecoder().decode(up.calls[0]!.init.body as ArrayBuffer)).toContain('a@example.test');
    expect(new Headers(up.calls[0]!.init.headers).get('origin')).toBeNull();
  });

  it('enforces same-origin for unsafe methods (CSRF)', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    const body = '{"email":"a@example.test","password":"x"}';
    expect((await proxy(req('/api/v1/auth/login', { method: 'POST', body }))).status).toBe(403);
    expect((await proxy(req('/api/v1/auth/login', { method: 'POST', body, headers: { origin: 'https://evil.test' } }))).status).toBe(403);
    expect((await proxy(req('/api/v1/auth/login', { method: 'POST', body, headers: { origin: ORIGIN, 'sec-fetch-site': 'cross-site' } }))).status).toBe(403);
    expect(up.calls).toHaveLength(0);
    expect((await proxy(req('/api/v1/auth/login', { method: 'POST', body, headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' } }))).status).toBe(200);
  });

  it('keeps public cache headers but marks private responses no-store', async () => {
    const up = upstream(() => new Response('{}', { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' } }));
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    expect((await proxy(req('/api/v1/city/world'))).headers.get('cache-control')).toBe('public, max-age=60');
    expect((await proxy(req('/api/v1/me/profile'))).headers.get('cache-control')).toBe('private, no-store');
  });

  it('maps upstream failures and timeouts to documented error envelopes', async () => {
    const down = createApiProxy({ target: TARGET, fetch: upstream(() => Promise.reject(new TypeError('ECONNREFUSED'))).fetch });
    const r1 = await down(req('/api/v1/jobs'));
    expect(r1.status).toBe(502);
    expect(await r1.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } });

    const hang = upstream(({ init }) => new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))));
    const slow = createApiProxy({ target: TARGET, fetch: hang.fetch, timeoutMs: 10 });
    expect((await slow(req('/api/v1/jobs'))).status).toBe(504);

    const big = createApiProxy({ target: TARGET, fetch: upstream().fetch, maxBodyBytes: 4 });
    expect((await big(req('/api/v1/auth/login', { method: 'POST', body: '0123456789', headers: { origin: ORIGIN } }))).status).toBe(413);

    const redirect = createApiProxy({ target: TARGET, fetch: upstream(() => new Response(null, { status: 302, headers: { location: 'https://evil.test' } })).fetch });
    expect((await redirect(req('/api/v1/jobs'))).status).toBe(502);
  });
});

describe('proxy readiness review (Step 1 closeout)', () => {
  it('preserves PUT, PATCH and DELETE with their bodies', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    const h = { origin: ORIGIN, 'content-type': 'application/json' };
    await proxy(req('/api/v1/me/saved-jobs/job-1', { method: 'PUT', headers: { origin: ORIGIN } }));
    await proxy(req('/api/v1/me/profile', { method: 'PATCH', headers: h, body: '{"headline":"x"}' }));
    await proxy(req('/api/v1/me/saved-jobs/job-1', { method: 'DELETE', headers: { origin: ORIGIN } }));
    expect(up.calls.map((c) => `${c.init.method} ${new URL(c.url).pathname}`)).toEqual(['PUT /api/v1/me/saved-jobs/job-1', 'PATCH /api/v1/me/profile', 'DELETE /api/v1/me/saved-jobs/job-1']);
    expect(new TextDecoder().decode(up.calls[1]!.init.body as ArrayBuffer)).toBe('{"headline":"x"}');
    expect(up.calls[0]!.init.body).toBeUndefined();
  });

  it('never forwards client-supplied forwarding/IP headers (cannot spoof rate-limit identity)', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    await proxy(
      req('/api/v1/auth/login', {
        method: 'POST',
        body: '{}',
        headers: { origin: ORIGIN, 'x-forwarded-for': '1.2.3.4', 'x-real-ip': '1.2.3.4', forwarded: 'for=1.2.3.4', 'cf-connecting-ip': '1.2.3.4', 'true-client-ip': '1.2.3.4', 'x-forwarded-proto': 'https', host: 'evil.test' },
      }),
    );
    const sent = new Headers(up.calls[0]!.init.headers);
    for (const h of ['x-forwarded-for', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'true-client-ip', 'x-forwarded-proto', 'host', 'origin']) expect(sent.get(h), h).toBeNull();
  });

  it('passes multiple Set-Cookie values through, including the logout expiry, and drops non-session cookies', async () => {
    const up = upstream(
      () =>
        new Response('{"success":true,"data":null,"message":"OK"}', {
          headers: [
            ['content-type', 'application/json'],
            ['set-cookie', 'grooveli_session=; Path=/; Domain=grooveli-city.onrender.com; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax'],
            ['set-cookie', 'grooveli_session=new; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax'],
            ['set-cookie', 'analytics=1; Path=/'],
          ],
        }),
    );
    const res = await createApiProxy({ target: TARGET, fetch: up.fetch })(req('/api/v1/auth/logout', { method: 'POST', headers: { origin: ORIGIN } }));
    expect(res.headers.getSetCookie()).toEqual([
      'grooveli_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax',
      'grooveli_session=new; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax',
    ]);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('passes upstream error statuses and bodies through unchanged (no credential echo)', async () => {
    const body = '{"success":false,"message":"Please sign in","error":{"code":"UNAUTHENTICATED","requestId":"req_1"}}';
    const up = upstream(() => new Response(body, { status: 401, headers: { 'content-type': 'application/json', 'x-request-id': 'req_1' } }));
    const res = await createApiProxy({ target: TARGET, fetch: up.fetch })(req('/api/v1/auth/session', { headers: { cookie: 'grooveli_session=secret-token' } }));
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).toBe(body);
    expect(text).not.toContain('secret-token');
    expect(res.headers.get('set-cookie')).toBeNull();

    const html = upstream(() => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }));
    const r2 = await createApiProxy({ target: TARGET, fetch: html.fetch })(req('/api/v1/jobs'));
    expect(r2.status).toBe(502);
    expect(r2.headers.get('content-type')).toBe('text/html');
  });

  it('refuses over-long URLs and never follows upstream redirects', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    expect((await proxy(req(`/api/v1/jobs?q=${'a'.repeat(9000)}`))).status).toBe(414);
    expect(up.calls).toHaveLength(0);
    await proxy(req('/api/v1/jobs'));
    expect(up.calls[0]!.init.redirect).toBe('manual');
  });

  it('upstream target is fixed by configuration, whatever the request says', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    await proxy(new Request('http://localhost:3000/api/v1/jobs', { headers: { host: 'evil.test', 'x-forwarded-host': 'evil.test' } }));
    expect(new URL(up.calls[0]!.url).origin).toBe(TARGET);
  });
});

describe('proxy helpers', () => {
  it('parses and re-encodes path segments', () => {
    expect(parseApiPath('/api/v1/orgs/kestrel-systems')).toEqual({ ok: true, path: '/orgs/kestrel-systems', encoded: '/orgs/kestrel-systems' });
    expect(parseApiPath('/api/v1/jobs/a b')).toEqual({ ok: false });
    expect(parseApiPath('/api/v1//jobs')).toEqual({ ok: false });
    expect(parseApiPath('/api/v2/jobs')).toEqual({ ok: false });
  });
  it('filters cookies and set-cookie values', () => {
    expect(filterCookieHeader('a=1; grooveli_session=x')).toBe('grooveli_session=x');
    expect(filterCookieHeader('a=1')).toBeNull();
    expect(rewriteSetCookies(['grooveli_session=; Path=/; Domain=.example.test; Max-Age=0'])).toEqual(['grooveli_session=; Path=/; Max-Age=0']);
  });
});

// ── Assignment 09 / FE-905: rate-limit metadata survives the proxy ───────
describe('Retry-After through the same-origin proxy', () => {
  it('passes a 429 and its Retry-After to the browser client, which exposes the wait', async () => {
    const up = upstream(() => new Response(JSON.stringify({ success: false, message: 'Too many requests', error: { code: 'RATE_LIMITED' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '120' } }));
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    const res = await proxy(req('/api/v1/auth/email/resend', { method: 'POST', headers: { origin: ORIGIN } }));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('120');

    // The browser client behind the proxy (same origin) turns it into retryAfterMs; nothing is invented when absent.
    const viaProxy = ((input: RequestInfo | URL, init: RequestInit = {}) => proxy(new Request(new URL(String(input), ORIGIN), { ...init, headers: { ...(init.headers as Record<string, string>), origin: ORIGIN } }))) as typeof fetch;
    const client = createApiClient({ baseUrl: '/api/v1', fetch: viaProxy });
    const e = (await client.post('/auth/email/resend', { timeoutProfile: 'auth' }).catch((x) => x)) as ApiError;
    expect(e).toMatchObject({ category: 'rate-limited', retryAfterMs: 120_000 });

    const bare = createApiProxy({ target: TARGET, fetch: upstream(() => new Response(JSON.stringify({ success: false, message: 'Too many', error: { code: 'RATE_LIMITED' } }), { status: 429, headers: { 'content-type': 'application/json' } })).fetch });
    const bareClient = createApiClient({ baseUrl: '/api/v1', fetch: ((input: RequestInfo | URL, init: RequestInit = {}) => bare(new Request(new URL(String(input), ORIGIN), { ...init, headers: { ...(init.headers as Record<string, string>), origin: ORIGIN } }))) as typeof fetch });
    expect(await bareClient.post('/auth/email/resend', { timeoutProfile: 'auth' }).catch((x) => x)).toMatchObject({ category: 'rate-limited', retryAfterMs: null });
  });
});

// ── G02-02: trusted visitor-IP forwarding (backend/api/src/common/throttle.guard.ts) ───────
describe('trusted visitor-IP forwarding', () => {
  // Synthetic test value (not a real secret): 40 characters, above the backend's 32-character minimum.
  const SECRET = 'synthetic-test-proxy-secret-0000000000000';
  const ENABLED = parseProxyForwarding({ secret: SECRET, clientIpHeader: 'x-real-ip' });
  const SPOOF = { [PROXY_CLIENT_IP_HEADER]: '6.6.6.6', [PROXY_SECRET_HEADER]: 'spoofed-secret-value-from-the-browser-000' };
  const sentHeaders = (up: ReturnType<typeof upstream>, i = 0) => new Headers(up.calls[i]!.init.headers);

  it('is enabled only with a long-enough secret and a platform-provided IP header', () => {
    expect(ENABLED).toEqual({ enabled: true, secret: SECRET, clientIpHeader: 'x-real-ip' });
    expect(parseProxyForwarding({ secret: SECRET, clientIpHeader: ' X-Vercel-Forwarded-For ' })).toMatchObject({ enabled: true, clientIpHeader: 'x-vercel-forwarded-for' });
    expect(parseProxyForwarding({})).toEqual({ enabled: false, reason: 'secret-missing' });
    expect(parseProxyForwarding({ secret: '   ', clientIpHeader: 'x-real-ip' })).toEqual({ enabled: false, reason: 'secret-missing' });
    expect(parseProxyForwarding({ secret: 'x'.repeat(PROXY_SECRET_MIN_LENGTH - 1), clientIpHeader: 'x-real-ip' })).toEqual({ enabled: false, reason: 'secret-too-short' });
    expect(parseProxyForwarding({ secret: SECRET })).toEqual({ enabled: false, reason: 'ip-source-missing' });
    // Browser-controllable or ambiguous sources are never accepted as the IP source.
    for (const h of ['x-forwarded-for', 'forwarded', 'cf-connecting-ip', 'true-client-ip', PROXY_CLIENT_IP_HEADER, 'host'])
      expect(parseProxyForwarding({ secret: SECRET, clientIpHeader: h }), h).toEqual({ enabled: false, reason: 'ip-source-not-trusted' });
    // A disabled result never carries the secret.
    expect(JSON.stringify(parseProxyForwarding({ secret: SECRET, clientIpHeader: 'x-forwarded-for' }))).not.toContain(SECRET);
    expect(JSON.stringify(parseProxyForwarding({ secret: SECRET.slice(0, 20), clientIpHeader: 'x-real-ip' }))).not.toContain(SECRET.slice(0, 20));
  });

  it('accepts exactly one IPv4/IPv6 address (no lists, ports, zones or brackets)', () => {
    for (const ok of ['203.0.113.7', '0.0.0.0', '255.255.255.255', '::1', '2001:db8::1', '2001:DB8::A', '::ffff:198.51.100.1', '1:2:3:4:5:6:7:8', ' 203.0.113.7 '])
      expect(parseVisitorIp(ok), ok).toBe(ok.trim());
    for (const bad of [null, '', ' ', '203.0.113.7, 10.0.0.1', '203.0.113.7:443', '256.1.1.1', '01.2.3.4', '1.2.3', '1.2.3.4.5', '[::1]', 'fe80::1%eth0', '2001:db8:::1', '1::2::3', 'gggg::1', 'unknown', 'localhost', '0x7f.0.0.1', 'a'.repeat(46)])
      expect(parseVisitorIp(bad), String(bad)).toBeNull();
  });

  it('disabled (default): adds nothing and strips browser-sent x-grooveli-* headers', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch });
    await proxy(req('/api/v1/auth/login', { method: 'POST', body: '{}', headers: { origin: ORIGIN, 'x-real-ip': '203.0.113.7', ...SPOOF } }));
    const sent = sentHeaders(up);
    expect(sent.get(PROXY_CLIENT_IP_HEADER)).toBeNull();
    expect(sent.get(PROXY_SECRET_HEADER)).toBeNull();
    expect(sent.get('x-real-ip')).toBeNull();
  });

  it('enabled: injects the platform IP and the secret server-side, replacing any spoofed values', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch, forwarding: ENABLED });
    await proxy(req('/api/v1/auth/login', { method: 'POST', body: '{}', headers: { origin: ORIGIN, 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '9.9.9.9', ...SPOOF } }));
    await proxy(req('/api/v1/games', { headers: { 'x-real-ip': '2001:db8::7' } }));
    const first = sentHeaders(up, 0);
    expect(first.get(PROXY_CLIENT_IP_HEADER)).toBe('203.0.113.7');
    expect(first.get(PROXY_SECRET_HEADER)).toBe(SECRET);
    // The platform header itself is not forwarded; neither is any other IP header.
    for (const h of ['x-real-ip', 'x-forwarded-for']) expect(first.get(h), h).toBeNull();
    expect(sentHeaders(up, 1).get(PROXY_CLIENT_IP_HEADER)).toBe('2001:db8::7');
    // The secret goes only to the configured backend origin.
    for (const c of up.calls) expect(new URL(c.url).origin).toBe(TARGET);
  });

  it('enabled but no single valid platform IP: sends neither header (never a guessed or spoofed IP)', async () => {
    for (const ip of [undefined, '', 'unknown', '203.0.113.7, 10.0.0.1', '203.0.113.7:443']) {
      const up = upstream();
      const proxy = createApiProxy({ target: TARGET, fetch: up.fetch, forwarding: ENABLED });
      await proxy(req('/api/v1/games', { headers: { ...(ip === undefined ? {} : { 'x-real-ip': ip }), ...SPOOF } }));
      const sent = sentHeaders(up);
      expect(sent.get(PROXY_CLIENT_IP_HEADER), String(ip)).toBeNull();
      expect(sent.get(PROXY_SECRET_HEADER), String(ip)).toBeNull();
    }
  });

  it('keeps the existing protections: CSRF refusal, operation allow-list and no-target 503 never reach upstream', async () => {
    const up = upstream();
    const proxy = createApiProxy({ target: TARGET, fetch: up.fetch, forwarding: ENABLED });
    expect((await proxy(req('/api/v1/auth/login', { method: 'POST', body: '{}', headers: { origin: 'https://evil.test', 'x-real-ip': '203.0.113.7' } }))).status).toBe(403);
    expect((await proxy(req('/api/v1/not-documented', { headers: { 'x-real-ip': '203.0.113.7' } }))).status).toBe(404);
    expect(up.calls).toHaveLength(0);
    expect((await createApiProxy({ target: undefined, fetch: up.fetch, forwarding: ENABLED })(req('/api/v1/games'))).status).toBe(503);
    expect(up.calls).toHaveLength(0);
  });

  it('never exposes the secret in any response (success, error, echo attempts, redirects, timeouts)', async () => {
    const echo = upstream(({ init }) => {
      const h = new Headers(init.headers);
      // A misbehaving upstream that echoes every request header back, including the secret.
      const echoed: [string, string][] = [['content-type', 'application/json']];
      h.forEach((v, k) => echoed.push([k, v]));
      return new Response(JSON.stringify({ success: false, message: 'err', error: { code: 'INTERNAL' } }), { status: 500, headers: echoed });
    });
    const redirect = upstream(() => new Response(null, { status: 302, headers: { location: `https://elsewhere.test/?s=${SECRET}` } }));
    const slow = upstream(({ init }) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    const responses = [
      await createApiProxy({ target: TARGET, fetch: echo.fetch, forwarding: ENABLED })(req('/api/v1/games', { headers: { 'x-real-ip': '203.0.113.7' } })),
      await createApiProxy({ target: TARGET, fetch: redirect.fetch, forwarding: ENABLED })(req('/api/v1/games', { headers: { 'x-real-ip': '203.0.113.7' } })),
      await createApiProxy({ target: TARGET, fetch: slow.fetch, forwarding: ENABLED, timeoutMs: 5 })(req('/api/v1/games', { headers: { 'x-real-ip': '203.0.113.7' } })),
    ];
    expect(responses.map((r) => r.status)).toEqual([500, 502, 504]);
    for (const r of responses) {
      const all: string[] = [];
      r.headers.forEach((v, k) => all.push(`${k}: ${v}`));
      expect(all.join('\n')).not.toContain(SECRET);
      expect(r.headers.get(PROXY_SECRET_HEADER)).toBeNull();
      expect(await r.text()).not.toContain(SECRET);
    }
    // Redirects are not followed, so the secret is never re-sent to another host.
    expect(redirect.calls).toHaveLength(1);
    expect(redirect.calls[0]!.init.redirect).toBe('manual');
  });
});
