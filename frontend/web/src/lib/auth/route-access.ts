/**
 * Route → access requirement (API mode). Organisation routes take their
 * permission from the same specs that drive the org navigation, so the nav
 * and the route gate never disagree. UX only — the backend enforces.
 */
import type { RouteRequirement } from '@grooveli/frontend-domain/api';
import { ORG_NAV_SPECS } from '@/components/shell/org-nav';

const SESSION_PREFIXES = ['/app', '/account', '/select-organization', '/onboarding', '/dashboard'];

const ORG_SPECS = ORG_NAV_SPECS.flatMap((s) => s.items);

export function routeRequirement(pathname: string): RouteRequirement | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/org' || path.startsWith('/org/')) {
    let best: (typeof ORG_SPECS)[number] | null = null;
    for (const spec of ORG_SPECS) {
      const matches = spec.exact ? path === spec.href : path === spec.href || path.startsWith(`${spec.href}/`);
      if (matches && (!best || spec.href.length > best.href.length)) best = spec;
    }
    return { auth: 'organization', ...(best?.permission ? { permission: best.permission } : {}) };
  }
  if (SESSION_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return { auth: 'session' };
  return null;
}

/** Prefixes the middleware protects (signed-out visitors are sent to /login without a network call). */
export const PROTECTED_PREFIXES = ['/org', ...SESSION_PREFIXES];
