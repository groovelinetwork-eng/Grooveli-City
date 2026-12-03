'use client';

import { PageHeader } from '@/components/ui/primitives';
import { VerifyEmailPanel } from '@/components/auth/auth-forms';
import { DemoOnlyNotice } from '@/components/auth/demo-only-notice';
import { config } from '@/lib/config';

/** Opened from the verification email. The token is read once and removed from the address bar. */
export default function VerifyEmailPage() {
  return (
    <div className="container section stack" style={{ maxWidth: 560, ['--gap' as string]: '20px' }}>
      <PageHeader title="Confirm your email" />
      {config.dataMode === 'api' ? <VerifyEmailPanel /> : <DemoOnlyNotice />}
    </div>
  );
}
