'use client';

import { useState, type ReactNode } from 'react';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createQueryClientConfig } from '@grooveli/frontend-domain/api';
import { apiErrorBus } from '@/lib/auth/auth-events';

/**
 * One QueryClient per mounted app (useState), never a module-level singleton,
 * so a server render can never share cached data between requests or users.
 * Cache errors are forwarded to the auth layer (401 → session re-check).
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        ...createQueryClientConfig(),
        queryCache: new QueryCache({ onError: (error, query) => apiErrorBus.emit(error, query.queryKey) }),
        mutationCache: new MutationCache({ onError: (error) => apiErrorBus.emit(error, null) }),
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
