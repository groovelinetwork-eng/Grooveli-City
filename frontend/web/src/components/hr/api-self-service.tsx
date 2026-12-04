'use client';

/**
 * Employee self-service in API mode. The employee record is resolved by the
 * backend from the signed-in person's membership (GET /me/employee) — never by
 * a matching name or email. Balances, history and policies are the backend's;
 * attendance, leave requests and acknowledgements are explicit actions.
 * Payslips come as references from the same response and open through the
 * backend-authorised payslip endpoint. Engagement shows the latest announcements, recognition
 * received and surveys awaiting an answer (hidden when the plan has no engagement).
 */
import { useState } from 'react';
import { addDays, formatDate, type EmployeeRecord, type LeaveType, type Policy } from '@grooveli/frontend-domain';
import { isApiError } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, EmptyState, InfoNotice, PageHeader } from '@/components/ui/primitives';
import { SelectField, TextField } from '@/components/ui/form';
import { Dialog } from '@/components/ui/widgets';
import { AvatarFigure } from '@/components/ui/avatar';
import { ApiQueryView } from '@/components/integration/states';
import { EnterCityButton } from '@/components/enter-city-button';
import { useAction } from '@/lib/hooks/use-action';
import { useOrgSource } from '@/lib/org-source';
import { nameOf, useHrAttendance, useHrEmployees, useHrOps, useMyEmployment } from '@/lib/hr-source';
import { MyPayslipsCard } from '@/components/payroll/api-payroll-views';
import { EngagementSelfCard } from '@/components/engagement/api-engagement-views';

const LEAVE_TYPES: LeaveType[] = ['annual', 'sick', 'parental', 'study', 'unpaid'];
const today = () => new Date().toISOString().slice(0, 10);

function LeaveForm({ employeeId }: { employeeId: string }) {
  const ops = useHrOps();
  const [type, setType] = useState<LeaveType>('annual');
  const [start, setStart] = useState(today());
  const [end, setEnd] = useState(today());
  const [reason, setReason] = useState('');
  const req = useAction(() => ops.requestLeave({ employeeId, type, start, end, reason }), { success: 'Leave requested — awaiting approval' });
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (req.pending) return;
        if (await req.run()) setReason('');
      }}
    >
      <div className="grid" style={{ ['--min' as string]: '140px' }}>
        <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value as LeaveType)} options={LEAVE_TYPES.map((t) => ({ value: t, label: t }))} />
        <TextField label="From" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        <TextField label="To" type="date" value={end} onChange={(e) => setEnd(e.target.value)} min={start} />
      </div>
      <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
      {req.error ? <InfoNotice tone="error">{req.error}</InfoNotice> : null}
      <div>
        <Button type="submit" variant="primary" pending={req.pending} disabled={end < start}>
          Request leave
        </Button>
      </div>
      <p className="small muted">Working days and your remaining balance are calculated by Grooveli when you submit.</p>
    </form>
  );
}

function Attendance({ record }: { record: EmployeeRecord }) {
  const ops = useHrOps();
  const list = useHrAttendance({ employeeId: record.id, from: addDays(today(), -13) });
  const clockIn = useAction((s: 'present' | 'remote') => ops.clockIn(record.id, s), { success: 'Clocked in' });
  const clockOut = useAction(() => ops.clockOut!(record.id), { success: 'Clocked out' });
  const busy = clockIn.pending || clockOut.pending;
  return (
    <Card title="Attendance today">
      <ApiQueryView query={list.query!} loadingRows={2} loadingLabel="Loading attendance">
        {() => {
          const todayEntry = list.items.find((a) => a.date === today());
          return (
            <>
              {todayEntry ? (
                <p>
                  Recorded as <Badge tone="success">{todayEntry.status}</Badge> · {todayEntry.hours} h
                </p>
              ) : (
                <p className="small muted">Not clocked in today.</p>
              )}
              <div className="row" style={{ marginTop: 8 }}>
                {!todayEntry ? (
                  <>
                    <Button variant="primary" disabled={busy} pending={clockIn.pending} onClick={() => clockIn.run('present')}>
                      Clock in (office)
                    </Button>
                    <Button disabled={busy} onClick={() => clockIn.run('remote')}>
                      Clock in (remote)
                    </Button>
                  </>
                ) : (
                  <Button disabled={busy} pending={clockOut.pending} onClick={() => clockOut.run()}>
                    Clock out
                  </Button>
                )}
              </div>
              {clockIn.error || clockOut.error ? <InfoNotice tone="error">{clockIn.error ?? clockOut.error}</InfoNotice> : null}
              <p className="small muted" style={{ marginTop: 6 }}>
                Last 14 days: {list.items.filter((a) => a.status === 'present' || a.status === 'remote').length} present or remote.
              </p>
            </>
          );
        }}
      </ApiQueryView>
    </Card>
  );
}

function Policies({ policies }: { policies: Policy[] }) {
  const ops = useHrOps();
  const [reading, setReading] = useState<Policy | null>(null);
  const ack = useAction((id: string) => ops.acknowledgePolicy(id), { success: 'Policy acknowledged' });
  return (
    <Card title="Policies to acknowledge">
      {policies.length === 0 ? (
        <EmptyState title="You're up to date" />
      ) : (
        <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
          {policies.map((p) => (
            <li key={p.id} className="row-between">
              <span>{p.title}</span>
              <Button size="sm" onClick={() => setReading(p)}>
                Read & acknowledge
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={!!reading}
        onClose={() => setReading(null)}
        title={reading?.title ?? ''}
        actions={
          <>
            <Button onClick={() => setReading(null)}>Close</Button>
            <Button
              variant="primary"
              pending={ack.pending}
              onClick={async () => {
                if (reading && (await ack.run(reading.id))) setReading(null);
              }}
            >
              I have read this policy
            </Button>
          </>
        }
      >
        {/* Policy text is shown as plain text (no HTML rendering). */}
        <p className="small" style={{ whiteSpace: 'pre-wrap' }}>
          {reading?.body}
        </p>
        <p className="small muted" style={{ marginTop: 8 }}>
          Acknowledging records that you have read this policy (updated {reading ? formatDate(reading.updatedAt) : ''}). It is not a signature on a contract.
        </p>
      </Dialog>
    </Card>
  );
}

export function ApiSelfService() {
  const { organization, orgId, workspace } = useOrgSource();
  const me = useMyEmployment();
  const people = useHrEmployees(true);
  const deptName = nameOf(workspace?.departments ?? []);
  const empName = nameOf(people.items);
  const notEmployee = me.isError && isApiError(me.error) && (me.error.category === 'not-found' || me.error.category === 'forbidden');
  return (
    <div className="stack" style={{ ['--gap' as string]: '16px' }}>
      <PageHeader title="My workplace" description={`${organization?.name ?? 'Organisation'} · employee self-service`} actions={<EnterCityButton district={organization?.district} organizationId={orgId ?? undefined} label="Go to my office (HQ)" />} />
      {notEmployee ? (
        <InfoNotice>You don&apos;t have an employee record in this organisation, so there is no self-service here. Ask HR if this is unexpected.</InfoNotice>
      ) : (
        <ApiQueryView query={me} loadingLabel="Loading your employment">
          {(m) => (
            <>
              <div className="grid-2">
                <Card>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <div className="avatar-stage" style={{ padding: 6 }}>
                      <AvatarFigure avatar={m.record.avatar} size={64} />
                    </div>
                    <div>
                      <h2>{m.record.name}</h2>
                      <p className="small muted">
                        {m.record.title} · {deptName(m.record.departmentId)}
                        {m.record.managerId ? ` · reports to ${empName(m.record.managerId)}` : ''}
                      </p>
                      <p className="small muted">
                        Started {formatDate(m.record.startDate)} · {m.record.employmentType} · <Badge>{m.record.status}</Badge>
                      </p>
                    </div>
                  </div>
                </Card>
                <Attendance record={m.record} />
              </div>
              <div className="grid-2">
                <Card title="Leave">
                  <ul className="row small" style={{ listStyle: 'none', padding: 0 }}>
                    {Object.entries(m.leaveBalance).map(([t, days]) => (
                      <li key={t}>
                        <Badge>
                          {t}: {days} days left
                        </Badge>
                      </li>
                    ))}
                  </ul>
                  <div style={{ marginTop: 12 }}>
                    <LeaveForm employeeId={m.record.id} />
                  </div>
                  <ul className="small" style={{ paddingLeft: 20, marginTop: 12 }}>
                    {m.leave.map((l) => (
                      <li key={l.id}>
                        {l.type} · {formatDate(l.start)}–{formatDate(l.end)} ({l.days}d) · <Badge tone={l.status === 'approved' ? 'success' : l.status === 'pending' ? 'warning' : 'default'}>{l.status}</Badge>
                      </li>
                    ))}
                  </ul>
                </Card>
                <div className="stack">
                  {m.record.lifecycleTasks.some((t) => !t.done) ? (
                    <Card title="Your onboarding / offboarding">
                      <ul className="small" style={{ paddingLeft: 20 }}>
                        {m.record.lifecycleTasks.map((t) => (
                          <li key={t.id}>
                            {t.done ? '✅' : '⬜'} {t.label} · owner: {t.owner}
                          </li>
                        ))}
                      </ul>
                      <p className="small muted">Your HR team marks these tasks complete.</p>
                    </Card>
                  ) : null}
                  <MyPayslipsCard employeeId={m.record.id} payslips={m.payslips} />
                  <EngagementSelfCard employeeId={m.record.id} />
                  <Policies policies={m.policiesToAcknowledge} />
                </div>
              </div>
            </>
          )}
        </ApiQueryView>
      )}
    </div>
  );
}
