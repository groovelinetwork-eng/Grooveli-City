import { config } from '../config';
import type { DataService } from './contracts';
import { mockService } from './mock';
import { createPendingApiService } from './http';

export type { DataService } from './contracts';
export { ApiNotAvailableError } from './http';

let instance: DataService | null = null;

/**
 * Legacy demo-store service (mock mode). In API mode every operation that has
 * not been migrated to the typed REST client rejects visibly — there is never
 * a mock fallback. Integrated reads use `@/lib/api/hooks` instead.
 */
export function getService(): DataService {
  if (!instance) instance = config.dataMode === 'api' ? createPendingApiService() : mockService;
  return instance;
}

export const isMockMode = () => config.dataMode === 'mock';
