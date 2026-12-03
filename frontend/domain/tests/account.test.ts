import { describe, expect, it, vi } from 'vitest';
import { createAccountService, createApiClient } from '../src/api';

const envelope = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ success: true, data, message: 'OK' }), { status, headers: { 'content-type': 'application/json' } });

describe('account privacy controls', () => {
  it('requests export only at the authenticated-user endpoint and drops any returned private payload or link', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init });
      return envelope({ requestId: 'export-1', status: 'queued', contents: 'sensitive export', downloadUrl: 'https://private.example/download' });
    });
    const service = createAccountService(createApiClient({ baseUrl: '/api/v1', fetch: fetch as typeof globalThis.fetch }));

    const result = await service.requestExport();

    expect(result).toEqual({ requestId: 'export-1', status: 'queued' });
    expect(calls[0]?.url).toBe('/api/v1/me/export');
    expect(calls[0]?.init.credentials).toBe('same-origin');
    expect(calls[0]?.url).not.toMatch(/user|accountId/i);
  });

  it('sends a password-confirmed deletion once and does not retry an uncertain response', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init });
      if (String(input).endsWith('/health')) return envelope({ status: 'ok' });
      return new Response('unavailable', { status: 503 });
    });
    const service = createAccountService(createApiClient({ baseUrl: '/api/v1', fetch: fetch as typeof globalThis.fetch }));

    await expect(service.deleteAccount('required-password')).rejects.toThrow();

    const writes = calls.filter(({ url }) => url.endsWith('/me/account'));
    expect(writes).toHaveLength(1);
    expect(writes[0]?.init.method).toBe('DELETE');
    expect(JSON.parse(String(writes[0]?.init.body))).toEqual({ password: 'required-password' });
  });
});
