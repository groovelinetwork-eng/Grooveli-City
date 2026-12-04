'use client';

import { buildCityUrl, encodeAvatar, type DistrictId } from '@grooveli/frontend-domain';
import { config } from './config';
import { useDemoStore } from './store/store';

/**
 * Web → city link. Carries only an allowlisted district/org id and a cosmetic
 * avatar code (no names, tokens or PII). When the city is served same-origin
 * via the /city proxy it additionally reads the public bridge payload.
 */
export function useCityHref(opts: { district?: DistrictId | null; organizationId?: string | null } = {}) {
  // The demo persona's avatar is mock-mode state; API mode sends no avatar until Step 2/11 supply a real one.
  const avatar = useDemoStore((s) => (config.dataMode === 'mock' && s.session?.personaId === 'candidate' ? s.candidate.avatar : null));
  return buildCityUrl(config.cityUrl, { ...opts, avatarCode: avatar ? encodeAvatar(avatar) : null });
}
