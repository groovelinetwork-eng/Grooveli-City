/**
 * Same-origin proxy: /api/v1/* → {API_PROXY_TARGET}/api/v1/*.
 *
 * The backend session cookie (httpOnly, SameSite=Lax) then belongs to this
 * origin, for the web app and for the city served under /city. The policy
 * (documented operations only, header and cookie allow-lists, CSRF origin
 * check, private no-store responses) lives in the shared, tested handler:
 * frontend/domain/src/api/proxy.ts.
 *
 * Server-only configuration (never NEXT_PUBLIC_):
 *   API_PROXY_TARGET      backend origin, e.g. https://grooveli-city.onrender.com
 *   API_PROXY_TIMEOUT_MS  upstream timeout, default 55000, capped at 55000
 *   PROXY_SHARED_SECRET   optional; the same value as the backend's PROXY_SHARED_SECRET (≥ 32 chars)
 *   API_PROXY_CLIENT_IP_HEADER  optional; the platform header holding the visitor IP
 *                         (Vercel: x-real-ip). Both must be set for visitor-IP forwarding;
 *                         otherwise nothing extra is sent (see parseProxyForwarding).
 */
import { createApiProxy, parseProxyForwarding, proxyTimeoutFromEnv } from '@grooveli/frontend-domain/api/proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Must be a literal for Next.js. Equals PROXY_MAX_DURATION_S (timeouts.ts): above the 55 s upstream
// timeout so the proxy answers a cold start with its own 504, and allowed on every Vercel plan.
export const maxDuration = 60;

let proxy: ((request: Request) => Promise<Response>) | null = null;
const handle = (request: Request) => {
  proxy ??= createApiProxy({
    target: process.env.API_PROXY_TARGET,
    timeoutMs: proxyTimeoutFromEnv(process.env.API_PROXY_TIMEOUT_MS),
    forwarding: parseProxyForwarding({ secret: process.env.PROXY_SHARED_SECRET, clientIpHeader: process.env.API_PROXY_CLIENT_IP_HEADER }),
  });
  return proxy(request);
};

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
