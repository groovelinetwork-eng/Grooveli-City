'use client';

import { PageHeader } from '@/components/ui/primitives';
import { ForgotPasswordForm } from '@/components/auth/auth-forms';
import { DemoOnlyNotice } from '@/components/auth/demo-only-notice';
import { config } from '@/lib/config';

export default function ForgotPasswordPage() {
  return (
    <div className="container section stack" style={{ maxWidth: 560, ['--gap' as string]: '20px' }}>
      <PageHeader title="Reset your password" description="Enter the email address you use for Grooveli and we'll send you a link to choose a new password." />
      {config.dataMode === 'api' ? <ForgotPasswordForm /> : <DemoOnlyNotice />}
    </div>
  );
}
