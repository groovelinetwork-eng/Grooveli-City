'use client';

import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { ApiQueryView } from '@/components/integration/states';
import { InfoNotice } from '@/components/ui/primitives';
import type { RecruitmentSource } from '@/lib/recruitment-source';

/**
 * API mode: shows loading / error / permission states until the recruitment
 * lists have loaded (an error is never shown as an empty list), and warns
 * when a list could only be read partially. Mock mode renders directly.
 */
export function RecruitmentReady({ rec, children }: { rec: RecruitmentSource; children: ReactNode }) {
  if (rec.mode !== 'api') return <>{children}</>;
  const blocking = rec.queries.find((q) => q.status !== 'success');
  if (blocking) {
    return (
      <ApiQueryView query={blocking as UseQueryResult<unknown>} loadingLabel="Loading recruitment data">
        {() => null}
      </ApiQueryView>
    );
  }
  return (
    <>
      {!rec.complete ? (
        <div style={{ marginBottom: 12 }}>
          <InfoNotice>Some lists are very long and were read only partly, so counts here may be lower than the real totals.</InfoNotice>
        </div>
      ) : null}
      {children}
    </>
  );
}
