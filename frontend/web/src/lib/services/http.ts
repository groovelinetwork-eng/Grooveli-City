import type { DataService } from './contracts';

export class ApiNotAvailableError extends Error {
  constructor(public readonly operation: string) {
    super(
      `"${operation}" is not connected to the Grooveli API yet. The app is in API mode, so no request was sent and no mock data is used. ` +
        'It will be integrated in its roadmap stage (frontend/docs/integration/FEATURE_INVENTORY.md).',
    );
    this.name = 'ApiNotAvailableError';
  }
}

/**
 * API-mode stand-in for the legacy DataService (demo-store mutations).
 *
 * The previous adapter posted every call to a generic `/{group}/{operation}`
 * route, which the backend does not provide. Integrated features now use the
 * typed REST client (`@grooveli/frontend-domain/api`) through feature hooks;
 * everything not yet migrated rejects here, visibly and without network
 * traffic. Pages for those features are also hidden in API mode by
 * IntegrationRouteGate, so this is a second line of defence.
 */
export function createPendingApiService(): DataService {
  return new Proxy({} as DataService, {
    get(_t, group: string) {
      return new Proxy(
        {},
        {
          get(_g, operation: string) {
            return async () => {
              throw new ApiNotAvailableError(`${group}.${operation}`);
            };
          },
        },
      );
    },
  });
}
