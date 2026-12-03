import {
  CITY_BRIDGE_STORAGE_KEY,
  DEFAULT_AVATAR,
  decodeAvatar,
  isSafeId,
  parseCityBridge,
  parseDistrict,
  type AvatarConfig,
  type CityBridgePayload,
  type DistrictId,
} from '@grooveli/frontend-domain/public';
import type { CityVisitor } from '@grooveli/frontend-domain/api';

export interface CityIdentity {
  displayName: string;
  level: number | null;
  /** 0..1 progress to the next level when the web app supplied it; never invented. */
  levelProgress: number | null;
  avatar: AvatarConfig;
  /** session = API mode; unavailable means the backend could not establish identity. */
  source: 'bridge' | 'url' | 'guest' | 'session' | 'checking' | 'unavailable';
}

export interface CityLaunchParams {
  district: DistrictId | null;
  organizationId: string | null;
  forceDirectory: boolean;
}

/** Validates allowlisted URL parameters. Anything else in the query is ignored. */
export function parseLaunchParams(search: string): CityLaunchParams {
  const p = new URLSearchParams(search);
  const org = p.get('org');
  return {
    district: parseDistrict(p.get('district')),
    organizationId: org && isSafeId(org) ? org : null,
    forceDirectory: p.get('renderer') === '2d',
  };
}

export function readBridge(storage: Pick<Storage, 'getItem'> | null): CityBridgePayload | null {
  try {
    return parseCityBridge(storage?.getItem(CITY_BRIDGE_STORAGE_KEY) ?? null);
  } catch {
    return null;
  }
}

/**
 * Identity resolution order:
 * 1. Same-origin public bridge written by the web app (validated).
 * 2. Cosmetic `?avatar=` code (validated; carries no PII).
 * 3. Guest.
 * The city never receives tokens, emails or private profile data.
 */
export function resolveIdentity(search: string, bridge: CityBridgePayload | null): CityIdentity {
  const urlAvatar = decodeAvatar(new URLSearchParams(search).get('avatar'));
  if (bridge?.avatar) {
    return { displayName: bridge.displayName ?? 'Explorer', level: bridge.level, levelProgress: bridge.levelProgress ?? null, avatar: urlAvatar ?? bridge.avatar, source: 'bridge' };
  }
  if (urlAvatar) return { displayName: 'Explorer', level: null, levelProgress: null, avatar: urlAvatar, source: 'url' };
  return { displayName: 'Guest', level: null, levelProgress: null, avatar: DEFAULT_AVATAR, source: 'guest' };
}

/**
 * API mode: identity comes only from the backend session via GET /city/me
 * (public-safe: name, level, avatar). URL avatar codes and the demo bridge are
 * ignored. While the check is in flight the visitor is shown as "checking";
 * only a successful null response establishes a guest.
 */
export function identityFromVisitor(visitor: CityVisitor | null | undefined, state: 'pending' | 'success' | 'error', error?: unknown): CityIdentity {
  if (state === 'pending') return { displayName: 'Checking sign-in…', level: null, levelProgress: null, avatar: DEFAULT_AVATAR, source: 'checking' };
  if (state === 'error' || error) return { displayName: 'Sign-in unavailable', level: null, levelProgress: null, avatar: DEFAULT_AVATAR, source: 'unavailable' };
  if (!visitor) return { displayName: 'Guest', level: null, levelProgress: null, avatar: DEFAULT_AVATAR, source: 'guest' };
  return { displayName: visitor.displayName, level: visitor.level, levelProgress: visitor.levelProgress, avatar: visitor.avatar, source: 'session' };
}

/** Web sign-in returns to this allowlisted place without forwarding arbitrary query parameters. */
export function citySignInHref(webUrl: string, search: string): string {
  const launch = parseLaunchParams(search);
  const params = new URLSearchParams();
  if (launch.district) params.set('district', launch.district);
  if (launch.organizationId) params.set('org', launch.organizationId);
  if (launch.forceDirectory) params.set('renderer', '2d');
  const query = params.size ? `?${params.toString()}` : '';
  const back = `/city/${query}`;
  return `${webUrl.replace(/\/$/, '')}/login?next=${encodeURIComponent(back)}`;
}
