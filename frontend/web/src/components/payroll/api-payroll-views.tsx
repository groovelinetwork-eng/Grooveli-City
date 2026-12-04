'use client';

/**
 * API-mode payroll views that differ from the demo pages: the backend payslip,
 * the backend payroll report, an employee's compensation (payroll roles only)
 * and the employee's own payslip list. Every amount is shown as the backend
 * returned it, in its own currency; nothing is recalculated here.
 */
import Link from 'next/link';
import { useState } from 'react';
import { formatDate, type PayslipPreview } from '@grooveli/frontend-domain';
import { formatMoney, isApiError, sumWhole } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, EmptyState, LinkButton, PageHeader, Stat } from '@/components/ui/primitives';
import { TextField } from '@/components/ui/form';
import { BarChart, DataTable } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { downloadCsv } from '@/lib/store/org-hooks';
import { toCsv } from '@grooveli/frontend-domain';
import { useOrgSource } from '@/lib/org-source';
import { useHrCan } from '@/lib/hr-source';
import { useApiPayrollReport, useApiPayslip, usePayCompensation, usePayStructures } from '@/lib/payroll-source';
import { PayrollDisclaimer } from './payroll-notice';

/** The payslip layout (shared by the API view). */
export function PayslipCard({ slip, orgName }: { slip: PayslipPreview; orgName?: string }) {
  return (
    <Card
      title={
        <div>
          <h1 style={{ fontSize: '1.3rem' }}>Payslip preview · {slip.period}</h1>
          <p className="small muted">
            {orgName} · {slip.employeeName}
          </p>
        </div>
      }
      actions={
        <>
          <Badge tone="mock">NOT AN OFFICIAL PAYSLIP</Badge>
          <Button size="sm" onClick={() => window.print()}>
            Print
          </Button>
        </>
      }
    >
      <div className="grid-2">
        {(['earning', 'deduction'] as const).map((kind) => (
          <table key={kind} className="table">
            <caption style={{ textAlign: 'left', fontWeight: 600, padding: '6px 0' }}>{kind === 'earning' ? 'Earnings' : 'Deductions'}</caption>
            <tbody>
              {slip.lines
                .filter((l) => l.kind === kind)
                .map((l) => (
                  <tr key={l.label}>
                    <td>{l.label}</td>
                    <td className="num">{formatMoney(l.amount)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        ))}
      </div>
      <dl className="row" style={{ ['--gap' as string]: '24px', marginTop: 16 }}>
        <div>
          <dt className="small muted">Gross</dt>
          <dd className="stat-value">{formatMoney(slip.gross)}</dd>
        </div>
        <div>
          <dt className="small muted">Deductions</dt>
          <dd className="stat-value">{formatMoney(slip.totalDeductions)}</dd>
        </div>
        <div>
          <dt className="small muted">Net (preview)</dt>
          <dd className="stat-value">{formatMoney(slip.net)}</dd>
        </div>
      </dl>
      {slip.warnings.length ? <p className="small" style={{ color: 'var(--g-warning)', marginTop: 8 }}>⚠ {slip.warnings.join(' ')}</p> : null}
      <p className="small muted" style={{ marginTop: 8 }}>
        A printout of a Grooveli payroll preview. It is not a payment record or an official payslip.
      </p>
    </Card>
  );
}

/** API payslip: the backend decides access (payroll roles, or the employee for their own approved preview). */
export function ApiPayslip({ runId, employeeId }: { runId: string; employeeId: string }) {
  const { organization } = useOrgSource();
  const canView = useHrCan('payroll.view');
  const slip = useApiPayslip(runId, employeeId);
  const denied = slip.isError && isApiError(slip.error) && slip.error.category === 'forbidden';
  const missing = slip.isError && isApiError(slip.error) && slip.error.category === 'not-found';
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <nav aria-label="Breadcrumb" className="small">
        <Link href={canView ? '/org/payroll/history' : '/org/me'}>Back</Link>
      </nav>
      <PayrollDisclaimer />
      {denied ? (
        <EmptyState title="You can only view your own approved payslip previews" />
      ) : missing ? (
        <EmptyState title="Payslip preview not found" action={<LinkButton href={canView ? '/org/payroll/history' : '/org/me'}>Back</LinkButton>} />
      ) : (
        <ApiQueryView query={slip} loadingLabel="Loading payslip">
          {(s) => <PayslipCard slip={s} orgName={organization?.name} />}
        </ApiQueryView>
      )}
    </div>
  );
}

/** API reports: the backend's approved-preview totals by period and department (NGN, whole naira). */
export function ApiPayrollReports() {
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const report = useApiPayrollReport(range);
  return (
    <>
      <PageHeader title="Compensation reports" description="Approved payroll preview totals by period and department." />
      <div className="stack">
        <PayrollDisclaimer />
        <div className="row">
          <TextField label="From (month)" type="month" value={range.from ?? ''} onChange={(e) => setRange({ ...range, from: e.target.value || undefined })} />
          <TextField label="To (month)" type="month" value={range.to ?? ''} onChange={(e) => setRange({ ...range, to: e.target.value || undefined })} />
        </div>
        <ApiQueryView query={report} loadingLabel="Loading payroll report" isEmpty={(r) => r.length === 0} empty={{ title: 'No approved payroll previews in this period' }}>
          {(rows) => {
            const periods = [...new Set(rows.map((r) => r.period))].sort();
            // Exact integer sums of the backend's own rows; shown only when every amount is a whole naira value.
            const byPeriod = periods.map((p) => ({ period: p, net: sumWhole(rows.filter((r) => r.period === p).map((r) => r.net)) }));
            const totalGross = sumWhole(rows.map((r) => r.gross));
            const totalNet = sumWhole(rows.map((r) => r.net));
            return (
              <>
                <div className="grid" style={{ ['--min' as string]: '160px' }}>
                  <Stat label="Periods" value={periods.length} />
                  <Stat label="Gross (all periods)" value={totalGross === null ? '—' : formatMoney(totalGross)} />
                  <Stat label="Net (all periods)" value={totalNet === null ? '—' : formatMoney(totalNet)} />
                </div>
                <div className="row-between">
                  <span />
                  <Button onClick={() => downloadCsv('payroll-report.csv', toCsv(rows.map((r) => ({ period: r.period, department: r.department, gross_ngn: r.gross, deductions_ngn: r.deductions, net_ngn: r.net }))))}>Export CSV</Button>
                </div>
                {byPeriod.every((p) => p.net !== null) ? (
                  <Card title="Net payroll by period">
                    <BarChart title="Net payroll by period" data={byPeriod.map((p) => ({ label: p.period, value: p.net! }))} format={(n) => formatMoney(n)} />
                  </Card>
                ) : null}
                <DataTable
                  caption="Payroll by period and department"
                  rows={rows}
                  rowKey={(r) => `${r.period}:${r.department}`}
                  columns={[
                    { key: 'p', header: 'Period', render: (r) => r.period, sortValue: (r) => r.period },
                    { key: 'd', header: 'Department', render: (r) => r.department, sortValue: (r) => r.department },
                    { key: 'g', header: 'Gross', numeric: true, render: (r) => formatMoney(r.gross), sortValue: (r) => r.gross },
                    { key: 'x', header: 'Deductions', numeric: true, render: (r) => formatMoney(r.deductions), sortValue: (r) => r.deductions },
                    { key: 'n', header: 'Net', numeric: true, render: (r) => formatMoney(r.net), sortValue: (r) => r.net },
                  ]}
                />
              </>
            );
          }}
        </ApiQueryView>
      </div>
    </>
  );
}

/** Employee record → compensation (payroll roles only; HR access alone is not enough). */
export function ApiCompensationTab({ employeeId }: { employeeId: string }) {
  const comp = usePayCompensation();
  const structures = usePayStructures();
  const canPrepare = useHrCan('payroll.prepare');
  return (
    <Card>
      <ApiQueryView query={comp.query!} loadingRows={2} loadingLabel="Loading compensation">
        {() => {
          const c = comp.items.find((x) => x.employeeId === employeeId);
          if (!c) return <EmptyState title="No compensation assigned">{canPrepare ? <Link href="/org/payroll">Assign it from Salary records</Link> : null}</EmptyState>;
          return (
            <>
              <p>
                Base {formatMoney(c.baseMonthly, c.currency)}/month · grade {structures.items.find((s) => s.id === c.structureId)?.grade ?? '—'} · effective {formatDate(c.effectiveFrom)} · bank details{' '}
                {c.bankOnFile ? 'on file' : 'missing'}
              </p>
              <ul className="small" style={{ paddingLeft: 20, marginTop: 8 }}>
                {c.history.map((h, i) => (
                  <li key={i}>
                    {formatDate(h.date)} — {formatMoney(h.baseMonthly, c.currency)} ({h.reason})
                  </li>
                ))}
              </ul>
              <Link href="/org/payroll">Salary records →</Link>
            </>
          );
        }}
      </ApiQueryView>
    </Card>
  );
}

/** Self-service: the employee's own approved payslip previews (references from GET /me/employee). */
export function MyPayslipsCard({ employeeId, payslips }: { employeeId: string; payslips: { previewId: string; period: string }[] }) {
  return (
    <Card title="My payslips" actions={<Badge tone="mock">Preview only</Badge>}>
      {payslips.length === 0 ? (
        <p className="small muted">No approved payroll previews yet.</p>
      ) : (
        <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
          {[...payslips]
            .sort((a, b) => b.period.localeCompare(a.period))
            .map((p) => (
              <li key={p.previewId}>
                <Link href={`/org/payroll/payslips/${p.previewId}/${employeeId}`}>{p.period}</Link>
              </li>
            ))}
        </ul>
      )}
      <p className="small muted" style={{ marginTop: 6 }}>
        Payroll previews, not payments or official payslips.
      </p>
    </Card>
  );
}
