'use client';

/**
 * Email verification guidance (API mode only). Built from the backend session;
 * nothing here claims that an email was delivered: the backend accepts a
 * request to send one and cannot confirm delivery.
 */
import { useEffect, useRef, useState } from 'react';
import { isApiError } from '@grooveli/frontend-domain/api';
import { Badge, Button, InfoNotice } from '@/components/ui/primitives';
import { config } from '@/lib/config';
import { useOptionalAuth, useResendVerification } from '@/lib/auth/api-auth';
import { authErrorMessage } from '@/lib/auth/messages';
import { emailVerificationState, RESEND_COOLDOWN_MS, VERIFICATION_LINK_LIFETIME } from '@/lib/auth/verification';

type Feedback = { tone: 'status' | 'error'; message: string };

/**
 * Requests a new verification email for the signed-in account.
 * - One request at a time (the button is disabled while pending; writes are never retried).
 * - After an accepted request it pauses for a minute, then can be used again.
 * - 429 waits for Retry-After when the backend sends it; otherwise the same pause.
 * - A lost connection is reported as uncertain; nothing is resent automatically.
 *
 * Callers key it by the account id, so feedback, cooldown and pending state belong
 * to one account: an account change remounts it, and a late answer for the previous
 * account has no mounted listener to update (Assignment 09, FE-901).
 */
export function ResendVerificationButton() {
  const auth = useOptionalAuth();
  const resend = useResendVerification();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  /** Set synchronously: blocks repeat clicks that arrive before the pending state renders (FE-902). */
  const inFlight = useRef(false);

  useEffect(() => {
    if (cooldownUntil === null) return;
    const timer = setTimeout(() => setCooldownUntil(null), Math.max(0, cooldownUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [cooldownUntil]);

  // An already verified account has nothing to request.
  if (emailVerificationState(auth?.session) === 'verified') return null;
  const coolingDown = cooldownUntil !== null;

  const request = () => {
    if (inFlight.current || resend.isPending || coolingDown) return;
    inFlight.current = true;
    setFeedback(null);
    resend.mutate(undefined, {
      onSettled: () => {
        inFlight.current = false;
      },
      onSuccess: () => {
        setAccepted(true);
        setFeedback({
          tone: 'status',
          message: `Request accepted. Grooveli can't confirm delivery from here, so allow a few minutes and check your spam or junk folder. Use the newest email: earlier links stop working. Links expire after ${VERIFICATION_LINK_LIFETIME}.`,
        });
        setCooldownUntil(Date.now() + RESEND_COOLDOWN_MS);
      },
      onError: (err) => {
        if (isApiError(err) && err.category === 'rate-limited') {
          setFeedback({ tone: 'error', message: authErrorMessage(err, 'resend').message });
          setCooldownUntil(Date.now() + (err.retryAfterMs ?? RESEND_COOLDOWN_MS));
        } else if (isApiError(err) && err.outcomeUnknown) {
          setFeedback({ tone: 'error', message: "We couldn't confirm whether your request reached Grooveli. Check your inbox for a new email before asking again." });
        } else {
          setFeedback({ tone: 'error', message: authErrorMessage(err, 'resend').message });
        }
      },
    });
  };

  return (
    <div className="stack" style={{ ['--gap' as string]: '6px' }}>
      <div>
        <Button size="sm" pending={resend.isPending} disabled={coolingDown} onClick={request} data-testid="resend-verification">
          {resend.isPending ? 'Requesting…' : accepted ? 'Send another verification email' : 'Send a new verification email'}
        </Button>
      </div>
      {feedback?.tone === 'status' ? (
        <p className="small" role="status" aria-live="polite">
          {feedback.message}
        </p>
      ) : null}
      {feedback?.tone === 'error' ? <InfoNotice tone="error">{feedback.message}</InfoNotice> : null}
      {coolingDown && feedback?.tone === 'status' ? <p className="small muted">You can ask for another email in about a minute.</p> : null}
    </div>
  );
}

/**
 * Prompt for a signed-in account whose session says it is unverified. Renders
 * nothing in mock mode, when verified, or when the status is unknown. It never
 * blocks the page it is on.
 */
export function EmailVerificationNotice({ context }: { context: 'onboarding' | 'dashboard' }) {
  const auth = useOptionalAuth();
  if (config.dataMode !== 'api' || !auth?.session) return null;
  if (emailVerificationState(auth.session) !== 'unverified') return null;
  return (
    <InfoNotice>
      <div className="stack" style={{ ['--gap' as string]: '8px' }} data-testid="email-verification-notice">
        <strong>Confirm your email address</strong>
        <span>
          Open the verification link Grooveli emails to <strong>{auth.session.user.email}</strong>. Links expire after {VERIFICATION_LINK_LIFETIME}.
          {context === 'onboarding' ? ' You can keep setting up while you wait.' : ''}
        </span>
        <span className="small muted">Can&apos;t find it? Check your spam or junk folder, or request a new email. Delivery can&apos;t be confirmed from here.</span>
        <ResendVerificationButton key={auth.session.user.id} />
      </div>
    </InfoNotice>
  );
}

/** Account-security status: verified, unverified (with guidance) or unknown, never guessed. */
export function EmailVerificationStatus() {
  const auth = useOptionalAuth();
  const session = auth?.session;
  if (!session) return null;
  const state = emailVerificationState(session);
  if (state === 'verified') {
    return (
      <p className="small">
        <Badge tone="success">Verified</Badge> {session.user.email}
      </p>
    );
  }
  if (state === 'unknown') {
    return (
      <p className="small" data-testid="email-verification-unknown">
        {session.user.email} <Badge>Status unavailable</Badge>{' '}
        <span className="muted">We couldn&apos;t read this address&apos;s verification status. Reload the page to check again.</span>
      </p>
    );
  }
  return (
    <div className="stack" style={{ ['--gap' as string]: '8px' }}>
      <p className="small">
        {session.user.email} <Badge tone="warning">Not verified</Badge>
      </p>
      <p className="small muted">
        Open the verification link Grooveli emails to this address. Links expire after {VERIFICATION_LINK_LIFETIME}. Can&apos;t find it? Check your spam or junk folder, or request a new email. Delivery
        can&apos;t be confirmed from here.
      </p>
      <ResendVerificationButton key={session.user.id} />
    </div>
  );
}
