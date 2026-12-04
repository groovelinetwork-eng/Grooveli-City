'use client';

import { useState } from 'react';
import { DEMO_TODAY, addDays, formatDate, type TeamActivity } from '@grooveli/frontend-domain';
import { newEngagementId } from '@grooveli/frontend-domain/api';
import { useSelfEmployee } from '@/lib/store/org-hooks';
import { getService } from '@/lib/services';
import { config } from '@/lib/config';
import { useHrCan } from '@/lib/hr-source';
import { useActivities, useEngagementOps } from '@/lib/engagement-source';
import { HrReady } from '@/components/hr/hr-state';
import { InfoNotice } from '@/components/ui/primitives';

const API = config.dataMode === 'api';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, PageHeader } from '@/components/ui/primitives';
import { SelectField, TextField } from '@/components/ui/form';

function Activities() {
  const activities = useActivities();
  return (
    <HrReady lists={[activities]}>
      <ActivityBoard list={activities.items} />
    </HrReady>
  );
}

function ActivityBoard({ list }: { list: TeamActivity[] }) {
  const me = useSelfEmployee();
  const canManage = useHrCan('engagement.manage');
  const ops = useEngagementOps();
  const [f, setF] = useState({ title: '', date: addDays(API ? new Date().toISOString().slice(0, 10) : DEMO_TODAY, 7), location: '', kind: 'social' as TeamActivity['kind'] });
  const save = useAction(() => ops.saveActivity(API ? newEngagementId('act') : `act-${Date.now().toString(36)}`, f), { success: 'Activity created' });
  const rsvp = useAction((id: string) => getService().engagement.toggleActivityRsvp(id, me!.id));
  // API: RSVPs are membership ids the session doesn't expose, so this page remembers only what you confirmed here.
  const [mine, setMine] = useState<Record<string, boolean>>({});
  const setRsvp = useAction(async (id: string, attending: boolean) => {
    await ops.setRsvp!(id, attending);
    setMine((m) => ({ ...m, [id]: attending }));
  });
  return (
    <>
      <PageHeader title="Team activities & events" description="Social, learning, wellbeing and volunteering activities." />
      <div className="grid-2">
        <div className="stack">
          {setRsvp.error ? <InfoNotice tone="error">{setRsvp.error}</InfoNotice> : null}
          {list.length === 0 ? <p className="small muted">No activities planned.</p> : null}
          {[...list].sort((a, b) => a.date.localeCompare(b.date)).map((a) => {
            const going = !!me && a.rsvps.includes(me.id);
            return (
              <Card key={a.id} as="article" title={<h2 style={{ fontSize: '1.05rem' }}>{a.title}</h2>} actions={<Badge>{a.kind}</Badge>}>
                <p className="small muted">
                  {formatDate(a.date)} · {a.location} · {a.rsvps.length} going
                </p>
                {API ? (
                  <div className="row" style={{ marginTop: 8 }}>
                    {mine[a.id] === true ? <Badge tone="success">You&apos;re going</Badge> : null}
                    {a.date >= new Date().toISOString().slice(0, 10) ? (
                      <>
                        <Button size="sm" variant="primary" disabled={setRsvp.pending} onClick={() => setRsvp.run(a.id, true)}>
                          RSVP
                        </Button>
                        <Button size="sm" variant="ghost" disabled={setRsvp.pending} onClick={() => setRsvp.run(a.id, false)}>
                          Cancel RSVP
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : me ? (
                  <div style={{ marginTop: 8 }}>
                    <Button size="sm" variant={going ? 'default' : 'primary'} aria-pressed={going} onClick={() => rsvp.run(a.id)}>
                      {going ? '✓ Going' : 'RSVP'}
                    </Button>
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
        {canManage ? (
          <Card title="Plan an activity">
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                if (save.pending) return;
                if (await save.run()) setF({ ...f, title: '', location: '' });
              }}
            >
              <TextField label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
              <TextField label="Date" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
              <TextField label="Location" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} hint="Can be a city venue, e.g. Grooveli Plaza" />
              <SelectField label="Type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as TeamActivity['kind'] })} options={['social', 'learning', 'wellbeing', 'volunteering'].map((k) => ({ value: k, label: k }))} />
              <div>
                <Button type="submit" variant="primary" pending={save.pending}>
                  Create
                </Button>
              </div>
            </form>
          </Card>
        ) : null}
      </div>
    </>
  );
}

export default function ActivitiesPage() {
  return (
    <OrgGate permission="engagement.participate" module="engagement">
      <Activities />
    </OrgGate>
  );
}
