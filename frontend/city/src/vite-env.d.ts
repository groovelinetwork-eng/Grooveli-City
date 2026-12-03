/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WEB_URL?: string;
  readonly VITE_DATA_MODE?: string;
  /** Browser API base; default /api/v1 (same-origin proxy). */
  readonly VITE_API_BASE_URL?: string;
  /** Per-request timeout in ms (default 30000). */
  readonly VITE_API_TIMEOUT_MS?: string;
  /** External market charts page opened by the Global Markets billboard (needs product confirmation). */
  readonly VITE_MARKETS_URL?: string;
  /** Optional market-feed override. API mode defaults to /api/v1/city/markets; mock mode ignores it. */
  readonly VITE_MARKETS_FEED_URL?: string;
  /** Billboard refresh interval in seconds (min 15). */
  readonly VITE_MARKETS_REFRESH_SECONDS?: string;
}
