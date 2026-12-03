'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatDate, type Job } from '@grooveli/frontend-domain';
import { useRecruitmentSource } from '@/lib/recruitment-source';
import { RecruitmentReady } from '@/components/recruitment/recruitment-state';
import { vacancyTransitions } from '@grooveli/frontend-domain/api';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, LinkButton, PageHeader, Stat } from '@/components/ui/primitives';
import { ChoiceChips, TextField } from '@/components/ui/form';
import { DataTable } from '@/components/ui/widgets';
import { salaryRange } from '@/components/jobs/job-components';

function Vacancies() {
  const rec = useRecruitmentSource();
  return (
    <RecruitmentReady rec={rec}>
      <VacancyList rec={rec} />
    </RecruitmentReady>
  );
}

const ACTION_LABEL: Record<Job['status'], string> = { published: 'Publish', closed: 'Close', draft: 'Move to draft' };

function VacancyList({ rec }: { rec: ReturnType<typeof useRecruitmentSource> }) {
  const api = rec.mode === 'api';
  const jobs = rec.jobs;
  const apps = rec.applications;
  const canManage = rec.can('recruitment.manage');
  const [status, setStatus] = useState<'all' | Job['status']>('all');
  const [q, setQ] = useState('');
  const setVacancy = useAction((id: string, s: Job['status']) => rec.ops.setVacancyStatus(id, s), { success: 'Vacancy updated' });
  const remove = useAction((id: string) => rec.ops.deleteVacancy!(id), { success: 'Draft deleted' });
  const rows = jobs.filter((j) => (status === 'all' || j.status === status) && (!q.trim() || `${j.title} ${j.department}`.toLowerCase().includes(q.trim().toLowerCase())));
  const count = (s: Job['status']) => jobs.filter((j) => j.status === s).length;
  const upcoming = rec.interviews.filter((i) => i.status === 'scheduled' && i.scheduledAt >= new Date().toISOString()).length;
  const toReview = apps.filter((a) => a.status === 'submitted').length;
  const total = (n: number) => (rec.complete ? n : '—');
  const change = (j: Job, to: Job['status']) => {
    if ((to === 'closed' || to === 'draft') && !window.confirm(to === 'closed' ? `Close "${j.title}"? It stops accepting applications.` : `Move "${j.title}" back to draft?`)) return;
    if (to === 'published' && j.status === 'closed' && !window.confirm(`Reopen "${j.title}" for applications?`)) return;
    void setVacancy.run(j.id, to);
  };
  return (
    <>
      <PageHeader
        title="Vacancies"
        description="Create, publish and manage job openings."
        actions={canManage ? <LinkButton href="/org/recruitment/vacancies/new" variant="primary">New vacancy</LinkButton> : null}
      />
      <div className="stack">
        {api ? (
          <div className="grid" style={{ ['--min' as string]: '140px' }}>
            <Stat label="Open vacancies" value={total(count('published'))} />
            <Stat label="Drafts" value={total(count('draft'))} />
            <Stat label="Closed" value={total(count('closed'))} />
            <Stat label="Applications" value={total(apps.length)} />
            <Stat label="New to review" value={total(toReview)} />
            <Stat label="Upcoming interviews" value={upcoming} />
          </div>
        ) : null}
        <TextField label="Search vacancies" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title or department" />
        <ChoiceChips<'all' | Job['status']>
          legend="Status"
          value={status}
          onChange={(v) => setStatus(v as typeof status)}
          options={(['all', 'published', 'draft', 'closed'] as const).map((s) => ({ value: s, label: s }))}
        />
        <DataTable
          caption="Vacancies"
          rows={rows}
          rowKey={(j) => j.id}
          empty="No vacancies"
          columns={[
            { key: 't', header: 'Title', render: (j) => (canManage ? <Link href={`/org/recruitment/vacancies/${j.id}`}>{j.title}</Link> : j.title), sortValue: (j) => j.title },
            { key: 'd', header: 'Department', render: (j) => j.department || '—' },
            { key: 'm', header: 'Type', render: (j) => `${j.workMode} · ${j.employmentType}` },
            { key: 's', header: 'Salary', render: (j) => salaryRange(j) },
            { key: 'a', header: 'Applicants', numeric: true, render: (j) => <Link href={`/org/recruitment/pipeline?job=${j.id}`}>{apps.filter((a) => a.jobId === j.id).length}</Link>, sortValue: (j) => apps.filter((a) => a.jobId === j.id).length },
            { key: 'p', header: 'Posted', render: (j) => formatDate(j.postedOn), sortValue: (j) => j.postedOn },
            { key: 'st', header: 'Status', render: (j) => <Badge tone={j.status === 'published' ? 'success' : j.status === 'draft' ? 'warning' : 'default'}>{j.status}</Badge> },
            {
              key: 'x',
              header: '',
              render: (j) =>
                !canManage ? null : api ? (
                  <span className="row">
                    {vacancyTransitions(j.status, apps.filter((a) => a.jobId === j.id).length).map((to) => (
                      <Button key={to} size="sm" variant={to === 'published' ? 'primary' : 'default'} disabled={setVacancy.pending} onClick={() => change(j, to)}>
                        {j.status === 'closed' && to === 'published' ? 'Reopen' : ACTION_LABEL[to]}
                      </Button>
                    ))}
                    {j.status === 'draft' && !apps.some((a) => a.jobId === j.id) ? (
                      <Button size="sm" variant="danger" disabled={remove.pending} onClick={() => window.confirm(`Delete the draft "${j.title}"? This cannot be undone.`) && remove.run(j.id)}>
                        Delete
                      </Button>
                    ) : null}
                  </span>
                ) : j.status === 'published' ? (
                  <Button size="sm" onClick={() => setVacancy.run(j.id, 'closed')}>
                    Close
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" onClick={() => setVacancy.run(j.id, 'published')}>
                    Publish
                  </Button>
                ),
            },
          ]}
        />
      </div>
    </>
  );
}

export default function RecruitmentPage() {
  return (
    <OrgGate permission="recruitment.view" module="recruitment">
      <Vacancies />
    </OrgGate>
  );
}
