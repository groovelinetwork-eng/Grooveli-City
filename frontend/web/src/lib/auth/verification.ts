/**
 * Email verification state as the UI may present it. The backend session is
 * authoritative; a missing value is "unknown", never "unverified".
 */
import { isApiError, type AuthenticatedSession } from '@grooveli/frontend-domain/api';

export type EmailVerificationState = 'verified' | 'unverified' | 'unknown';

export function emailVerificationState(session: AuthenticatedSession | null | undefined): EmailVerificationState {
  const value = session?.user.emailVerified;
  if (value === true) return 'verified';
  if (value === false) return 'unverified';
  return 'unknown';
}

/**
 * The backend rejected the emailed link itself: 400 VALIDATION_FAILED with a
 * `token` field. Invalid, expired and already-used links are deliberately not
 * told apart (the field text is not a contract). Other validation errors, such
 * as a rejected new password, are not link problems.
 */
export function isUnusableLinkError(error: unknown): boolean {
  return isApiError(error) && error.category === 'validation' && !!error.fields?.token;
}

/** Verification link lifetime, as stated in the backend's email (auth.service TOKEN_TTL). */
export const VERIFICATION_LINK_LIFETIME = '24 hours';

/**
 * Pause after an accepted (or rate-limited, without Retry-After) resend before the
 * button is offered again. A UX safeguard against repeated clicks only: the
 * backend's rate limit is the actual enforcement.
 */
export const RESEND_COOLDOWN_MS = 60_000;
