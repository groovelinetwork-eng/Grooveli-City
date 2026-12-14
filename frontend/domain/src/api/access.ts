/**
 * Access model derived from the authoritative backend session.
 *
 * UX only: the backend enforces every permission, organisation membership and
 * plan module on each request. These helpers decide what to show and where to
 * route; they never grant anything. Roles come from the active membership's
 * `roles` (never from emails, persona names or seeded ids), and permissions
 * come from the role matrix that mirrors backend/api/src/auth/permissions.ts.
 */
import { ROLE_PERMISSIONS, type Permission } from '../permissions';
import type { OrgRole } from '../types';
import { resolveOrganizationContext, type OrgRoleDto, type SessionMembership, type SessionState } from './session';

export function permissionsForRoles(roles: readonly OrgRoleDto[]): ReadonlySet<Permission> {
  return new Set(roles.flatMap((r) => ROLE_PERMISSIONS[r as OrgRole] ?? []));
}

export interface AccessContext {
  signedIn: boolean;
  /** Active organisation membership, or null (none selected, none held, or stale). */
  activeMembership: SessionMembership | null;
  roles: readonly OrgRoleDto[];
  permissions: ReadonlySet<Permission>;
  memberships: readonly SessionMembership[];
}

export function accessFromSession(session: SessionState | null | undefined): AccessContext {
  const ctx = resolveOrganizationContext(session);
  const activeMembership = ctx.kind === 'active' ? ctx.membership : null;
  const roles = activeMembership?.roles ?? [];
  return {
    signedIn: session?.status === 'authenticated',
    activeMembership,
    roles,
    permissions: permissionsForRoles(roles),
    memberships: session?.status === 'authenticated' ? session.memberships : [],
  };
}

/** Where a signed-in user lands. Organisation members choose an organisation first (never auto-selected). */
export function homePathFor(session: SessionState | null | undefined): string {
  const ctx = resolveOrganizationContext(session);
  switch (ctx.kind) {
    case 'anonymous':
      return '/login';
    case 'active':
      return '/org';
    case 'selection-required':
    case 'stale':
      return '/select-organization';
    case 'no-memberships':
      return '/app';
  }
}

export interface RouteRequirement {
  /** session = any signed-in user; organization = an active organisation membership. */
  auth: 'session' | 'organization';
  /** Permission in the active organisation (UX gate; the backend enforces). */
  permission?: Permission;
}

export type RouteDecision =
  | { kind: 'allow' }
  | { kind: 'sign-in' }
  | { kind: 'select-organization' }
  /** Organisation area, but the user has no memberships at all. */
  | { kind: 'no-organization' }
  | { kind: 'forbidden'; permission: Permission };

export function decideRoute(requirement: RouteRequirement, session: SessionState | null | undefined): RouteDecision {
  if (!session || session.status !== 'authenticated') return { kind: 'sign-in' };
  if (requirement.auth === 'session') return { kind: 'allow' };
  const ctx = resolveOrganizationContext(session);
  if (ctx.kind === 'no-memberships') return { kind: 'no-organization' };
  if (ctx.kind !== 'active') return { kind: 'select-organization' };
  if (requirement.permission && !permissionsForRoles(ctx.membership.roles).has(requirement.permission)) {
    return { kind: 'forbidden', permission: requirement.permission };
  }
  return { kind: 'allow' };
}

// ── Safe return destinations (open-redirect prevention) ──────────────────
const RETURN_PREFIXES = ['/app', '/org', '/onboarding', '/account', '/select-organization', '/opportunities', '/companies', '/social', '/city-directory', '/city', '/dashboard', '/games'];
/** Query keys that must never travel through a return link (tokens, credentials). */
const SENSITIVE_PARAMS = ['token', 'password', 'code', 'session', 'next'];
const BASE = 'https://return.grooveli.invalid';

/**
 * Accepts only same-site relative paths inside our own route tree; anything
 * else (absolute URLs, protocol-relative `//`, backslashes, control
 * characters, auth pages, unknown areas) returns null. Sensitive query
 * parameters are stripped.
 */
export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 512) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (u.origin !== BASE) return null;
  const path = u.pathname.replace(/\/{2,}/g, '/');
  if (!RETURN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  for (const k of SENSITIVE_PARAMS) u.searchParams.delete(k);
  const q = u.searchParams.toString();
  return `${path}${q ? `?${q}` : ''}`;
}

/** Return path if it suits the user's access; otherwise their home. */
export function postLoginPath(session: SessionState, requested: string | null | undefined): string {
  const next = safeReturnPath(requested);
  const home = homePathFor(session);
  if (!next) return home;
  if (next.startsWith('/org')) {
    const d = decideRoute({ auth: 'organization' }, session);
    if (d.kind === 'select-organization') return `/select-organization?next=${encodeURIComponent(next)}`;
    if (d.kind !== 'allow') return home;
  }
  return next;
}
