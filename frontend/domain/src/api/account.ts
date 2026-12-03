import type { ApiClient } from './client';
import { contractViolation } from './errors';
import type { CallOptions } from './types';

type Call = Pick<CallOptions, 'signal'>;

export interface AccountService {
  requestExport(opts?: Call): Promise<{ requestId: string; status: 'queued' | 'ready' }>;
  deleteAccount(password: string, opts?: Call): Promise<void>;
}

export function createAccountService(client: ApiClient): AccountService {
  return {
    async requestExport(opts = {}) {
      const result = await client.get('/me/export', { signal: opts.signal, timeoutProfile: 'transfer' });
      if (!result || typeof result.requestId !== 'string' || (result.status !== 'queued' && result.status !== 'ready')) {
        throw contractViolation('GET /me/export', 'Export request is malformed');
      }
      return { requestId: result.requestId, status: result.status };
    },
    async deleteAccount(password, opts = {}) {
      await client.delete('/me/account', { body: { password }, signal: opts.signal, timeoutProfile: 'auth' });
    },
  };
}
