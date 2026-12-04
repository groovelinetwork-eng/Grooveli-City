'use client';

/**
 * API-mode authentication forms. They keep the existing page layouts and the
 * Grooveli design system (Card, TextField, Button, notices); only the data
 * path is real. Passwords and tokens live in component state until submit and
 * are never logged, persisted or put in URLs.
 */
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { isPlausibleToken, postLoginPath, safeReturnPath, validateEmail, validateNewPassword, type AccountType } from '@grooveli/frontend-domain/api';
import { Button, Card, InfoNotice, LinkButton } from '@/components/ui/primitives';
import { Checkbox, ChoiceChips, PasswordField, TextField } from '@/components/ui/form';
import { useConnectivity } from '@/lib/api/hooks';
import {
  useAuth,
  useChangePassword,
  useForgotPassword,
  useLogin,
  useResendVerification,
  useResetPassword,
  useSignup,
  useVerifyEmail,
} from '@/lib/auth/api-auth';
import { authErrorMessage, type AuthFormError } from '@/lib/auth/messages';

function FormError({ error }: { error: AuthFormError | null }) {
  if (!error) return null;
  return <InfoNotice tone="error">{error.message}</InfoNotice>;
}

/** Shown while an auth request waits on a cold start. */
function WakingNotice({ pending }: { pending: boolean }) {
  const c = useConnectivity();
  if (!pending || (c.status !== 'waking' && c.status !== 'slow')) return null;
  return (
    <p className="small muted" role="status" aria-live="polite">
      {c.status === 'waking' ? 'Waking up the Grooveli server — this can take up to a minute. Please keep this page open.' : 'Still working…'}
    </p>
  );
}

/** Reads a one-time token from the URL once, then removes it from the address bar and history. */
function useOneTimeToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const url = new URL(window.location.href);
    const t = url.searchParams.get('token');
    setToken(isPlausibleToken(t) ? t : null);
    if (url.searchParams.has('token')) {
      url.searchParams.delete('token');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    }
  }, []);
  return token;
}

/** The city is not a Next.js route (static build / dev rewrite), so returning to it needs a full page load. */
function goTo(router: ReturnType<typeof useRouter>, path: string) {
  if (path === '/city' || path.startsWith('/city/') || path.startsWith('/city?')) window.location.assign(path);
  else router.replace(path);
}

// ── Sign in ──────────────────────────────────────────────────────────────
/** `onAuthenticated` keeps the user on the current page (e.g. an invitation) instead of redirecting. */
export function ApiLoginForm({ onAuthenticated }: { onAuthenticated?: () => void } = {}) {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeReturnPath(params.get('next'));
  const signedOut = params.get('signedOut');
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<AuthFormError | null>(null);
  const redirected = useRef(false);

  // Already signed in (another tab, a restored session): continue instead of showing the form.
  useEffect(() => {
    if (auth.status === 'authenticated' && auth.session && !login.isPending && !redirected.current) {
      redirected.current = true;
      if (onAuthenticated) onAuthenticated();
      else goTo(router, postLoginPath(auth.session, next));
    }
  }, [auth.status, auth.session, login.isPending, next, router, onAuthenticated]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (login.isPending) return; // duplicate submission
    const errs: Record<string, string> = {};
    const emailError = validateEmail(email);
    if (emailError) errs.email = emailError;
    if (!password) errs.password = 'Enter your password.';
    setFieldErrors(errs);
    setError(null);
    if (Object.keys(errs).length) return;
    login.mutate(
      { email, password },
      {
        onSuccess: (session) => {
          redirected.current = true;
          setPassword('');
          if (onAuthenticated) onAuthenticated();
          else goTo(router, postLoginPath(session, next));
        },
        onError: (err) => {
          const m = authErrorMessage(err, 'login');
          setError(m);
          setFieldErrors(m.fields);
          setPassword('');
        },
      },
    );
  };

  return (
    <div className="container section" style={{ maxWidth: 560 }}>
      <div className="stack" style={{ ['--gap' as string]: '20px' }}>
        <header>
          <h1>Sign in</h1>
          <p className="muted">Welcome back to Grooveli: your career, your workplace and the city.</p>
        </header>
        {signedOut === '1' ? <InfoNotice>You have been signed out.</InfoNotice> : null}
        {signedOut === 'unconfirmed' ? (
          <InfoNotice tone="error">
            You have been signed out on this device, but the server did not confirm it. If this is a shared computer, close the browser to be safe.
          </InfoNotice>
        ) : null}
        <Card>
          <form className="stack" onSubmit={submit} noValidate aria-label="Sign in">
            <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} required />
            <PasswordField label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErrors.password} required />
            <FormError error={error} />
            <WakingNotice pending={login.isPending} />
            <div className="row-between">
              <Button type="submit" variant="primary" pending={login.isPending} data-testid="login-submit">
                {login.isPending ? 'Signing in…' : 'Sign in'}
              </Button>
              <Link href="/forgot-password" className="small">
                Forgot your password?
              </Link>
            </div>
          </form>
        </Card>
        <p className="small muted">
          New to Grooveli? <Link href={next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}>Create an account</Link>
        </p>
      </div>
    </div>
  );
}

// ── Create account ───────────────────────────────────────────────────────
type UiAccountType = 'individual' | 'organization';

export function ApiSignupForm({ onAuthenticated }: { onAuthenticated?: () => void } = {}) {
  const router = useRouter();
  const params = useSearchParams();
  const signup = useSignup();
  const [type, setType] = useState<UiAccountType>(params.get('type') === 'organization' ? 'organization' : 'individual');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<AuthFormError | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (signup.isPending) return;
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Enter your name.';
    else if (name.trim().length > 80) errs.name = 'Use at most 80 characters.';
    const emailError = validateEmail(email);
    if (emailError) errs.email = emailError;
    const pw = validateNewPassword(password);
    if (pw) errs.password = pw;
    if (!pw && confirm !== password) errs.confirm = 'The passwords do not match.';
    if (!terms) errs.terms = 'Please accept the terms to continue.';
    setErrors(errs);
    setError(null);
    if (Object.keys(errs).length) return;
    // Only the documented self-service account types; roles are never chosen here.
    const accountType: AccountType = type === 'individual' ? 'candidate' : 'organization';
    signup.mutate(
      { name, email, password, accountType },
      {
        onSuccess: () => (onAuthenticated ? onAuthenticated() : router.replace(accountType === 'candidate' ? '/onboarding/candidate' : '/onboarding/organization')),
        onError: (err) => {
          const m = authErrorMessage(err, 'signup');
          setError(m);
          setErrors(m.fields);
        },
      },
    );
  };

  return (
    <div className="container section" style={{ maxWidth: 640 }}>
      <form className="card stack" style={{ ['--gap' as string]: '16px' }} onSubmit={submit} noValidate aria-labelledby="signup-title">
        <h1 id="signup-title">Create your Grooveli account</h1>
        <p className="muted small">We&apos;ll email you a link to confirm your address. You can start setting up straight away.</p>
        <ChoiceChips<UiAccountType>
          legend="I'm joining as"
          value={type}
          onChange={(v) => setType(v as UiAccountType)}
          options={[
            { value: 'individual', label: '👤 An individual (career, jobs, community)' },
            { value: 'organization', label: '🏢 An organisation (recruit & manage teams)' },
          ]}
        />
        <TextField label={type === 'individual' ? 'Your name' : 'Your name (founding administrator)'} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} required autoComplete="name" maxLength={80} />
        <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} required autoComplete="email" />
        <PasswordField label="Password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} required autoComplete="new-password" hint="At least 10 characters. Common or previously leaked passwords are rejected." />
        <PasswordField label="Confirm password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} required autoComplete="new-password" />
        <div>
          <Checkbox
            label={
              <>
                I agree to the <Link href="/legal/terms">Terms</Link> and <Link href="/legal/privacy">Privacy policy</Link>
              </>
            }
            checked={terms}
            onChange={(e) => setTerms(e.target.checked)}
            aria-invalid={errors.terms ? true : undefined}
          />
          {errors.terms ? (
            <p className="small" role="alert" style={{ color: 'var(--g-danger)' }}>
              {errors.terms}
            </p>
          ) : null}
        </div>
        <FormError error={error} />
        <WakingNotice pending={signup.isPending} />
        <div className="row-between">
          <Button type="submit" variant="primary" pending={signup.isPending}>
            {signup.isPending ? 'Creating your account…' : `Continue to ${type === 'individual' ? 'profile setup' : 'organisation setup'}`}
          </Button>
          <span className="small muted">
            Already have an account? <Link href="/login">Sign in</Link>
          </span>
        </div>
      </form>
    </div>
  );
}

// ── Forgot password ──────────────────────────────────────────────────────
export function ForgotPasswordForm() {
  const forgot = useForgotPassword();
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<AuthFormError | null>(null);
  const [sent, setSent] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (forgot.isPending) return;
    const v = validateEmail(email);
    setFieldError(v);
    setError(null);
    if (v) return;
    forgot.mutate(email, { onSuccess: () => setSent(true), onError: (err) => setError(authErrorMessage(err, 'recovery')) });
  };

  if (sent) {
    return (
      <Card title="Check your email">
        <div className="stack">
          <p>If an account exists for that address, Grooveli has been asked to send a password reset link. The link works once and expires after 30 minutes.</p>
          <p className="small muted">This page can&apos;t confirm that an email was delivered. If nothing arrives, check your spam folder or try again later.</p>
          <div>
            <LinkButton href="/login">Back to sign in</LinkButton>
          </div>
        </div>
      </Card>
    );
  }
  return (
    <Card>
      <form className="stack" onSubmit={submit} noValidate aria-label="Request a password reset">
        <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldError} required />
        <FormError error={error} />
        <WakingNotice pending={forgot.isPending} />
        <div className="row-between">
          <Button type="submit" variant="primary" pending={forgot.isPending}>
            Send reset link
          </Button>
          <Link href="/login" className="small">
            Back to sign in
          </Link>
        </div>
      </form>
    </Card>
  );
}

// ── Reset password (token from email) ────────────────────────────────────
export function ResetPasswordForm() {
  const token = useOneTimeToken();
  const reset = useResetPassword();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<AuthFormError | null>(null);
  const [done, setDone] = useState(false);

  if (token === undefined) return null;
  if (token === null) {
    return (
      <Card title="This reset link is incomplete">
        <div className="stack">
          <p className="muted">Open the link from the most recent reset email, or request a new one.</p>
          <div>
            <LinkButton href="/forgot-password" variant="primary">
              Request a new link
            </LinkButton>
          </div>
        </div>
      </Card>
    );
  }
  if (done) {
    return (
      <Card title="Password updated">
        <div className="stack">
          <p>Your password has been changed. For your security, every session for your account has been signed out.</p>
          <div>
            <LinkButton href="/login" variant="primary">
              Sign in with your new password
            </LinkButton>
          </div>
        </div>
      </Card>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reset.isPending) return;
    const errs: Record<string, string> = {};
    const pw = validateNewPassword(password);
    if (pw) errs.password = pw;
    else if (confirm !== password) errs.confirm = 'The passwords do not match.';
    setErrors(errs);
    setError(null);
    if (Object.keys(errs).length) return;
    reset.mutate(
      { token, password },
      {
        onSuccess: () => {
          setPassword('');
          setConfirm('');
          setDone(true);
        },
        onError: (err) => {
          const m = authErrorMessage(err, 'reset');
          setError(m.fields.token ? { message: 'This reset link is invalid, has expired or was already used. Request a new one.', fields: {} } : m);
          setErrors({ ...(m.fields.password ? { password: m.fields.password } : {}) });
        },
      },
    );
  };
  return (
    <Card>
      <form className="stack" onSubmit={submit} noValidate aria-label="Choose a new password">
        <PasswordField label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} hint="At least 10 characters." required />
        <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} required />
        <FormError error={error} />
        {error?.message.includes('Request a new one') ? (
          <div>
            <LinkButton href="/forgot-password">Request a new link</LinkButton>
          </div>
        ) : null}
        <WakingNotice pending={reset.isPending} />
        <div>
          <Button type="submit" variant="primary" pending={reset.isPending}>
            Set new password
          </Button>
        </div>
      </form>
    </Card>
  );
}

// ── Verify email (token from email) ──────────────────────────────────────
export function VerifyEmailPanel() {
  const token = useOneTimeToken();
  const verify = useVerifyEmail();
  const [error, setError] = useState<AuthFormError | null>(null);
  if (token === undefined) return null;
  if (verify.isSuccess) {
    return (
      <Card title="Email confirmed">
        <div className="stack">
          <p>Thanks, your email address is confirmed.</p>
          <div>
            <LinkButton href="/dashboard" variant="primary">
              Continue
            </LinkButton>
          </div>
        </div>
      </Card>
    );
  }
  if (token === null) {
    return (
      <Card title="This verification link is incomplete">
        <p className="muted">Open the link from your most recent verification email. Signed in? You can ask for a new email from your account page.</p>
        <div style={{ marginTop: 12 }}>
          <LinkButton href="/account">Go to my account</LinkButton>
        </div>
      </Card>
    );
  }
  return (
    <Card title="Confirm your email address">
      <div className="stack">
        <p className="muted">Select the button to confirm this email address for your Grooveli account.</p>
        <FormError error={error} />
        <WakingNotice pending={verify.isPending} />
        <div className="row">
          <Button
            variant="primary"
            pending={verify.isPending}
            onClick={() => {
              if (verify.isPending) return;
              setError(null);
              verify.mutate(token, {
                onError: (err) => {
                  const m = authErrorMessage(err, 'verify');
                  setError(m.fields.token ? { message: 'This verification link is invalid, has expired or was already used. Sign in and request a new one from your account page.', fields: {} } : m);
                },
              });
            }}
          >
            Confirm my email
          </Button>
          {error ? <LinkButton href="/account">Request a new email</LinkButton> : null}
        </div>
      </div>
    </Card>
  );
}

// ── Signed-in account security ───────────────────────────────────────────
export function ResendVerificationButton() {
  const resend = useResendVerification();
  const [error, setError] = useState<AuthFormError | null>(null);
  if (resend.isSuccess) {
    return (
      <p className="small" role="status">
        A new verification email has been requested. Delivery can&apos;t be confirmed here; check your inbox and spam folder.
      </p>
    );
  }
  return (
    <div className="stack" style={{ ['--gap' as string]: '6px' }}>
      <div>
        <Button
          size="sm"
          pending={resend.isPending}
          onClick={() => {
            if (resend.isPending) return;
            setError(null);
            resend.mutate(undefined, { onError: (err) => setError(authErrorMessage(err, 'resend')) });
          }}
        >
          Send a new verification email
        </Button>
      </div>
      <FormError error={error} />
    </div>
  );
}

export function ChangePasswordForm() {
  const change = useChangePassword();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<AuthFormError | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (change.isPending) return;
    const errs: Record<string, string> = {};
    if (!current) errs.currentPassword = 'Enter your current password.';
    const pw = validateNewPassword(next);
    if (pw) errs.newPassword = pw;
    else if (next === current) errs.newPassword = 'Choose a password different from your current one.';
    else if (confirm !== next) errs.confirm = 'The passwords do not match.';
    setErrors(errs);
    setError(null);
    if (Object.keys(errs).length) return;
    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          setCurrent('');
          setNext('');
          setConfirm('');
        },
        onError: (err) => {
          const m = authErrorMessage(err, 'change');
          setError(m);
          setErrors(m.fields);
          setCurrent('');
        },
      },
    );
  };

  return (
    <form className="stack" onSubmit={submit} noValidate aria-label="Change password">
      {change.isSuccess ? <InfoNotice>Password changed. Your other signed-in sessions have been signed out; this one stays active.</InfoNotice> : null}
      <PasswordField label="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.currentPassword} required />
      <PasswordField label="New password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} error={errors.newPassword} hint="At least 10 characters." required />
      <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} required />
      <FormError error={error} />
      <WakingNotice pending={change.isPending} />
      <div>
        <Button type="submit" variant="primary" pending={change.isPending}>
          Change password
        </Button>
      </div>
    </form>
  );
}
