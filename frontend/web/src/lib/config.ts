/**
 * Public runtime configuration. Everything here ships to the browser — never
 * place secrets in NEXT_PUBLIC_* variables. The backend origin used by the
 * same-origin proxy (API_PROXY_TARGET) is server-only and is not read here.
 */
import { DEFAULT_TIMEOUT_MS, effectiveCvLimit, effectiveHrDocLimit, normaliseBaseUrl, parseDataMode, parsePositiveInt, parseRealtimeOrigin, type DataMode } from '@grooveli/frontend-domain/api';

export type { DataMode };

/**
 * Games live channel origin (NEXT_PUBLIC_GAMES_REALTIME_ORIGIN): the backend's
 * wss:// origin, which must list this site in its CORS_ORIGINS. Unset → the live
 * channel is off and games use HTTP polling only. An invalid value also turns it
 * off (reported as `error`) rather than breaking the app.
 */
function gamesRealtimeConfig(): { origin: string | null; error: string | null } {
  const parsed = parseRealtimeOrigin(process.env.NEXT_PUBLIC_GAMES_REALTIME_ORIGIN, { production: process.env.NODE_ENV === 'production' });
  if (!parsed) return { origin: null, error: null };
  return parsed.ok ? { origin: parsed.origin, error: null } : { origin: null, error: `NEXT_PUBLIC_GAMES_REALTIME_ORIGIN: ${parsed.reason}` };
}

export const config = {
  /** mock = synthetic fixtures; api = real backend for integrated features. Production deployments must set it (next.config.mjs). */
  dataMode: parseDataMode(process.env.NEXT_PUBLIC_DATA_MODE, { source: 'NEXT_PUBLIC_DATA_MODE' }),
  /** Browser API base. Default: same-origin proxy (src/app/api/v1/[...path]/route.ts). */
  apiBaseUrl: normaliseBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL || '/api/v1'),
  /** Warm-read timeout (ms). Cold-start, auth and transfer budgets: frontend/domain/src/api/timeouts.ts. */
  apiTimeoutMs: parsePositiveInt(process.env.NEXT_PUBLIC_API_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, { min: 1000, max: 60_000 }),
  cityUrl: process.env.NEXT_PUBLIC_CITY_URL ?? '/city/',
  /** Effective CV upload limit (bytes): defaults to 4 MiB to stay under the ~4.5 MB hosting body limit; never above the backend's 5 MB. */
  cvUploadMaxBytes: effectiveCvLimit(Number(process.env.NEXT_PUBLIC_CV_UPLOAD_MAX_BYTES) || null),
  /** Effective HR document upload limit (bytes): default 4 MiB for the ~4.5 MB hosting body limit; never above the backend's 10 MB. */
  hrDocumentUploadMaxBytes: effectiveHrDocLimit(Number(process.env.NEXT_PUBLIC_HR_DOCUMENT_UPLOAD_MAX_BYTES) || null),
  /** Simulated latency for mock adapters so loading states are exercised. */
  mockLatencyMs: process.env.NODE_ENV === 'test' ? 0 : 250,
  /** Dev-only integration harness at /dev/integration (never on in production unless explicitly enabled). */
  integrationHarness: process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_ENABLE_INTEGRATION_HARNESS === 'true',
  /** Games live channel; null origin = HTTP polling only (the default). */
  gamesRealtime: gamesRealtimeConfig(),
} as const;
