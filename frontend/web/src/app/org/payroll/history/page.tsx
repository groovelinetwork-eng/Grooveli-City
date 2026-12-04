'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime, formatNaira } from '@grooveli/frontend-domain';
import { formatMoney } from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useHrCan } from '@/lib/hr-source';
import { usePayrollPreviews } from '@/lib/payroll-source';
import { HrReady } from '@/components/hr/hr-state';
import { SelectField, TextField } from '@/components/ui/form';

const API = config.dataMode === 'api';
const money = (n: number) => (API ? formatMoney(n) : formatNaira(n));
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Card, EmptyState, LinkButton, PageHeader } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/widgets';
import { PayrollDisclaimer } from '@/components/payroll/payroll-notice';

function History() {
  const list = usePayrollPreviews();
  const canPrepare = useHrCan('payroll.prepare');
  const [status, setStatus] = useState('');
  const [period, setPeriod] = useState('');
  const runs = list.items.filter((r) => (!status || r.status === status) && (!period || r.period === period)).sort((a, b) => b.period.localeCompare(a.period));
  return (
    <>
      <PageHeader title="Payroll history & payslips" description="Approved previews and drafts." actions={canPrepare ? <LinkButton href="/org/payroll/run" variant="primary">New preview</LinkButton> : null} />
      <div className="stack">
        <PayrollDisclaimer />
        <div className="row">
          <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: 'All' }, { value: 'draft', label: 'Draft' }, { value: 'approved-preview', label: 'Approved preview' }]} />
          <TextField label="Period" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </div>
        <HrReady lists={[list]}>
        {runs.length === 0 ? (
          <EmptyState title="No payroll previews yet">{canPrepare ? 'Prepare one from Payroll run preview.' : 'A payroll officer prepares previews.'}</EmptyState>
        ) : (
          runs.map((r) => (
            <Card
              key={r.id}
              title={<h2 style={{ fontSize: '1.05rem' }}>{r.period}</h2>}
              actions={
                <>
                  <Badge tone={r.status === 'approved-preview' ? 'success' : 'warning'}>{r.status}</Badge>
                  <Badge tone="mock">simulated</Badge>
                </>
              }
            >
              <p className="small muted">
                Prepared {formatDateTime(r.createdAt)} · {r.totals.headcount} employees · gross {money(r.totals.gross)} · net {money(r.totals.net)}
              </p>
              <details>
                <summary className="small" style={{ cursor: 'pointer' }}>
                  Payslips ({r.payslips.length})
                </summary>
                <DataTable
                  caption={`Payslips ${r.period}`}
                  rows={r.payslips}
                  rowKey={(p) => p.employeeId}
                  pageSize={10}
                  columns={[
                    { key: 'n', header: 'Employee', render: (p) => <Link href={`/org/payroll/payslips/${r.id}/${p.employeeId}`}>{p.employeeName}</Link> },
                    { key: 'g', header: 'Gross', numeric: true, render: (p) => money(p.gross) },
                    { key: 'net', header: 'Net', numeric: true, render: (p) => money(p.net) },
                  ]}
                />
              </details>
            </Card>
          ))
        )}
        </HrReady>
      </div>
    </>
  );
}

export default function PayrollHistoryPage() {
  return (
    <OrgGate permission="payroll.view" module="payroll">
      <History />
    </OrgGate>
  );
}
