'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import { ApiQueryView } from '@/components/integration/states';
import type { ProfileSource } from '@/lib/profile-source';

/** Loading / error / unavailable while the live profile is not ready (API mode). */
export function ProfileSourceState({ src, label = 'Loading your profile' }: { src: ProfileSource; label?: string }) {
  if (!src.query) return null;
  return (
    <ApiQueryView query={src.query as UseQueryResult<unknown>} loadingLabel={label}>
      {() => null}
    </ApiQueryView>
  );
}
