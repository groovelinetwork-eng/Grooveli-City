'use client';

import { useMemo, useState } from 'react';
import type { PerformanceReview } from '@grooveli/frontend-domain';
import { nameOf, useHrEmployees, useHrOps, useHrRefs, useHrReviews } from '@/lib/hr-source';
import { TextField } from '@/components/ui/form';
import { config } from '@/lib/config';
import { HrReady } from '@/components/hr/hr-state';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { SelectField, TextArea } from '@/components/ui/form';
import { BarChart, DataTable, Dialog } from '@/components/ui/widgets';

const STAGES: PerformanceReview['status'][] = ['not-started', 'self-review', 'manager-review', 'calibrated', 'shared'];

const API = config.dataMode === 'api';

function Performance() {
  const people = useHrEmployees();
  const reviewsList = useHrReviews();
  return (
    <HrReady lists={[people, reviewsList]}>
      <PerformanceBody employees={people.items} all={reviewsList.items} />
    </HrReady>
  );
}

function PerformanceBody({ employees, all }: { employees: ReturnType<typeof useHrEmployees>['items']; all: PerformanceReview[] }) {
  const deptName = nameOf(useHrRefs().departments);
  const ops = useHrOps();
  const [cycle, setCycle] = useState('');
  const assign = useAction((c: string, ids: string[]) => ops.createReviews!(c, ids), { success: 'Reviews created' });
  const emp = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const reviews = all.filter((r) => emp.has(r.employeeId));
  const [edit, setEdit] = useState<PerformanceReview | null>(null);
  const save = useAction((r: PerformanceReview) => ops.updateReview(r.id, r, all.find((x) => x.id === r.id) ?? r), { success: 'Review saved' });
  const unassigned = employees.filter((e) => !all.some((r) => r.employeeId === e.id && r.cycle === cycle.trim()));
  const rated = reviews.filter((r) => r.rating !== null);
  const avg = rated.length ? (rated.reduce((a, r) => a + r.rating!, 0) / rated.length).toFixed(1) : '—';
  return (
    <>
      <PageHeader title="Performance & appraisals" description="2026 H2 review cycle progress, ratings and goals." />
      <div className="stack">
        <div className="grid" style={{ ['--min' as string]: '150px' }}>
          <Stat label="Reviews in cycle" value={reviews.length} />
          <Stat label="Completed (shared)" value={reviews.filter((r) => r.status === 'shared').length} />
          <Stat label="Average rating" value={avg} />
        </div>
        <div className="grid-2">
          <Card title="Cycle progress">
            <BarChart title="Reviews by stage" data={STAGES.map((s) => ({ label: s, value: reviews.filter((r) => r.status === s).length }))} />
          </Card>
          <Card title="Rating distribution">
            <BarChart title="Ratings" data={[1, 2, 3, 4, 5].map((n) => ({ label: `${n}★`, value: rated.filter((r) => r.rating === n).length }))} />
          </Card>
        </div>
        {API ? (
          <Card title="Start a review cycle">
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <TextField label="Cycle name" value={cycle} onChange={(e) => setCycle(e.target.value)} placeholder="e.g. 2026 H2" maxLength={40} />
              <Button
                variant="primary"
                disabled={!cycle.trim() || unassigned.length === 0 || assign.pending}
                onClick={() => window.confirm(`Create "${cycle.trim()}" reviews for ${unassigned.length} people? Each is reviewed by their manager.`) && assign.run(cycle.trim(), unassigned.map((e) => e.id))}
              >
                Create {cycle.trim() ? unassigned.length : ''} reviews
              </Button>
            </div>
            {assign.error ? <p className="error small" role="alert">{assign.error}</p> : null}
          </Card>
        ) : null}
        {save.error ? <p className="error small" role="alert">{save.error}</p> : null}
        <DataTable
          caption="Performance reviews"
          rows={reviews}
          rowKey={(r) => r.id}
          columns={[
            { key: 'e', header: 'Employee', render: (r) => emp.get(r.employeeId)?.name, sortValue: (r) => emp.get(r.employeeId)?.name ?? '' },
            { key: 'd', header: 'Department', render: (r) => deptName(emp.get(r.employeeId)?.departmentId) },
            { key: 'rv', header: 'Reviewer', render: (r) => r.reviewer },
            { key: 's', header: 'Stage', render: (r) => <Badge tone={r.status === 'shared' ? 'success' : 'default'}>{r.status}</Badge>, sortValue: (r) => STAGES.indexOf(r.status) },
            { key: 'r', header: 'Rating', numeric: true, render: (r) => r.rating ?? '—', sortValue: (r) => r.rating ?? 0 },
            { key: 'g', header: 'Goals', render: (r) => `${Math.round(r.goals.reduce((a, g) => a + g.progress, 0) / Math.max(1, r.goals.length))}% avg` },
            { key: 'x', header: '', render: (r) => <Button size="sm" onClick={() => setEdit(r)}>Edit</Button> },
          ]}
        />
      </div>
      <Dialog
        open={!!edit}
        onClose={() => setEdit(null)}
        title={`Review: ${edit ? emp.get(edit.employeeId)?.name : ''}`}
        actions={
          <>
            <Button onClick={() => setEdit(null)}>Cancel</Button>
            <Button
              variant="primary"
              pending={save.pending}
              onClick={async () => {
                if (edit && (await save.run(edit))) setEdit(null); // stays open on failure
              }}
            >
              Save review
            </Button>
          </>
        }
      >
        {edit ? (
          <>
            {API ? <p className="small muted">Ratings and comments are visible to HR and the reviewer. The employee sees them only once the review is shared.</p> : null}
            <div className="grid-2">
              <SelectField label="Stage" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value as PerformanceReview['status'] })} options={STAGES.map((s) => ({ value: s, label: s }))} />
              <SelectField
                label="Rating"
                value={edit.rating === null ? '' : String(edit.rating)}
                onChange={(e) => setEdit({ ...edit, rating: e.target.value ? Number(e.target.value) : null })}
                options={[{ value: '', label: 'Not rated' }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n}` }))]}
              />
            </div>
            {edit.goals.map((g, i) => (
              <label key={g.title} className="field">
                <span style={{ fontWeight: 600, fontSize: '0.875rem' }}>
                  {g.title}: {g.progress}%
                </span>
                <input type="range" min={0} max={100} value={g.progress} onChange={(e) => setEdit({ ...edit, goals: edit.goals.map((x, j) => (j === i ? { ...x, progress: Number(e.target.value) } : x)) })} />
              </label>
            ))}
            <TextArea label="Strengths" value={edit.strengths} onChange={(e) => setEdit({ ...edit, strengths: e.target.value })} />
            <TextArea label="Areas to develop" value={edit.improvements} onChange={(e) => setEdit({ ...edit, improvements: e.target.value })} />
          </>
        ) : null}
      </Dialog>
    </>
  );
}

export default function PerformancePage() {
  return (
    <OrgGate permission="hr.performance.manage" module="hr">
      <Performance />
    </OrgGate>
  );
}
