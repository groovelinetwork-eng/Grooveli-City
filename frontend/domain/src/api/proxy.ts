/**
 * Same-origin API proxy (server / dev-server only — never import from browser code).
 *
 * Browser → {frontend origin}/api/v1/... → this handler → {API_PROXY_TARGET}/api/v1/...
 *
 * Why: the backend session cookie is httpOnly + SameSite=Lax. Serving the API
 * from the frontend's own origin makes it a first-party cookie for the web
 * app and the city (which is served under the web origin at /city).
 *
 * Policy (fail closed):
 * - Upstream is a single configured origin; requests can only reach
 *   documented OpenAPI operations (method + path template). Anything else → 404.
 * - Path segments are validated and re-encoded (no traversal, no encoded slashes).
 * - CSRF: the backend checks Origin on unsafe methods. This handler enforces
 *   the same rule for its own origin (Origin must be present and equal, and
 *   Sec-Fetch-Site must not be cross-site), then forwards server-to-server
 *   without the browser Origin, which the backend treats as non-browser.
 * - Only allow-listed request headers are forwarded; the Cookie header is
 *   reduced to the session cookie. Only allow-listed response headers come
 *   back; Set-Cookie is limited to the session cookie with any Domain
 *   attribute removed so it binds to the frontend origin. HttpOnly, Secure,
 *   SameSite, Path and expiry are preserved.
 * - Responses for non-public operations are marked `private, no-store` so no
 *   shared cache (CDN) can serve one user's data to another.
 */
import { OPERATIONS } from './generated/operations';
import type { OperationInfo } from './operation-info';
import { DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS } from './timeouts';

export { PROXY_MAX_DURATION_S } from './timeouts';

export const API_PREFIX = '/api/v1';
export const SESSION_COOKIE = 'grooveli_session';
/** Upstream timeout: below the hosting function limit (60 s) so the proxy can answer 504 itself (timeouts.ts). */
export const DEFAULT_PROXY_TIMEOUT_MS = DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS;
export const DEFAULT_MAX_BODY_BYTES = 11 * 1024 * 1024; // 10 MB HR documents + multipart overhead
/** Longest accepted path + query (bytes); longer requests are refused with 414. */
export const MAX_URL_LENGTH = 8 * 1024;

/** Reads API_PROXY_TIMEOUT_MS; out-of-range values fall back to the default (never above the hosting limit). */
export function proxyTimeoutFromEnv(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1000 && n <= DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS ? n : DEFAULT_PROXY_UPSTREAM_TIMEOUT_MS;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const FORWARD_REQUEST_HEADERS = ['accept', 'accept-language', 'content-type', 'if-none-match', 'if-modified-since', 'idempotency-key', 'user-agent'];
const RETURN_RESPONSE_HEADERS = ['content-type', 'cache-control', 'etag', 'last-modified', 'x-request-id', 'retry-after', 'content-disposition', 'vary'];
const REQUEST_ID = /^[\w.-]{1,64}$/;

/**
 * Candidate-facing responses that include employer-internal fields. They are
 * removed here, server-side, so they never reach the browser (not even the
 * network panel). Proposed backend fix: omit them from `GET /me/interviews`.
 */
const RESPONSE_REDACTIONS: Record<string, (data: unknown) => unknown> = {
  listMyInterviews: (data) =>
    Array.isArray(data)
      ? data.map((i) => {
          if (!i || typeof i !== 'object') return i;
          const { notes: _notes, scorecard: _scorecard, ...visible } = i as Record<string, unknown>;
          return visible;
        })
      : data,
};

/** Applies a redaction to `{ success, data }`; an unparseable body is replaced, never passed through. */
export function redactEnvelope(text: string, redact: (data: unknown) => unknown): string {
  try {
    const body = JSON.parse(text) as { data?: unknown };
    return JSON.stringify(body && typeof body === 'object' && 'data' in body ? { ...body, data: redact(body.data) } : body);
  } catch {
    return JSON.stringify({ success: false, message: 'Unexpected response from the API.', error: { code: 'INTERNAL', source: 'proxy' } });
  }
}
const SEGMENT = /^[A-Za-z0-9._~@:+-]+$/;

export interface ApiProxyConfig {
  /** Backend origin, e.g. https://grooveli-city.onrender.com (a trailing /api/v1 is accepted). */
  target: string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBodyBytes?: number;
  operations?: readonly OperationInfo[];
  /** Extra origins allowed to send unsafe requests (besides the request's own origin). */
  allowedOrigins?: readonly string[];
}

export type ProxyTarget = { ok: true; origin: string } | { ok: false; reason: string };

/** Validates API_PROXY_TARGET: absolute http(s) origin, no credentials; http only for localhost. */
export function parseProxyTarget(raw: string | undefined): ProxyTarget {
  const v = raw?.trim();
  if (!v) return { ok: false, reason: 'API_PROXY_TARGET is not set' };
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return { ok: false, reason: 'API_PROXY_TARGET is not a valid URL' };
  }
  if (u.username || u.password) return { ok: false, reason: 'API_PROXY_TARGET must not contain credentials' };
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return { ok: false, reason: 'API_PROXY_TARGET must use https (http is allowed for localhost only)' };
  const path = u.pathname.replace(/\/+$/, '');
  if (path !== '' && path !== API_PREFIX) return { ok: false, reason: `API_PROXY_TARGET must be an origin (optionally ending in ${API_PREFIX})` };
  if (u.search || u.hash) return { ok: false, reason: 'API_PROXY_TARGET must not contain a query or fragment' };
  return { ok: true, origin: u.origin };
}

interface CompiledOperation {
  info: OperationInfo;
  regex: RegExp;
}

function compile(ops: readonly OperationInfo[]): CompiledOperation[] {
  return ops.map((info) => ({
    info,
    regex: new RegExp(`^${info.path.split('/').map((s) => (/^\{[^}]+\}$/.test(s) ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')}$`),
  }));
}

/** Matches a decoded API path (without /api/v1) to a documented operation. */
export function matchOperation(compiled: CompiledOperation[], method: string, path: string): OperationInfo | null {
  // Literal segments win over templated ones (e.g. /games/sessions/{id} vs /games/{gameId}/sessions).
  const candidates = compiled.filter((c) => c.info.method === method && c.regex.test(path));
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.info.path.replace(/\{[^}]+\}/g, '').length - a.info.path.replace(/\{[^}]+\}/g, '').length);
  return candidates[0]!.info;
}

export type PathResult = { ok: true; path: string; encoded: string } | { ok: false };

/** Splits `/api/v1/...`, decodes and validates each segment, and re-encodes it. */
export function parseApiPath(pathname: string): PathResult {
  if (!pathname.startsWith(`${API_PREFIX}/`)) return { ok: false };
  const raw = pathname.slice(API_PREFIX.length + 1).split('/');
  const decoded: string[] = [];
  for (const seg of raw) {
    let d: string;
    try {
      d = decodeURIComponent(seg);
    } catch {
      return { ok: false };
    }
    if (!d || d === '.' || d === '..' || !SEGMENT.test(d)) return { ok: false };
    decoded.push(d);
  }
  return { ok: true, path: `/${decoded.join('/')}`, encoded: `/${decoded.map(encodeURIComponent).join('/')}` };
}

/** Keeps only the session cookie from a Cookie header. */
export function filterCookieHeader(header: string | null): string | null {
  if (!header) return null;
  const kept = header
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return kept.length ? kept.join('; ') : null;
}

/** Keeps session Set-Cookie values only, without a Domain attribute. */
export function rewriteSetCookies(values: string[]): string[] {
  return values
    .filter((v) => v.trim().startsWith(`${SESSION_COOKIE}=`))
    .map((v) =>
      v
        .split(';')
        .map((p) => p.trim())
        .filter((p) => !/^domain=/i.test(p))
        .join('; '),
    );
}

function errorResponse(status: number, code: string, message: string, requestId?: string): Response {
  return new Response(JSON.stringify({ success: false, message, error: { code, ...(requestId ? { requestId } : {}), source: 'proxy' } }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function getSetCookies(headers: Headers): string[] {
  const h = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === 'function') return h.getSetCookie();
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

export function createApiProxy(config: ApiProxyConfig): (request: Request) => Promise<Response> {
  const target = parseProxyTarget(config.target);
  const compiled = compile(config.operations ?? OPERATIONS);
  const doFetch = config.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = config.timeoutMs ?? DEFAULT_PROXY_TIMEOUT_MS;
  const maxBody = config.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  return async function proxy(request: Request): Promise<Response> {
    const incomingId = request.headers.get('x-request-id');
    const requestId = incomingId && REQUEST_ID.test(incomingId) ? incomingId : undefined;
    if (!target.ok) return errorResponse(503, 'SERVICE_UNAVAILABLE', 'The API proxy is not configured.', requestId);

    const url = new URL(request.url);
    if (url.pathname.length + url.search.length > MAX_URL_LENGTH) return errorResponse(414, 'VALIDATION_FAILED', 'Request URL is too long.', requestId);
    const parsed = parseApiPath(url.pathname);
    if (!parsed.ok) return errorResponse(400, 'VALIDATION_FAILED', 'Invalid API path.', requestId);
    const method = request.method.toUpperCase();
    const op = matchOperation(compiled, method, parsed.path);
    if (!op) return errorResponse(404, 'NOT_FOUND', 'Unknown API operation.', requestId);

    if (!SAFE.has(method)) {
      const origin = request.headers.get('origin');
      const allowed = origin && (origin === url.origin || (config.allowedOrigins ?? []).includes(origin));
      if (!allowed || request.headers.get('sec-fetch-site') === 'cross-site') return errorResponse(403, 'FORBIDDEN', 'Origin not allowed', requestId);
    }

    const headers = new Headers();
    for (const name of FORWARD_REQUEST_HEADERS) {
      const v = request.headers.get(name);
      if (v) headers.set(name, v);
    }
    if (requestId) headers.set('x-request-id', requestId);
    const cookie = filterCookieHeader(request.headers.get('cookie'));
    if (cookie) headers.set('cookie', cookie);

    let body: ArrayBuffer | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const declared = Number(request.headers.get('content-length') ?? '0');
      if (declared > maxBody) return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request is too large.', requestId);
      body = await request.arrayBuffer();
      if (body.byteLength > maxBody) return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request is too large.', requestId);
      if (body.byteLength === 0) body = undefined;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onClientAbort = () => controller.abort();
    request.signal?.addEventListener('abort', onClientAbort, { once: true });

    let upstream: Response;
    try {
      upstream = await doFetch(`${target.origin}${API_PREFIX}${parsed.encoded}${url.search}`, { method, headers, body, redirect: 'manual', signal: controller.signal });
    } catch {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onClientAbort);
      if (timedOut) return errorResponse(504, 'SERVICE_UNAVAILABLE', 'The Grooveli API did not respond in time.', requestId);
      return errorResponse(502, 'SERVICE_UNAVAILABLE', 'The Grooveli API could not be reached.', requestId);
    }
    clearTimeout(timer);
    request.signal?.removeEventListener('abort', onClientAbort);

    if (upstream.status >= 300 && upstream.status < 400) return errorResponse(502, 'SERVICE_UNAVAILABLE', 'Unexpected redirect from the API.', requestId);

    const out = new Headers();
    for (const name of RETURN_RESPONSE_HEADERS) {
      const v = upstream.headers.get(name);
      if (v) out.set(name, v);
    }
    for (const c of rewriteSetCookies(getSetCookies(upstream.headers))) out.append('set-cookie', c);
    if (op.auth !== 'public' || out.has('set-cookie')) out.set('cache-control', 'private, no-store');

    const noBody = upstream.status === 204 || upstream.status === 304 || method === 'HEAD';
    const redact = RESPONSE_REDACTIONS[op.operationId];
    if (redact && !noBody && upstream.ok && (upstream.headers.get('content-type') ?? '').includes('json')) {
      return new Response(redactEnvelope(await upstream.text(), redact), { status: upstream.status, headers: out });
    }
    return new Response(noBody ? null : upstream.body, { status: upstream.status, headers: out });
  };
}
