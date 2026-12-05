/**
 * Same-origin, cross-tab authentication signal (web ↔ web, web ↔ city when the
 * city is served under the web origin). Carries only an event type — never
 * identity, tokens or cookies. Receivers re-validate with the backend.
 * BroadcastChannel is per-origin: a standalone city dev server on another
 * port does not receive these events.
 */
export type AuthEventType =
  | 'signed-in'
  | 'signed-out'
  | 'organization-changed'
  | 'session-expired'
  | 'logout-begin'
  | 'logout-complete'
  | 'logout-failed'
  /** Advisory: an email address was verified in another tab; delivered only to listeners that opt in. */
  | 'email-verified';

export interface AuthSubscribeOptions {
  /**
   * Also receive advisory events (`email-verified`). They never change identity on
   * their own: a receiver re-reads the session from the backend. Listeners that do
   * not show verification state (the city) leave this off and are not disturbed.
   */
  advisory?: boolean;
}

export interface AuthChannel {
  post(type: AuthEventType, transitionId?: string): void;
  subscribe(listener: (type: AuthEventType, transitionId?: string) => void, options?: AuthSubscribeOptions): () => void;
  close(): void;
}

/**
 * Two-phase logout timing. A tab that saw `logout-begin` but never receives the
 * matching completion (the initiating tab crashed or lost its connection) stops
 * waiting after `recoveryMs` and treats the logout as unconfirmed: it stays
 * signed out locally and never restores the previous identity on its own.
 * Long enough to cover a cold-start logout plus its session confirmation.
 * Mutable only so tests can shorten it.
 */
export const logoutTiming = { recoveryMs: 150_000 };

/** Correlates the phases of one logout across tabs (carries no identity). */
export function newLogoutTransitionId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `logout-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const NAME = 'grooveli-auth';
const TYPES: ReadonlySet<string> = new Set<AuthEventType>(['signed-in', 'signed-out', 'organization-changed', 'session-expired', 'logout-begin', 'logout-complete', 'logout-failed', 'email-verified']);
const ADVISORY: ReadonlySet<string> = new Set<AuthEventType>(['email-verified']);

export function createAuthChannel(): AuthChannel {
  if (typeof BroadcastChannel === 'undefined') {
    return { post: () => undefined, subscribe: () => () => undefined, close: () => undefined };
  }
  const ch = new BroadcastChannel(NAME);
  return {
    post: (type, transitionId) => ch.postMessage({ type, ...(transitionId ? { transitionId } : {}) }),
    subscribe(listener, options = {}) {
      const onMessage = (e: MessageEvent) => {
        const data = e.data as { type?: unknown; transitionId?: unknown } | null;
        const t = data?.type;
        if (typeof t === 'string' && TYPES.has(t) && (options.advisory || !ADVISORY.has(t))) {
          listener(t as AuthEventType, typeof data?.transitionId === 'string' ? data.transitionId : undefined);
        }
      };
      ch.addEventListener('message', onMessage);
      return () => ch.removeEventListener('message', onMessage);
    },
    close: () => ch.close(),
  };
}
