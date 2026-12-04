'use client';

import Link from 'next/link';
import { nameOf, useHrCan, useHrEmployees, useHrRefs } from '@/lib/hr-source';
import { HrReady } from '@/components/hr/hr-state';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Card, PageHeader } from '@/components/ui/primitives';
import { AvatarFigure } from '@/components/ui/avatar';

function Teams() {
  const people = useHrEmployees();
  return (
    <HrReady lists={[people]}>
      <TeamCards employees={people.items} />
    </HrReady>
  );
}

function TeamCards({ employees }: { employees: ReturnType<typeof useHrEmployees>['items'] }) {
  const { departments: deps, locations: locs } = useHrRefs();
  const empName = nameOf(employees);
  const canManage = useHrCan('hr.records.manage');
  return (
    <>
      <PageHeader title="Teams & departments" description="Who works where, and who leads each team." />
      <div className="grid" style={{ ['--min' as string]: '320px' }}>
        {deps.map((d) => {
          const members = employees.filter((e) => e.departmentId === d.id);
          return (
            <Card key={d.id} title={<h2 style={{ fontSize: '1.05rem' }}>{d.name}</h2>} actions={<Badge>{members.length} people</Badge>}>
              <p className="small muted">
                Led by {empName(d.headEmployeeId)} · {locs.find((l) => l.id === d.locationId)?.name ?? 'No location'}
              </p>
              <p className="small">{d.responsibilities}</p>
              <ul className="stack" style={{ listStyle: 'none', padding: 0, marginTop: 8, ['--gap' as string]: '4px' }}>
                {members.map((m) => (
                  <li key={m.id} className="row" style={{ flexWrap: 'nowrap' }}>
                    <AvatarFigure avatar={m.avatar} size={24} label="" />
                    <span className="small">
                      {canManage ? <Link href={`/org/people/${m.id}`}>{m.name}</Link> : m.name} — {m.title}
                      {m.id === d.headEmployeeId ? ' (lead)' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>
    </>
  );
}

export default function TeamsPage() {
  return (
    <OrgGate permission="hr.directory.view" module="hr">
      <Teams />
    </OrgGate>
  );
}
