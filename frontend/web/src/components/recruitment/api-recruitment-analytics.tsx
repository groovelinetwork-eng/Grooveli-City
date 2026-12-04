'use client';

/**
 * Recruitment analytics in API mode: the backend's metric series for the
 * chosen date range, plus counts from complete backend collections. Nothing
 * is estimated; an unavailable number shows "—", never 0.
 */
import { useState } from 'react';
import { Card, PageHeader, Stat } from '@/components/ui/primitives';
import { TextField } from '@/components/ui/form';
import { BarChart } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { RecruitmentReady } from './recruitment-state';
import { useApiRecruitmentAnalytics, useRecruitmentSource } from '@/lib/recruitment-source';

export function ApiRecruitmentAnalytics() {
  const rec = useRecruitmentSource();
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const metrics = useApiRecruitmentAnalytics(range);
  const n = (v: number) => (rec.complete ? v : '—');
  return (
    <>
      <PageHeader title="Recruitment analytics" description="Hiring volume and outcomes from your organisation's recruitment data." />
      <div className="stack">
        <RecruitmentReady rec={rec}>
          <div className="grid" style={{ ['--min' as string]: '150px' }}>
            <Stat label="Vacancies" value={n(rec.jobs.length)} />
            <Stat label="Applications" value={n(rec.applications.length)} />
            <Stat label="Interviews" value={rec.interviews.length} />
            <Stat label="Hires" value={n(rec.applications.filter((a) => a.status === 'hired').length)} />
          </div>
        </RecruitmentReady>
        <div className="row">
          <TextField label="From" type="date" value={range.from ?? ''} onChange={(e) => setRange({ ...range, from: e.target.value || undefined })} />
          <TextField label="To" type="date" value={range.to ?? ''} onChange={(e) => setRange({ ...range, to: e.target.value || undefined })} />
        </div>
        <ApiQueryView query={metrics} loadingLabel="Loading analytics" isEmpty={(m) => m.length === 0} empty={{ title: 'No recruitment metrics for this period' }}>
          {(list) => (
            <div className="grid-2">
              {list.map((m) => (
                <Card key={m.key} title={m.label}>
                  {m.series.length ? <BarChart title={m.label} data={m.series.map((s) => ({ label: s.label, value: s.value }))} /> : <p className="small muted">No data for this period.</p>}
                </Card>
              ))}
            </div>
          )}
        </ApiQueryView>
      </div>
    </>
  );
}
