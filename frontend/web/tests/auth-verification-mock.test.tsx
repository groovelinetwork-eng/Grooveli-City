/**
 * Assignment 08D, mock-mode isolation: demo mode never presents email
 * verification, resend or token links as real, and never calls the auth API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'mock' } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const VerifyEmailPage = (await import('@/app/(public)/verify-email/page')).default;
const ResetPasswordPage = (await import('@/app/(public)/reset-password/page')).default;
const { EmailVerificationNotice, EmailVerificationStatus } = await import('@/components/auth/email-verification');

const fetchSpy = vi.fn(async () => new Response('{}', { status: 404 }));
beforeEach(() => {
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

describe('mock mode keeps verification out of the demo', () => {
  it('the verification and reset pages show the demo notice and never read or send a token', async () => {
    window.history.replaceState(null, '', `/verify-email?token=${'v'.repeat(43)}`);
    const verify = render(<VerifyEmailPage />);
    expect(await screen.findByText(/only works with the live Grooveli API/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirm my email/ })).toBeNull();
    verify.unmount();
    window.history.replaceState(null, '', `/reset-password?token=${'r'.repeat(43)}`);
    render(<ResetPasswordPage />);
    expect(await screen.findByText(/only works with the live Grooveli API/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^New password/)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the verification notice and status render nothing without the API session', () => {
    const { container } = render(
      <>
        <EmailVerificationNotice context="onboarding" />
        <EmailVerificationNotice context="dashboard" />
        <EmailVerificationStatus />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
