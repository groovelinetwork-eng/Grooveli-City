'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { formatDate, formatNaira, toCsv, type CompensationRecord } from '@grooveli/frontend-domain';
import { downloadCsv } from '@/lib/store/org-hooks';
import { config } from '@/lib/config';
import { formatMoney } from '@grooveli/frontend-domain/api';
import { nameOf, useHrCan, useHrEmployees, useHrRefs } from '@/lib/hr-source';
import { usePayCompensation, usePayrollOps, usePayrollPreviews, usePayStructures } from '@/lib/payroll-source';
import { HrReady } from '@/components/hr/hr-state';
import { InfoNotice } from '@/components/ui/primitives';
import { SelectField } from '@/components/ui/form';

const API = config.dataMode === 'api';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, PageHeader, Stat } from '@/components/ui/primitives';
import { TextField } from '@/components/ui/form';
import { DataTable, Dialog } from '@/components/ui/widgets';
import { PayrollDisclaimer } from '@/components/payroll/payroll-notice';

function SalaryRecords() {
  const people = useHrEmployees();
  const compList = usePayCompensation();
  const structList = usePayStructures();
  return (
    <HrReady lists={[people, compList, structList]}>
      <SalaryTable employees={people.items} comp={compList.items} structures={structList.items} />
    </HrReady>
  );
}

function SalaryTable({ employees, comp, structures }: { employees: ReturnType<typeof useHrEmployees>['items']; comp: CompensationRecord[]; structures: ReturnType<typeof usePayStructures>['items'] }) {
  const deptName = nameOf(useHrRefs().departments);
  const canPrepare = useHrCan('payroll.prepare');
  const ops = usePayrollOps();
  const latest = usePayrollPreviews().items.filter((p) => p.status === 'approved-preview').sort((a, b) => b.period.localeCompare(a.period))[0];
  const [edit, setEdit] = useState<{ employeeId: string; name: string; base: number; reason: string; structureId: string } | null>(null);
  const update = useAction((id: string, base: number, reason: string, structureId: string) => ops.updateCompensation(id, base, reason, API ? structureId || null : undefined), { success: API ? 'Compensation updated' : 'Salary record updated (synthetic)' });
  const rows = useMemo(
    () =>
      employees
        .map((e) => ({ e, c: comp.find((c) => c.employeeId === e.id) }))
        .filter((r): r is { e: (typeof employees)[number]; c: CompensationRecord } => !!r.c),
    [employees, comp],
  );
  const unassigned = API ? employees.filter((e) => e.status !== 'exited' && !comp.some((c) => c.employeeId === e.id)) : [];
  const total = rows.reduce((a, r) => a + r.c.baseMonthly, 0);
  const missingBank = rows.filter((r) => !r.c.bankOnFile).length;
  return (
    <>
      <PageHeader
        title="Salary records"
        description="Base compensation per employee."
        actions={<Button onClick={() => downloadCsv('salary-records.csv', toCsv(rows.map((r) => ({ employee: r.e.name, department: deptName(r.e.departmentId), grade: structures.find((s) => s.id === r.c.structureId)?.grade ?? '', base_monthly_ngn: r.c.baseMonthly, bank_on_file: r.c.bankOnFile }))))}>Export CSV</Button>}
      />
      <div className="stack">
        <PayrollDisclaimer />
        <div className="grid" style={{ ['--min' as string]: '160px' }}>
          <Stat label="Employees with compensation" value={rows.length} />
          {API ? (
            <>
              <Stat label={latest ? `Latest approved preview (${latest.period}) · gross` : 'Latest approved preview'} value={latest ? formatMoney(latest.totals.gross) : '—'} />
              <Stat label="Net (same preview)" value={latest ? formatMoney(latest.totals.net) : '—'} />
              <Stat label="Missing bank details" value={missingBank} />
            </>
          ) : (
            <>
              <Stat label="Monthly base total" value={formatNaira(total, { compact: true })} />
              <Stat label="Average base" value={formatNaira(rows.length ? total / rows.length : 0, { compact: true })} />
              <Stat label="Missing bank details" value={missingBank} hint="Synthetic flag" />
            </>
          )}
        </div>
        {unassigned.length ? (
          <InfoNotice>
            {unassigned.length} employee{unassigned.length === 1 ? ' has' : 's have'} no compensation assigned and will be left out of payroll previews:{' '}
            {unassigned.slice(0, 6).map((e, i) => (
              <span key={e.id}>
                {i ? ', ' : ''}
                {canPrepare ? (
                  <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 0 }} onClick={() => setEdit({ employeeId: e.id, name: e.name, base: 0, reason: 'Initial compensation', structureId: '' })}>
                    {e.name}
                  </button>
                ) : (
                  e.name
                )}
              </span>
            ))}
          </InfoNotice>
        ) : null}
        <DataTable
          caption="Salary records"
          rows={rows}
          rowKey={(r) => r.e.id}
          columns={[
            { key: 'n', header: 'Employee', render: (r) => <Link href={`/org/people/${r.e.id}`}>{r.e.name}</Link>, sortValue: (r) => r.e.name },
            { key: 'd', header: 'Department', render: (r) => deptName(r.e.departmentId) },
            { key: 'g', header: 'Grade', render: (r) => structures.find((s) => s.id === r.c.structureId)?.grade ?? '—' },
            { key: 'b', header: 'Base / month', numeric: true, render: (r) => (API ? formatMoney(r.c.baseMonthly, r.c.currency) : formatNaira(r.c.baseMonthly)), sortValue: (r) => r.c.baseMonthly },
            { key: 'e', header: 'Effective', render: (r) => formatDate(r.c.effectiveFrom) },
            { key: 'k', header: 'Bank', render: (r) => (r.c.bankOnFile ? <Badge tone="success">on file</Badge> : <Badge tone="warning">missing</Badge>) },
            ...(canPrepare ? [{ key: 'x', header: '', render: (r: (typeof rows)[number]) => <Button size="sm" onClick={() => setEdit({ employeeId: r.e.id, name: r.e.name, base: r.c.baseMonthly, reason: '', structureId: r.c.structureId ?? '' })}>Adjust</Button> }] : []),
          ]}
        />
      </div>
      <Dialog
        open={!!edit}
        onClose={() => setEdit(null)}
        title={`Adjust base salary${edit ? ` — ${edit.name}` : ''}`}
        actions={
          <>
            <Button onClick={() => setEdit(null)}>Cancel</Button>
            <Button
              variant="primary"
              pending={update.pending}
              onClick={async () => {
                if (update.pending || !edit) return;
                if (API && !window.confirm(`Set ${edit.name}'s base salary to ${formatMoney(edit.base)} per month? It applies from now on, not to earlier payroll previews.`)) return;
                if (await update.run(edit.employeeId, edit.base, edit.reason, edit.structureId)) setEdit(null); // input kept on failure
              }}
            >
              Save adjustment
            </Button>
          </>
        }
      >
        {edit ? (
          <>
            <TextField label="New base (₦/month)" type="number" min={0} step={5000} value={edit.base} onChange={(e) => setEdit({ ...edit, base: Number(e.target.value) || 0 })} />
            <TextField label="Reason" value={edit.reason} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} placeholder="e.g. Promotion" required={API} />
            {API ? (
              <SelectField label="Salary structure (grade)" value={edit.structureId} onChange={(e) => setEdit({ ...edit, structureId: e.target.value })} options={[{ value: '', label: 'No structure' }, ...structures.map((s) => ({ value: s.id, label: `${s.grade} (${formatMoney(s.minBase)}–${formatMoney(s.maxBase)})` }))]} />
            ) : null}
            {update.error ? <InfoNotice tone="error">{update.error}</InfoNotice> : null}
            <p className="small muted">{API ? 'Whole naira per month. The change is kept in the compensation history and does not alter earlier payroll previews.' : 'The grade updates automatically from the new base. History is kept for audit (demo only).'}</p>
          </>
        ) : null}
      </Dialog>
    </>
  );
}

export default function PayrollPage() {
  return (
    <OrgGate permission="payroll.view" module="payroll">
      <SalaryRecords />
    </OrgGate>
  );
}
