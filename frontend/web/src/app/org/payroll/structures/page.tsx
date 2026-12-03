'use client';

import { useState } from 'react';
import { formatNaira, type CompensationStructure, type PayComponent } from '@grooveli/frontend-domain';
import { config } from '@/lib/config';
import { formatMoney } from '@grooveli/frontend-domain/api';
import { useHrCan } from '@/lib/hr-source';
import { newPayrollId, usePayComponents, usePayrollOps, usePayStructures } from '@/lib/payroll-source';
import { HrReady } from '@/components/hr/hr-state';
import { InfoNotice } from '@/components/ui/primitives';

const API = config.dataMode === 'api';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, PageHeader } from '@/components/ui/primitives';
import { Checkbox, SelectField, TextField } from '@/components/ui/form';
import { DataTable, Dialog } from '@/components/ui/widgets';
import { PayrollDisclaimer } from '@/components/payroll/payroll-notice';

const blank = (): PayComponent => ({ id: API ? newPayrollId('pc') : `pc-${Date.now().toString(36)}`, name: '', kind: 'allowance', calc: { type: 'fixed', value: 0 }, taxable: true });
const money = (n: number, compact?: boolean) => (API ? formatMoney(n) : formatNaira(n, compact ? { compact: true } : {}));

function Structures() {
  const comps = usePayComponents();
  const structs = usePayStructures();
  return (
    <HrReady lists={[comps, structs]}>
      <StructureEditor components={comps.items} structures={structs.items} />
    </HrReady>
  );
}

function StructureEditor({ components, structures }: { components: PayComponent[]; structures: CompensationStructure[] }) {
  const canPrepare = useHrCan('payroll.prepare');
  const ops = usePayrollOps();
  const [edit, setEdit] = useState<PayComponent | null>(null);
  const [grade, setGrade] = useState<CompensationStructure | null>(null);
  const save = useAction((c: PayComponent) => ops.savePayComponent(c), { success: 'Component saved' });
  const saveGrade = useAction((s: CompensationStructure) => ops.saveStructure!(s), { success: 'Structure saved' });
  const setComps = useAction((id: string, ids: string[]) => ops.setStructureComponents(id, ids), { success: 'Structure updated' });
  const describe = (c: PayComponent) => (c.calc.type === 'percent' ? `${c.calc.value}% of base` : `${money(c.calc.value)} / month`);
  return (
    <>
      <PageHeader title="Compensation structures" description="Grades, allowances, bonuses and deductions used to build payroll previews." actions={canPrepare ? <Button variant="primary" onClick={() => setEdit(blank())}>New component</Button> : null} />
      <div className="stack">
        <PayrollDisclaimer />
        {API ? <p className="small muted">Changing a component or structure affects new payroll previews only; earlier previews keep their figures. Components and structures can&apos;t be deleted.</p> : null}
        {save.error || setComps.error ? <InfoNotice tone="error">{save.error ?? setComps.error}</InfoNotice> : null}
        {API && canPrepare ? (
          <div>
            <Button onClick={() => setGrade({ id: newPayrollId('cs'), grade: '', minBase: 0, maxBase: 0, componentIds: [] })}>New salary structure</Button>
          </div>
        ) : null}
        <Card title="Allowances & deductions">
          <DataTable
            caption="Pay components"
            rows={components}
            rowKey={(c) => c.id}
            columns={[
              { key: 'n', header: 'Component', render: (c) => c.name },
              { key: 'k', header: 'Kind', render: (c) => <Badge tone={c.kind === 'allowance' ? 'success' : 'warning'}>{c.kind}</Badge> },
              { key: 'c', header: 'Calculation', render: describe },
              { key: 't', header: 'Taxable', render: (c) => (c.kind === 'allowance' ? (c.taxable ? 'Yes' : 'No') : '—') },
              ...(canPrepare ? [{ key: 'x', header: '', render: (c: PayComponent) => <Button size="sm" onClick={() => setEdit(c)}>Edit</Button> }] : []),
            ]}
          />
        </Card>
        <div className="grid-2">
          {structures.map((s) => (
            <Card key={s.id} title={<h2 style={{ fontSize: '1rem' }}>{s.grade}</h2>} actions={<><Badge>{money(s.minBase, true)}–{money(s.maxBase, true)}</Badge>{API && canPrepare ? <Button size="sm" onClick={() => setGrade(s)}>Edit</Button> : null}</>}>
              <div className="stack" style={{ ['--gap' as string]: '4px' }}>
                {components.map((c) => (
                  <Checkbox
                    key={c.id}
                    label={`${c.name} (${describe(c)})`}
                    checked={s.componentIds.includes(c.id)}
                    disabled={!canPrepare || setComps.pending}
                    onChange={(e) => setComps.run(s.id, e.target.checked ? [...s.componentIds, c.id] : s.componentIds.filter((x) => x !== c.id))}
                  />
                ))}
              </div>
            </Card>
          ))}
        </div>
      </div>
      <Dialog
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.name ? `Edit ${edit.name}` : 'New pay component'}
        actions={
          <>
            <Button onClick={() => setEdit(null)}>Cancel</Button>
            <Button
              variant="primary"
              pending={save.pending}
              onClick={async () => {
                if (save.pending) return;
                if (edit && (await save.run(edit))) setEdit(null);
              }}
            >
              Save
            </Button>
          </>
        }
      >
        {edit ? (
          <>
            <TextField label="Name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <div className="grid-2">
              <SelectField label="Kind" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as PayComponent['kind'] })} options={[{ value: 'allowance', label: 'Allowance' }, { value: 'deduction', label: 'Deduction' }]} />
              <SelectField
                label="Calculation"
                value={edit.calc.type}
                onChange={(e) => setEdit({ ...edit, calc: { type: e.target.value as 'fixed' | 'percent', value: edit.calc.value } })}
                options={[{ value: 'fixed', label: 'Fixed ₦/month' }, { value: 'percent', label: '% of base' }]}
              />
            </div>
            <TextField label={edit.calc.type === 'percent' ? 'Percent' : 'Amount (₦)'} type="number" min={0} value={edit.calc.value} onChange={(e) => setEdit({ ...edit, calc: { ...edit.calc, value: Number(e.target.value) || 0 } })} />
            {edit.kind === 'allowance' ? <Checkbox label="Taxable (illustrative)" checked={edit.taxable} onChange={(e) => setEdit({ ...edit, taxable: e.target.checked })} /> : null}
          </>
        ) : null}
      </Dialog>
      <Dialog
        open={!!grade}
        onClose={() => setGrade(null)}
        title={grade?.grade ? `Edit ${grade.grade}` : 'New salary structure'}
        actions={
          <>
            <Button onClick={() => setGrade(null)}>Cancel</Button>
            <Button variant="primary" pending={saveGrade.pending} onClick={async () => { if (grade && !saveGrade.pending && (await saveGrade.run(grade))) setGrade(null); }}>
              Save
            </Button>
          </>
        }
      >
        {grade ? (
          <>
            <TextField label="Grade" value={grade.grade} onChange={(e) => setGrade({ ...grade, grade: e.target.value })} />
            <div className="grid-2">
              <TextField label="Minimum base (₦/month)" type="number" min={0} step={1} value={grade.minBase} onChange={(e) => setGrade({ ...grade, minBase: Math.trunc(Number(e.target.value) || 0) })} />
              <TextField label="Maximum base (₦/month)" type="number" min={0} step={1} value={grade.maxBase} onChange={(e) => setGrade({ ...grade, maxBase: Math.trunc(Number(e.target.value) || 0) })} />
            </div>
            {saveGrade.error ? <InfoNotice tone="error">{saveGrade.error}</InfoNotice> : null}
          </>
        ) : null}
      </Dialog>
    </>
  );
}

export default function StructuresPage() {
  return (
    <OrgGate permission="payroll.view" module="payroll">
      <Structures />
    </OrgGate>
  );
}
