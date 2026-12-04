import { describe, expect, it } from 'vitest';
import { adaptSocialProfile, createApiClient, createSocialService, eventPhase, queryKeys, safeExternalUrl, socialQueries, validateMessageText, validateOtherPerson, validatePostText, validateReport, type ApiSchemas } from '../src/api';

const profile: ApiSchemas['SocialProfile'] = {
  id: 'account-1',
  name: 'A member',
  headline: 'Builder',
  district: 'tech',
  avatar: { body: 1, skin: 2, hair: 3, hairColor: 4, outfit: 5, outfitColor: 6, accessory: 7 },
  interests: ['design'],
};

describe('social integration rules', () => {
  it('keeps the account id and only public profile fields', () => {
    expect(adaptSocialProfile(profile, 'test')).toMatchObject({ id: 'account-1', name: 'A member', interests: ['design'] });
  });
  it('validates social content and self-targeted actions', () => {
    expect(validatePostText('   ')).toBeTruthy();
    expect(validateMessageText('hello')).toBeNull();
    expect(validateOtherPerson('same', 'same')).toBeTruthy();
    expect(validateReport({ targetId: 'p', targetType: 'profile', reason: 'spam' })).toBeNull();
  });
  it('rejects unsafe links and classifies event participation from backend times', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('https://grooveli.example/path')).toBe('https://grooveli.example/path');
    expect(eventPhase({ start: '2026-01-01T10:00:00Z', end: '2026-01-01T11:00:00Z' }, Date.parse('2026-01-01T10:30:00Z'))).toBe('ongoing');
  });

  it('uses the supplied message idempotency key and filters messages to the requested conversation', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/health')) return new Response(JSON.stringify({ success: true, data: { status: 'ok' } }), { headers: { 'content-type': 'application/json' } });
      if (init.method === 'POST') return new Response(JSON.stringify({ success: true, data: { id: 'm1', conversationId: 'c1', fromMe: true, text: 'hello', at: '2026-01-01T10:00:00Z', readAt: null } }), { headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ success: true, data: { items: [
        { id: 'm1', conversationId: 'c1', fromMe: true, text: 'hello', at: '2026-01-01T10:00:00Z', readAt: null },
        { id: 'm2', conversationId: 'c2', fromMe: false, text: 'private to another chat', at: '2026-01-01T10:01:00Z', readAt: null },
      ], page: 1, pageSize: 50, total: 2, hasNextPage: false } }), { headers: { 'content-type': 'application/json' } });
    };
    const svc = createSocialService(createApiClient({ baseUrl: '/api/v1', fetch: fetch as typeof globalThis.fetch }));
    await svc.sendMessage('c1', 'hello', { idempotencyKey: 'same-attempt-key' });
    const sent = calls.find(({ init }) => init.method === 'POST');
    expect(new Headers(sent?.init.headers).get('idempotency-key')).toBe('same-attempt-key');
    expect((await svc.listMessages('c1', {})).items.map((message) => message.id)).toEqual(['m1']);

    expect(socialQueries.messages(svc, 'u1', 'c1').queryKey).not.toEqual(socialQueries.messages(svc, 'u2', 'c1').queryKey);
    expect(socialQueries.communities(svc, 'u1', {}).queryKey).not.toEqual(socialQueries.communities(svc, 'u2', {}).queryKey);
    expect(queryKeys.user('api', 'u1', 'messages', { conversationId: 'c1' })).not.toEqual(queryKeys.user('api', 'u2', 'messages', { conversationId: 'c1' }));
  });
});
