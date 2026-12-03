'use client';

import { useState } from 'react';
import { nameOf, useHrCan, useHrEmployees } from '@/lib/hr-source';
import { useOrgSource } from '@/lib/org-source';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Button, Card, PageHeader } from '@/components/ui/primitives';
import { SelectField, TextField } from '@/components/ui/form';
import { DataTable } from '@/components/ui/widgets';

function Structure() {
  const src = useOrgSource();
  const { workspace, ops } = src;
  const api = src.mode === 'api';
  // Employee records belong to HR (Step 7): in API mode no people counts or heads are shown here.
  // People counts and heads come from HR records (Step 7). They are shown only when the HR list loaded completely.
  const people = useHrEmployees();
  const canSeePeople = useHrCan('hr.directory.view');
  const employees = people.items;
  const empName = nameOf(employees);
  const peopleKnown = canSeePeople && people.complete && (!people.query || people.query.status === 'success');
  const [dep, setDep] = useState({ id: '', name: '', responsibilities: '', locationId: '', headEmployeeId: null as string | null });
  const [loc, setLoc] = useState({ id: '', name: '', city: '', address: '', headcountCapacity: 20 });
  const depInput = { name: dep.name, responsibilities: dep.responsibilities, headEmployeeId: dep.headEmployeeId, locationId: dep.locationId || null };
  const addDep = useAction(() => (dep.id && ops.updateDepartment ? ops.updateDepartment(dep.id, depInput) : ops.addDepartment(depInput)), { success: dep.id ? 'Department updated' : 'Department added' });
  const addLoc = useAction(() => { const { id, ...l } = loc; return id && ops.updateLocation ? ops.updateLocation(id, l) : ops.addLocation(l); }, { success: loc.id ? 'Location updated' : 'Location added' });
  const delDep = useAction((id: string) => ops.deleteDepartment!(id), { success: 'Department removed' });
  const delLoc = useAction((id: string) => ops.deleteLocation!(id), { success: 'Location removed' });
  const rowActions = (onEdit: () => void, onDelete?: () => void, busy?: boolean) =>
    api ? (
      <span className="row">
        <Button size="sm" onClick={onEdit}>Edit</Button>
        {onDelete ? <Button size="sm" variant="danger" disabled={busy} onClick={onDelete}>Remove</Button> : null}
      </span>
    ) : null;
  return (
    <>
      <PageHeader title="Departments & locations" description="Organisation structure used across recruitment, HR and your virtual HQ." />
      <div className="grid-2">
        <Card title="Departments">
          <DataTable
            caption="Departments"
            rows={workspace!.departments}
            rowKey={(d) => d.id}
            columns={[
              { key: 'n', header: 'Department', render: (d) => d.name, sortValue: (d) => d.name },
              ...(!peopleKnown
                ? []
                : [
                    { key: 'h', header: 'Head', render: (d: (typeof workspace & object)['departments'][number]) => empName(d.headEmployeeId) },
                    { key: 'c', header: 'People', numeric: true, render: (d: (typeof workspace & object)['departments'][number]) => employees.filter((e) => e.departmentId === d.id).length },
                  ]),
              { key: 'r', header: 'Responsibilities', render: (d) => d.responsibilities || '—' },
              ...(api
                ? [{ key: 'x', header: '', render: (d: (typeof workspace & object)['departments'][number]) => rowActions(() => setDep({ id: d.id, name: d.name, responsibilities: d.responsibilities, locationId: d.locationId ?? '', headEmployeeId: d.headEmployeeId }), () => window.confirm(`Remove the ${d.name} department?`) && delDep.run(d.id), delDep.pending) }]
                : []),
            ]}
          />
          <form
            className="stack"
            style={{ marginTop: 12 }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (addDep.pending || !dep.name.trim()) return;
              if (await addDep.run()) setDep({ id: '', name: '', responsibilities: '', locationId: '', headEmployeeId: null });
            }}
          >
            <h3>{dep.id ? 'Edit department' : 'Add department'}</h3>
            <TextField label="Name" value={dep.name} onChange={(e) => setDep({ ...dep, name: e.target.value })} />
            <TextField label="Responsibilities" value={dep.responsibilities} onChange={(e) => setDep({ ...dep, responsibilities: e.target.value })} />
            {peopleKnown ? <SelectField label="Department head" value={dep.headEmployeeId ?? ''} onChange={(e) => setDep({ ...dep, headEmployeeId: e.target.value || null })} options={[{ value: '', label: 'No head' }, ...employees.map((e) => ({ value: e.id, label: e.name }))]} /> : null}
            <SelectField label="Location" value={dep.locationId} onChange={(e) => setDep({ ...dep, locationId: e.target.value })} options={[{ value: '', label: '—' }, ...workspace!.locations.map((l) => ({ value: l.id, label: l.name }))]} />
            <div>
              <Button type="submit" variant="primary" pending={addDep.pending} disabled={!dep.name.trim()}>{dep.id ? 'Save department' : 'Add department'}</Button>
              {dep.id ? <Button onClick={() => setDep({ id: '', name: '', responsibilities: '', locationId: '', headEmployeeId: null })}>Cancel</Button> : null}
            </div>
          </form>
        </Card>
        <Card title="Locations">
          <DataTable
            caption="Locations"
            rows={workspace!.locations}
            rowKey={(l) => l.id}
            columns={[
              { key: 'n', header: 'Location', render: (l) => l.name },
              { key: 'c', header: 'City', render: (l) => l.city },
              { key: 'a', header: 'Address', render: (l) => l.address || '—' },
              ...(api
                ? [{ key: 'x', header: '', render: (l: (typeof workspace & object)['locations'][number]) => rowActions(() => setLoc({ id: l.id, name: l.name, city: l.city, address: l.address, headcountCapacity: l.headcountCapacity }), () => window.confirm(`Remove the ${l.name} location?`) && delLoc.run(l.id), delLoc.pending) }]
                : []),
              ...(peopleKnown ? [{ key: 'p', header: 'People', numeric: true, render: (l: (typeof workspace & object)['locations'][number]) => employees.filter((e) => e.locationId === l.id).length }] : []),
            ]}
          />
          <form
            className="stack"
            style={{ marginTop: 12 }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (addLoc.pending || !loc.name.trim()) return;
              if (await addLoc.run()) setLoc({ id: '', name: '', city: '', address: '', headcountCapacity: 20 });
            }}
          >
            <h3>{loc.id ? 'Edit location' : 'Add location'}</h3>
            <div className="grid-2">
              <TextField label="Name" value={loc.name} onChange={(e) => setLoc({ ...loc, name: e.target.value })} />
              <TextField label="City" value={loc.city} onChange={(e) => setLoc({ ...loc, city: e.target.value })} />
            </div>
            <TextField label="Address" value={loc.address} onChange={(e) => setLoc({ ...loc, address: e.target.value })} />
            <div>
              <Button type="submit" variant="primary" pending={addLoc.pending} disabled={!loc.name.trim()}>{loc.id ? 'Save location' : 'Add location'}</Button>
              {loc.id ? <Button onClick={() => setLoc({ id: '', name: '', city: '', address: '', headcountCapacity: 20 })}>Cancel</Button> : null}
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}

export default function StructurePage() {
  return (
    <OrgGate permission="org.settings.manage">
      <Structure />
    </OrgGate>
  );
}
