'use client';

import { Suspense } from 'react';
import { OrganizationPicker } from '@/components/auth/account-views';
import { LinkButton, MockNotice } from '@/components/ui/primitives';
import { config } from '@/lib/config';

/** Organisation context selection (API mode). The backend returns no active organisation after login. */
export default function SelectOrganizationPage() {
  if (config.dataMode !== 'api') {
    return (
      <div className="stack">
        <MockNotice title="Demo mode">Demo personas switch organisations from the workspace header.</MockNotice>
        <div>
          <LinkButton href="/org">Go to the organisation workspace</LinkButton>
        </div>
      </div>
    );
  }
  return (
    <Suspense fallback={null}>
      <OrganizationPicker />
    </Suspense>
  );
}
