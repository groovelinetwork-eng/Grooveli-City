import { config } from '@/lib/config';
import { Suspense } from 'react';
import { ApiMessagesPage } from '@/components/social/api-social-views';
import { IntegrationPending } from '@/components/integration/states';
import { FEATURES } from '@/lib/integration/registry';

export default function MessagesPage() {
  return (
    <Suspense fallback={null}>
      {config.dataMode === 'api' ? <ApiMessagesPage /> : <IntegrationPending feature={FEATURES.social} />}
    </Suspense>
  );
}
