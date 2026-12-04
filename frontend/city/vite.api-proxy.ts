/**
 * Dev/preview-server adapter for the shared same-origin API proxy
 * (frontend/domain/src/api/proxy.ts), so standalone city development at
 * :3001 follows exactly the same policy as the Next.js proxy at :3000.
 * In production the city is served by the web app, whose route handler
 * proxies /api/v1 — this plugin is not part of the city bundle.
 */
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { API_PREFIX, createApiProxy, proxyTimeoutFromEnv } from '../domain/src/api/proxy';

export function toWebRequest(req: IncomingMessage, signal: AbortSignal): Request {
  const host = req.headers.host ?? 'localhost';
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || k.startsWith(':')) continue;
    headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  const method = (req.method ?? 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  return new Request(`http://${host}${req.url ?? '/'}`, {
    method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as unknown as ReadableStream) : undefined,
    signal,
    ...(hasBody ? { duplex: 'half' } : {}),
  } as RequestInit);
}

export async function sendWebResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') res.setHeader(key, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie', cookies);
  if (!response.body) {
    res.end();
    return;
  }
  Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream).pipe(res);
}

export function apiProxyPlugin(target: string | undefined): Plugin {
  const proxy = createApiProxy({ target, timeoutMs: proxyTimeoutFromEnv(process.env.API_PROXY_TIMEOUT_MS) });
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url || !(req.url === API_PREFIX || req.url.startsWith(`${API_PREFIX}/`) || req.url.startsWith(`${API_PREFIX}?`))) return next();
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    proxy(toWebRequest(req, controller.signal))
      .then((response) => sendWebResponse(res, response))
      .catch(() => {
        if (!res.headersSent) {
          res.statusCode = 502;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ success: false, message: 'The Grooveli API could not be reached.', error: { code: 'SERVICE_UNAVAILABLE', source: 'proxy' } }));
        } else res.end();
      });
  };
  return {
    name: 'grooveli-api-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
