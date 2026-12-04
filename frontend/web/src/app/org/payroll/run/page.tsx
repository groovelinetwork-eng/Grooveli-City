'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatNaira, type PayrollAdjustment, type PayrollPreview } from '@grooveli/frontend-domain';
import { useOrgId } from '@/lib/store/org-hooks';
import { config } from '@/lib/config';
import { formatMoney } from '@grooveli/frontend-domain/api';
import { useHrEmployees } from '@/lib/hr-source';
import { usePayrollOps, usePayrollPreviews } from '@/lib/payroll-source';
import { InfoNotice } from '@/components/ui/primitives';

const API = config.dataMode === 'api';
const money = (n: number, compact?: boolean) => (API ? formatMoney(n) : formatNaira(n, compact ? { compact: true } : {}));
const thisMonth = () => new Date().toISOString().slice(0, 7);
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { SelectField, TextField } from '@/components/ui/form';
import { DataTable, Dialog } from '@/components/ui/widgets';
import { PayrollDisclaimer } from '@/components/payroll/payroll-notice';

function RunPreview() {
  const mockOrgId = useOrgId();
  const orgId = mockOrgId ?? '';
  const employees = useHrEmployees().items;
  const runs = usePayrollPreviews().items;
  const ops = usePayrollOps();
  const [period, setPeriod] = useState(API ? thisMonth() : '2026-11');
  const [confirmPrepare, setConfirmPrepare] = useState(false);
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>([]);
  const [adj, setAdj] = useState<PayrollAdjustment>({ employeeId: employees[0]?.id ?? '', kind: 'bonus', label: '', amount: 0 });
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const prepare = useAction(() => ops.preparePreview(orgId, period, adjustments), { success: (p: PayrollPreview) => `Preview prepared for ${p.totals.headcount} employees` });
  const approve = useAction((id: string) => ops.approvePreview(id), { success: 'Preview approved — saved to history. No funds were moved.' });
  const discard = useAction((id: string) => ops.discardPreview(id), { success: 'Draft discarded' });
  const preview = runs.find((r) => r.id === previewId) ?? null;
  const name = (id: string) => employees.find((e) => e.id === id)?.name ?? id;

  return (
    <>
      <PageHeader title="Payroll run preview" description="Prepare a simulated payroll for a period, review payslips and approve the preview." />
      <div className="stack">
        <PayrollDisclaimer />
        <Card title="1. Period & adjustments">
          <div className="grid-2">
            {API ? (
              <TextField label="Pay period (month)" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
            ) : (
              <SelectField label="Pay period" value={period} onChange={(e) => setPeriod(e.target.value)} options={['2026-09', '2026-10', '2026-11', '2026-12'].map((p) => ({ value: p, label: p }))} />
            )}
          </div>
          <form
            className="grid"
            style={{ ['--min' as string]: '150px', alignItems: 'end', marginTop: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!adj.employeeId || adj.amount <= 0 || (API && !Number.isSafeInteger(adj.amount))) return;
              setAdjustments((a) => [...a, { ...adj, label: adj.label || (adj.kind === 'bonus' ? 'Bonus' : 'Deduction') }]);
              setAdj({ ...adj, label: '', amount: 0 });
            }}
          >
            <SelectField label="Employee" value={adj.employeeId} onChange={(e) => setAdj({ ...adj, employeeId: e.target.value })} options={employees.map((e) => ({ value: e.id, label: e.name }))} />
            <SelectField label="Type" value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value as 'bonus' | 'deduction' })} options={[{ value: 'bonus', label: 'Bonus' }, { value: 'deduction', label: 'Deduction' }]} />
            <TextField label="Label" value={adj.label} onChange={(e) => setAdj({ ...adj, label: e.target.value })} />
            <TextField label="Amount (₦)" type="number" min={0} step={1000} value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: Number(e.target.value) || 0 })} />
            <Button type="submit">Add adjustment</Button>
          </form>
          {adjustments.length ? (
            <ul className="small" style={{ paddingLeft: 20, marginTop: 8 }}>
              {adjustments.map((a, i) => (
                <li key={i}>
                  {name(a.employeeId)} — {a.kind} {a.label}: {money(a.amount)}{' '}
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAdjustments((l) => l.filter((_, j) => j !== i))} aria-label="Remove adjustment">
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div style={{ marginTop: 12 }}>
            <Button
              variant="primary"
              pending={prepare.pending}
              disabled={API && !/^\d{4}-\d{2}$/.test(period)}
              onClick={async () => {
                if (prepare.pending) return;
                if (API) return setConfirmPrepare(true);
                const p = await prepare.run();
                if (p) setPreviewId(p.id);
              }}
            >
              2. Prepare preview
            </Button>
            {prepare.error ? <InfoNotice tone="error">{prepare.error}</InfoNotice> : null}
          </div>
        </Card>
        {preview ? (
          <Card title={`3. Review — ${preview.period}`} actions={<Badge tone={preview.status === 'draft' ? 'warning' : 'success'}>{preview.status}</Badge>}>
            <div className="grid" style={{ ['--min' as string]: '150px', marginBottom: 12 }}>
              <Stat label="Employees" value={preview.totals.headcount} />
              <Stat label="Gross" value={money(preview.totals.gross, true)} />
              <Stat label="Deductions" value={money(preview.totals.deductions, true)} />
              <Stat label="Net" value={money(preview.totals.net, true)} />
              <Stat label="Warnings" value={preview.payslips.filter((p) => p.warnings.length).length} />
            </div>
            <DataTable
              caption="Payslip previews"
              rows={preview.payslips}
              rowKey={(p) => p.employeeId}
              columns={[
                { key: 'n', header: 'Employee', render: (p) => <Link href={`/org/payroll/payslips/${preview.id}/${p.employeeId}`}>{p.employeeName}</Link>, sortValue: (p) => p.employeeName },
                { key: 'g', header: 'Gross', numeric: true, render: (p) => money(p.gross), sortValue: (p) => p.gross },
                { key: 'd', header: 'Deductions', numeric: true, render: (p) => money(p.totalDeductions) },
                { key: 'net', header: 'Net', numeric: true, render: (p) => money(p.net), sortValue: (p) => p.net },
                { key: 'w', header: 'Warnings', render: (p) => (p.warnings.length ? <span className="small" style={{ color: 'var(--g-warning)' }}>{p.warnings.join(' ')}</span> : '—') },
              ]}
            />
            {preview.status === 'draft' ? (
              <div className="row" style={{ marginTop: 12 }}>
                <Button variant="primary" onClick={() => setConfirm(true)}>
                  4. Approve preview
                </Button>
                <Button
                  variant="danger"
                  disabled={discard.pending}
                  onClick={async () => {
                    if (API && !window.confirm(`Discard the ${preview.period} draft preview?`)) return;
                    if (await discard.run(preview.id)) setPreviewId(null);
                  }}
                >
                  Discard draft
                </Button>
              </div>
            ) : (
              <p className="small muted" style={{ marginTop: 8 }}>
                Approved preview saved to <Link href="/org/payroll/history">history</Link>. No payment instruction exists.
              </p>
            )}
          </Card>
        ) : null}
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Approve this payroll preview?"
        actions={
          <>
            <Button onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              variant="primary"
              pending={approve.pending}
              onClick={async () => {
                if (approve.pending) return;
                if (preview && (await approve.run(preview.id))) setConfirm(false);
              }}
            >
              Approve preview (simulated)
            </Button>
          </>
        }
      >
        <p>
          Approving records this preview in history and makes payslip previews visible to employees. <strong>No money is paid, no bank file is
          generated and nothing is filed.</strong>
        </p>
        {approve.error ? <InfoNotice tone="error">{approve.error}</InfoNotice> : null}
      </Dialog>
      <Dialog
        open={confirmPrepare}
        onClose={() => setConfirmPrepare(false)}
        title={`Generate a payroll preview for ${period}?`}
        actions={
          <>
            <Button onClick={() => setConfirmPrepare(false)}>Cancel</Button>
            <Button
              variant="primary"
              pending={prepare.pending}
              onClick={async () => {
                if (prepare.pending) return;
                const p = await prepare.run();
                setConfirmPrepare(false);
                if (p) setPreviewId(p.id);
              }}
            >
              Generate draft preview
            </Button>
          </>
        }
      >
        <p>
          Grooveli calculates a draft preview from current compensation and pay components{adjustments.length ? ` plus ${adjustments.length} adjustment(s)` : ''}. Employees without compensation are left out. The draft is
          saved so you can review, approve or discard it. <strong>No one is paid.</strong>
        </p>
      </Dialog>
    </>
  );
}

export default function PayrollRunPage() {
  return (
    <OrgGate permission="payroll.prepare" module="payroll">
      <RunPreview />
    </OrgGate>
  );
}
