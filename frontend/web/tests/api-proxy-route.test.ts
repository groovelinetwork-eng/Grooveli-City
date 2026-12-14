// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Next.js route handler wires the shared proxy policy (tested in depth in
 * frontend/domain/tests/proxy.test.ts) to API_PROXY_TARGET.
 */
describe('/api/v1 route handler', () => {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{"success":true,"data":{"ok":true},"message":"OK"}', { headers: { 'content-type': 'application/json' } }));

  beforeEach(() => {
    vi.resetModules();
    upstream.mockClear();
    vi.stubGlobal('fetch', upstream);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('forwards documented operations to API_PROXY_TARGET with method and query', async () => {
    vi.stubEnv('API_PROXY_TARGET', 'https://api.example.test');
    const route = await import('@/app/api/v1/[...path]/route');
    const res = await route.GET(new Request('http://localhost:3000/api/v1/jobs?district=tech&page=1', { headers: { cookie: 'grooveli_demo_session=x; grooveli_session=abc' } }));
    expect(res.status).toBe(200);
    const [url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe('https://api.example.test/api/v1/jobs?district=tech&page=1');
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('cookie')).toBe('grooveli_session=abc');
    expect(route.dynamic).toBe('force-dynamic');
    expect(route.runtime).toBe('nodejs');
    // Next.js needs a literal; keep it equal to the coordinated policy (timeouts.ts).
    const { PROXY_MAX_DURATION_S } = await import('@grooveli/frontend-domain/api/proxy');
    expect(route.maxDuration).toBe(PROXY_MAX_DURATION_S);
  });

  it('does not forward arbitrary paths or cross-origin writes', async () => {
    vi.stubEnv('API_PROXY_TARGET', 'https://api.example.test');
    const route = await import('@/app/api/v1/[...path]/route');
    expect((await route.GET(new Request('http://localhost:3000/api/v1/internal/admin'))).status).toBe(404);
    expect((await route.POST(new Request('http://localhost:3000/api/v1/auth/logout', { method: 'POST', headers: { origin: 'https://evil.test' } }))).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards the visitor IP only when PROXY_SHARED_SECRET and API_PROXY_CLIENT_IP_HEADER are both set', async () => {
    const SECRET = 'synthetic-test-proxy-secret-0000000000000'; // test value, not a real secret
    const call = async (env: Record<string, string>) => {
      vi.resetModules();
      vi.unstubAllEnvs();
      upstream.mockClear();
      vi.stubEnv('API_PROXY_TARGET', 'https://api.example.test');
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      const route = await import('@/app/api/v1/[...path]/route');
      const res = await route.GET(new Request('http://localhost:3000/api/v1/games', { headers: { 'x-real-ip': '203.0.113.7', 'x-grooveli-client-ip': '6.6.6.6', 'x-grooveli-proxy-secret': 'spoofed' } }));
      const sent = new Headers(upstream.mock.calls[0]![1]?.headers);
      const echoed: string[] = [];
      res.headers.forEach((v, k) => echoed.push(`${k}: ${v}`));
      return { ip: sent.get('x-grooveli-client-ip'), secret: sent.get('x-grooveli-proxy-secret'), response: `${echoed.join('\n')}\n${await res.text()}` };
    };

    const on = await call({ PROXY_SHARED_SECRET: SECRET, API_PROXY_CLIENT_IP_HEADER: 'x-real-ip' });
    expect(on).toMatchObject({ ip: '203.0.113.7', secret: SECRET });
    expect(on.response).not.toContain(SECRET);

    const disabled: Record<string, string>[] = [{}, { PROXY_SHARED_SECRET: SECRET }, { API_PROXY_CLIENT_IP_HEADER: 'x-real-ip' }, { PROXY_SHARED_SECRET: 'too-short', API_PROXY_CLIENT_IP_HEADER: 'x-real-ip' }, { PROXY_SHARED_SECRET: SECRET, API_PROXY_CLIENT_IP_HEADER: 'x-forwarded-for' }];
    for (const env of disabled)
      expect(await call(env), JSON.stringify(Object.keys(env))).toMatchObject({ ip: null, secret: null });
  });

  it('fails closed when API_PROXY_TARGET is not configured', async () => {
    vi.stubEnv('API_PROXY_TARGET', '');
    const route = await import('@/app/api/v1/[...path]/route');
    const res = await route.GET(new Request('http://localhost:3000/api/v1/jobs'));
    expect(res.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
});
