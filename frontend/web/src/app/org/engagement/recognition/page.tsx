'use client';

import { useState } from 'react';
import { formatDateTime, type Recognition as RecognitionRecord } from '@grooveli/frontend-domain';
import { usePersona } from '@/lib/store/selectors';
import { config } from '@/lib/config';
import { useOrgSource } from '@/lib/org-source';
import { nameOf, useHrEmployees, useMyEmployment } from '@/lib/hr-source';
import { useEngagementOps, useRecognitionWall } from '@/lib/engagement-source';
import { HrReady } from '@/components/hr/hr-state';
import { InfoNotice } from '@/components/ui/primitives';

const API = config.dataMode === 'api';
/** API: the caller's own employee id (from GET /me/employee), so they can't pick themselves. */
const useSelfEmployeeId: () => string | null = API ? () => useMyEmployment().data?.record.id ?? null : () => null;
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, PageHeader } from '@/components/ui/primitives';
import { SelectField, TextArea } from '@/components/ui/form';

function Recognition() {
  const wallList = useRecognitionWall();
  const people = useHrEmployees();
  return (
    <HrReady lists={[wallList, people]}>
      <RecognitionWall wall={wallList.items} employees={people.items} complete={wallList.complete} />
    </HrReady>
  );
}

function RecognitionWall({ wall, employees: all, complete }: { wall: RecognitionRecord[]; employees: ReturnType<typeof useHrEmployees>['items']; complete: boolean }) {
  const { organization } = useOrgSource();
  const persona = usePersona();
  const selfId = useSelfEmployeeId();
  // Recipients are employee records by id (never matched by name); you can't pick yourself.
  const employees = all.filter((e) => e.id !== selfId);
  const empName = nameOf(all);
  const ops = useEngagementOps();
  const [f, setF] = useState({ to: employees[0]?.id ?? '', value: organization?.values[0] ?? 'Teamwork', message: '' });
  // The chosen recipient must be an eligible colleague (the list changes once your own record is known).
  const to = employees.some((e) => e.id === f.to) ? f.to : employees[0]?.id ?? '';
  const give = useAction(() => ops.giveRecognition({ toEmployeeId: to, value: f.value, message: f.message }, persona?.displayName ?? 'A colleague', selfId), { success: 'Recognition shared 🙌' });
  const react = useAction((id: string) => ops.react(id));
  const counts = new Map<string, number>();
  for (const r of wall) counts.set(r.toEmployeeId, (counts.get(r.toEmployeeId) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  return (
    <>
      <PageHeader title="Recognition" description="Celebrate colleagues for living your values." />
      <div className="grid-2">
        <div className="stack">
          {wall.map((r) => (
            <Card key={r.id} as="article">
              <div className="row-between">
                <strong>
                  {r.from || 'Sender not shown'} → {empName(r.toEmployeeId)}
                </strong>
                <Badge tone="primary">{r.value}</Badge>
              </div>
              <p className="small" style={{ marginTop: 6 }}>
                {r.message}
              </p>
              <div className="row-between" style={{ marginTop: 6 }}>
                <span className="small muted">{formatDateTime(r.at)}</span>
                <Button size="sm" variant="ghost" disabled={react.pending} onClick={() => react.run(r.id)} aria-label={`Applaud, ${r.reactions} so far`}>
                  👏 {r.reactions}
                </Button>
              </div>
            </Card>
          ))}
        </div>
        <div className="stack">
          <Card title="Give recognition">
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                if (give.pending) return;
                if (await give.run()) setF({ ...f, message: '' }); // message kept on failure
              }}
            >
              <SelectField label="Colleague" value={to} onChange={(e) => setF({ ...f, to: e.target.value })} options={employees.map((e) => ({ value: e.id, label: e.name }))} />
              <SelectField label="Value" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} options={(organization?.values ?? ['Teamwork']).map((v) => ({ value: v, label: v }))} />
              <TextArea label="Message" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} maxLength={400} />
              {give.error ? <InfoNotice tone="error">{give.error}</InfoNotice> : null}
              <div>
                <Button type="submit" variant="primary" pending={give.pending} disabled={!to || !f.message.trim()}>
                  Share
                </Button>
              </div>
              {API ? <p className="small muted">Recognition is shared on this wall for everyone in the organisation. It doesn&apos;t change pay, reviews or XP.</p> : null}
            </form>
          </Card>
          <Card title={complete ? 'Most recognised' : 'Most recognised (recent only)'}>
            <ol style={{ paddingLeft: 20 }}>
              {top.map(([id, n]) => (
                <li key={id}>
                  {empName(id)} — {n}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

export default function RecognitionPage() {
  return (
    <OrgGate permission="engagement.participate" module="engagement">
      <Recognition />
    </OrgGate>
  );
}
