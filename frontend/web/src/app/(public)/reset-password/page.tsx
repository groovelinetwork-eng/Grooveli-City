'use client';

import { PageHeader } from '@/components/ui/primitives';
import { ResetPasswordForm } from '@/components/auth/auth-forms';
import { DemoOnlyNotice } from '@/components/auth/demo-only-notice';
import { config } from '@/lib/config';

/** Opened from the reset email. The token is read once and removed from the address bar. */
export default function ResetPasswordPage() {
  return (
    <div className="container section stack" style={{ maxWidth: 560, ['--gap' as string]: '20px' }}>
      <PageHeader title="Choose a new password" />
      {config.dataMode === 'api' ? <ResetPasswordForm /> : <DemoOnlyNotice />}
    </div>
  );
}
