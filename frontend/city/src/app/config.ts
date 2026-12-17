import { DEFAULT_TIMEOUT_MS, normaliseBaseUrl, parseDataMode, parsePositiveInt, parseRealtimeOrigin, type DataMode } from '@grooveli/frontend-domain/api';

export type { DataMode };

/** Production deployments must set VITE_DATA_MODE explicitly (enforced in vite.config.ts). */
function mode(): DataMode {
  return parseDataMode(import.meta.env.VITE_DATA_MODE, { source: 'VITE_DATA_MODE' });
}

/**
 * Validates an external destination from configuration: absolute http(s) only,
 * no embedded credentials. Anything else is treated as "not configured".
 */
export function safeExternalUrl(raw: string | null | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Origin of the Grooveli web app, for business-workflow links and sign-in.
 *  - `VITE_WEB_URL` when set to a valid absolute http(s) URL (no credentials);
 *  - development (standalone city on :3001): the local web app, http://localhost:3000;
 *  - production builds without it: the page's own origin. The deployed city is served by the web app
 *    under /city/ (same origin), so links stay on the deployment instead of silently pointing at
 *    localhost. A standalone production city on another origin must set VITE_WEB_URL.
 */
export function resolveWebUrl(raw: string | null | undefined, dev: boolean, origin: string | null | undefined): string {
  const configured = safeExternalUrl(raw);
  if (configured) return configured.replace(/\/$/, '');
  if (dev) return 'http://localhost:3000';
  return (origin ?? '').replace(/\/$/, '');
}

import { safeFeedUrl } from '../services/markets';

const dataMode = mode();
const apiBaseUrl = normaliseBaseUrl(import.meta.env.VITE_API_BASE_URL || '/api/v1');
const configuredMarketsFeedUrl = safeFeedUrl(import.meta.env.VITE_MARKETS_FEED_URL);

export const cityConfig = {
  /** Canonical web app origin for business workflows. */
  webUrl: resolveWebUrl(import.meta.env.VITE_WEB_URL, import.meta.env.DEV, typeof window === 'undefined' ? null : window.location.origin),
  dataMode,
  /** Browser API base. Default /api/v1: same origin (Next.js proxy when served under the web app, Vite proxy in standalone dev). */
  apiBaseUrl,
  apiTimeoutMs: parsePositiveInt(import.meta.env.VITE_API_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, { min: 1000, max: 60_000 }),
  /** Market charts page for the Global Markets billboard; null until a destination is approved and configured. */
  marketsUrl: safeExternalUrl(import.meta.env.VITE_MARKETS_URL),
  /** API mode reads the public backend endpoint; mock mode uses only fictional fixture prices. */
  marketsFeedUrl: configuredMarketsFeedUrl ?? (dataMode === 'api' ? `${apiBaseUrl.replace(/\/$/, '')}/city/markets` : null),
  /** Billboard refresh interval (ms). Defaults: 30 s mock, 60 s API. */
  marketsRefreshMs: Math.max(15, Number(import.meta.env.VITE_MARKETS_REFRESH_SECONDS) || (dataMode === 'api' ? 60 : 30)) * 1000,
  /**
   * Backend origin for live presence (wss://…, origin only). The same-origin API proxy can't carry
   * WebSockets, so the city connects straight to the backend with a one-time ticket. Unset: other
   * players aren't shown (API mode); invalid: shown as a configuration problem.
   */
  realtimeOrigin: parseRealtimeOrigin(import.meta.env.VITE_REALTIME_ORIGIN, { production: !import.meta.env.DEV }),
} as const;
