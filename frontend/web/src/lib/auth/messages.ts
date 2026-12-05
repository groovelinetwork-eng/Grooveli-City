import { isApiError } from '@grooveli/frontend-domain/api';

export interface AuthFormError {
  /** Message for the form as a whole (role="alert"). */
  message: string;
  /** Per-field messages from backend validation (field name → message). */
  fields: Record<string, string>;
}

/** A Retry-After duration as text ("about 2 minutes"); null when the backend gave none. */
export function waitText(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms <= 60_000) return 'about a minute';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `about ${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? 'about an hour' : `about ${hours} hours`;
}

/**
 * Maps an auth failure to user-facing text. Backend messages for 4xx are
 * written for users and deliberately neutral (no account enumeration); we
 * never add account details to them.
 */
export function authErrorMessage(e: unknown, context: 'login' | 'signup' | 'recovery' | 'reset' | 'change' | 'verify' | 'resend' | 'switch'): AuthFormError {
  if (!isApiError(e)) return { message: 'Something went wrong. Please try again.', fields: {} };
  const fields = e.fields ?? {};
  switch (e.category) {
    case 'unauthenticated':
      return { message: context === 'login' ? 'Incorrect email or password.' : 'Please sign in to continue.', fields };
    case 'rate-limited': {
      if (context === 'login') return { message: 'Too many sign-in attempts. Wait a few minutes before trying again, or reset your password.', fields };
      const lead =
        context === 'resend'
          ? 'Too many verification emails have been requested.'
          : context === 'verify'
            ? 'Too many confirmation attempts.'
            : 'Too many requests.';
      // An exact wait is shown only when the backend sent Retry-After.
      const wait = waitText(e.retryAfterMs);
      return { message: `${lead} ${wait ? `Please try again in ${wait}.` : 'Please wait a while before trying again.'}`, fields };
    }
    case 'validation':
      return { message: e.message || 'Some details need attention.', fields };
    case 'conflict':
    case 'forbidden':
    case 'invalid-state':
      return { message: e.message, fields };
    case 'network':
    case 'unavailable':
      return { message: e.outcomeUnknown ? e.message : 'Grooveli could not be reached, so nothing was sent. Please try again in a moment.', fields };
    case 'timeout':
      return { message: e.message, fields };
    case 'aborted':
      return { message: 'The request was cancelled.', fields };
    default:
      return { message: `${e.message}${e.requestId ? ` (reference ${e.requestId})` : ''}`, fields };
  }
}
