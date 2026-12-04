/**
 * Session and organisation context, as the backend defines it
 * (`GET /auth/session` → Session). The backend is authoritative for identity,
 * memberships, roles and the active organisation.
 *
 * Verified behaviour (Step 0B): `activeOrganizationId` can be null after
 * login, and users can belong to several organisations. This module never
 * selects or switches an organisation; it only describes the situation so
 * the UI can ask the user (Step 2 / Step 5).
 */
import type { ApiSchemas } from './types';
import { isApiError } from './errors';

export type SessionDto = ApiSchemas['Session'];
export type MembershipDto = ApiSchemas['Membership'];
export type OrgRoleDto = ApiSchemas['OrgRole'];

export interface SessionUser {
  id: string;
  displayName: string;
  email: string;
  /** Absent when the backend did not report it. */
  emailVerified?: boolean;
}

export interface SessionMembership {
  organizationId: string;
  roles: OrgRoleDto[];
  /** Present when the membership is linked to an employee record. */
  employeeId?: string;
}

export interface AuthenticatedSession {
  status: 'authenticated';
  user: SessionUser;
  memberships: SessionMembership[];
  /** null = no organisation selected (normal after login). */
  activeOrganizationId: string | null;
  onboardingComplete: boolean;
}

export interface AnonymousSession {
  status: 'anonymous';
}

export type SessionState = AuthenticatedSession | AnonymousSession;

export function adaptSession(dto: SessionDto): AuthenticatedSession {
  return {
    status: 'authenticated',
    user: {
      id: dto.user.id,
      displayName: dto.user.displayName,
      email: dto.user.email,
      ...(dto.user.emailVerified === undefined ? {} : { emailVerified: dto.user.emailVerified }),
    },
    memberships: dto.memberships.map(adaptMembership),
    activeOrganizationId: dto.activeOrganizationId ?? null,
    onboardingComplete: dto.onboardingComplete,
  };
}

export function adaptMembership(m: MembershipDto): SessionMembership {
  return { organizationId: m.organizationId, roles: [...m.roles], ...(m.employeeId === undefined ? {} : { employeeId: m.employeeId }) };
}

/** A 401 from the session endpoint means "signed out", not an error. Other failures still throw. */
export function sessionFromError(error: unknown): AnonymousSession {
  if (isApiError(error) && error.category === 'unauthenticated') return { status: 'anonymous' };
  throw error;
}

export type OrganizationContext =
  /** Signed out. */
  | { kind: 'anonymous' }
  /** Signed in with no memberships (candidates, new users). */
  | { kind: 'no-memberships' }
  /** Memberships exist but none is active. The user must choose; never auto-selected. */
  | { kind: 'selection-required'; memberships: SessionMembership[] }
  | { kind: 'active'; membership: SessionMembership; otherMemberships: SessionMembership[] }
  /** The active id is not among the memberships (revoked or stale). Treat as selection required. */
  | { kind: 'stale'; activeOrganizationId: string; memberships: SessionMembership[] };

export function resolveOrganizationContext(session: SessionState | null | undefined): OrganizationContext {
  if (!session || session.status === 'anonymous') return { kind: 'anonymous' };
  const { memberships, activeOrganizationId } = session;
  if (activeOrganizationId) {
    const membership = memberships.find((m) => m.organizationId === activeOrganizationId);
    if (!membership) return { kind: 'stale', activeOrganizationId, memberships };
    return { kind: 'active', membership, otherMemberships: memberships.filter((m) => m !== membership) };
  }
  return memberships.length === 0 ? { kind: 'no-memberships' } : { kind: 'selection-required', memberships };
}

/** Identity used for cache scoping (see reconcileSessionCache). */
export function sessionIdentity(session: SessionState | null | undefined): { userId: string | null; activeOrganizationId: string | null } {
  if (!session || session.status === 'anonymous') return { userId: null, activeOrganizationId: null };
  return { userId: session.user.id, activeOrganizationId: session.activeOrganizationId };
}

/** Roles in the active organisation; empty when none is active. UX only: the backend enforces permissions. */
export function activeRoles(session: SessionState | null | undefined): OrgRoleDto[] {
  const ctx = resolveOrganizationContext(session);
  return ctx.kind === 'active' ? ctx.membership.roles : [];
}
