// @vitest-environment node
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { toWebRequest, sendWebResponse } from '../vite.api-proxy';

describe('Vite dev proxy adapter', () => {
  let server: Server | null = null;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('converts Node requests to Fetch requests and streams responses back, keeping Set-Cookie', async () => {
    server = createServer(async (req, res) => {
      const ctrl = new AbortController();
      const webReq = toWebRequest(req, ctrl.signal);
      const body = webReq.method === 'POST' ? await webReq.text() : '';
      await sendWebResponse(
        res,
        new Response(JSON.stringify({ method: webReq.method, url: webReq.url, body, cookie: webReq.headers.get('cookie') }), {
          status: 201,
          headers: [
            ['content-type', 'application/json'],
            ['set-cookie', 'grooveli_session=a; Path=/; HttpOnly'],
            ['set-cookie', 'other=b'],
          ],
        }),
      );
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as AddressInfo;
    const result = await new Promise<{ status: number; cookies: string[]; json: Record<string, string> }>((resolve, reject) => {
      const r = httpRequest({ host: '127.0.0.1', port, path: '/api/v1/auth/login?x=1', method: 'POST', headers: { 'content-type': 'application/json', cookie: 'grooveli_session=s' } }, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode!, cookies: res.headers['set-cookie'] ?? [], json: JSON.parse(data) }));
      });
      r.on('error', reject);
      r.end('{"a":1}');
    });
    expect(result.status).toBe(201);
    expect(result.json).toMatchObject({ method: 'POST', url: `http://127.0.0.1:${port}/api/v1/auth/login?x=1`, body: '{"a":1}', cookie: 'grooveli_session=s' });
    expect(result.cookies).toEqual(['grooveli_session=a; Path=/; HttpOnly', 'other=b']);
  });
});
