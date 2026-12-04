'use client';

import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { ApiQueryView } from '@/components/integration/states';
import { InfoNotice } from '@/components/ui/primitives';
import type { HrList } from '@/lib/hr-source';

/**
 * API mode: shows loading / error / permission states until the given HR
 * lists load (an error is never shown as an empty list or a zero), and warns
 * when a list was read only partly. Mock lists have no query and pass through.
 */
export function HrReady({ lists, children }: { lists: (Pick<HrList<unknown>, 'complete' | 'query'> | { query?: UseQueryResult<unknown>; complete?: boolean })[]; children: ReactNode }) {
  const blocking = lists.map((l) => l.query).find((q) => q && q.status !== 'success');
  if (blocking) {
    return (
      <ApiQueryView query={blocking} loadingLabel="Loading HR data">
        {() => null}
      </ApiQueryView>
    );
  }
  const partial = lists.some((l) => l.complete === false);
  return (
    <>
      {partial ? (
        <div style={{ marginBottom: 12 }}>
          <InfoNotice>Some lists are very long and were read only partly, so totals here may be lower than the real figures.</InfoNotice>
        </div>
      ) : null}
      {children}
    </>
  );
}
