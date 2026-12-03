'use client';

import { useState } from 'react';
import { formatDate, type Policy } from '@grooveli/frontend-domain';
import { useOrgSource } from '@/lib/org-source';
import { useHrCan, useHrEmployees, useHrOps, useHrPolicies } from '@/lib/hr-source';
import { config } from '@/lib/config';
import { HrReady } from '@/components/hr/hr-state';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar } from '@/components/ui/primitives';
import { SelectField, TextArea, TextField } from '@/components/ui/form';
import { Dialog } from '@/components/ui/widgets';

type Draft = { id?: string; title: string; category: Policy['category']; body: string };

const API = config.dataMode === 'api';

function Policies() {
  const list = useHrPolicies();
  return (
    <HrReady lists={[list]}>
      <PolicyCards list={list} />
    </HrReady>
  );
}

function PolicyCards({ list }: { list: ReturnType<typeof useHrPolicies> }) {
  const { organization } = useOrgSource();
  const people = useHrEmployees();
  const headcount = people.complete ? people.items.length : 0;
  const canManage = useHrCan('hr.policies.manage');
  const ops = useHrOps();
  const archive = useAction((id: string) => ops.archivePolicy!(id), { success: 'Policy archived' });
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useAction((d: Draft) => ops.savePolicy(organization!.id, d), { success: 'Policy saved' });
  const ack = useAction((id: string) => ops.acknowledgePolicy(id), { success: 'Acknowledged' });
  const policies = list.items;
  return (
    <>
      <PageHeader
        title="HR policies"
        description="Publish policies and track acknowledgement."
        actions={canManage ? <Button variant="primary" onClick={() => setDraft({ title: '', category: 'other', body: '' })}>New policy</Button> : null}
      />
      {policies.length === 0 ? (
        <EmptyState title="No policies yet" />
      ) : (
        <div className="grid" style={{ ['--min' as string]: '320px' }}>
          {policies.map((p) => (
            <Card key={p.id} as="article" title={<h2 style={{ fontSize: '1.05rem' }}>{p.title}</h2>} actions={<Badge>{p.category}</Badge>}>
              <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{p.body}</p>
              <p className="small muted" style={{ marginTop: 8 }}>
                Updated {formatDate(p.updatedAt)} · {p.acknowledgements}{headcount ? `/${headcount}` : ''} acknowledged
              </p>
              {headcount ? <ProgressBar value={p.acknowledgements} max={headcount} label={`${p.title} acknowledgement rate`} /> : null}
              <div className="row" style={{ marginTop: 10 }}>
                {list.acknowledged(p.id) === true ? (
                  <Badge tone="success">You acknowledged</Badge>
                ) : list.acknowledged(p.id) === false ? (
                  <Button size="sm" disabled={ack.pending} onClick={() => ack.run(p.id)}>
                    I have read this
                  </Button>
                ) : null}
                {canManage ? (
                  <Button size="sm" variant="ghost" onClick={() => setDraft({ id: p.id, title: p.title, category: p.category, body: p.body })}>
                    Edit
                  </Button>
                ) : null}
                {canManage && API ? (
                  <Button size="sm" variant="ghost" disabled={archive.pending} onClick={() => window.confirm(`Archive "${p.title}"? Employees will no longer see it.`) && archive.run(p.id)}>
                    Archive
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}
      <Dialog
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? 'Edit policy' : 'New policy'}
        actions={
          <>
            <Button onClick={() => setDraft(null)}>Cancel</Button>
            <Button
              variant="primary"
              pending={save.pending}
              onClick={async () => {
                if (draft && (await save.run(draft)) !== undefined) setDraft(null);
              }}
            >
              Publish
            </Button>
          </>
        }
      >
        {draft ? (
          <>
            <TextField label="Title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            <SelectField
              label="Category"
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value as Policy['category'] })}
              options={['leave', 'conduct', 'remote-work', 'benefits', 'security', 'other'].map((c) => ({ value: c, label: c }))}
            />
            <TextArea label="Policy text" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} rows={8} />
          </>
        ) : null}
      </Dialog>
    </>
  );
}

export default function PoliciesPage() {
  return (
    <OrgGate permission="hr.directory.view" module="hr">
      <Policies />
    </OrgGate>
  );
}
