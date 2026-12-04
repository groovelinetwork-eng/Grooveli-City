'use client';

import { AccountSecurity } from '@/components/auth/account-views';
import { DemoOnlyNotice } from '@/components/auth/demo-only-notice';
import { config } from '@/lib/config';

export default function AccountPage() {
  return config.dataMode === 'api' ? <AccountSecurity /> : <DemoOnlyNotice />;
}
