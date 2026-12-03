'use client';

import { useState } from 'react';
import { ROLE_LABELS, formatDateTime, type OrgMember, type OrgRole } from '@grooveli/frontend-domain';
import { useApiMembers, useOrgSource } from '@/lib/org-source';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, InfoNotice, MockNotice, PageHeader } from '@/components/ui/primitives';
import { ChoiceChips, TextField } from '@/components/ui/form';
import { DataTable, Dialog } from '@/components/ui/widgets';

const ROLES: OrgRole[] = ['org-admin', 'hr-manager', 'recruiter', 'payroll-officer', 'manager', 'employee'];

function Members() {
  const src = useOrgSource();
  const { workspace } = src;
  const api = src.mode === 'api';
  const deptName = (id: string | null | undefined) => (id ? workspace?.departments.find((d) => d.id === id)?.name ?? '—' : '—');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OrgMember['status']>('all');
  const [page, setPage] = useState(1);
  const apiMembers = useApiMembers({ page, pageSize: 25, ...(q.trim() ? { q: q.trim() } : {}), ...(statusFilter !== 'all' ? { status: statusFilter } : {}) }, api);
  const members = api
    ? apiMembers.data?.items ?? []
    : workspace!.members.filter((m) => (statusFilter === 'all' || m.status === statusFilter) && (!q.trim() || `${m.name} ${m.email}`.toLowerCase().includes(q.trim().toLowerCase())));
  const [confirmStatus, setConfirmStatus] = useState<OrgMember | null>(null);
  const [editing, setEditing] = useState<OrgMember | null>(null);
  const [roles, setRoles] = useState<OrgRole[]>([]);
  const [email, setEmail] = useState('');
  const [inviteRoles, setInviteRoles] = useState<OrgRole[]>(['employee']);
  const ops = src.ops;
  const saveRoles = useAction((id: string, r: OrgRole[]) => ops.setMemberRoles(id, r), { success: 'Roles updated' });
  const setStatus = useAction((id: string, st: 'active' | 'suspended') => ops.setMemberStatus(id, st), { success: 'Member updated' });
  // Never claims delivery: the backend does not report email delivery.
  const invite = useAction((e: string, r: OrgRole[]) => ops.invite(e, r), { success: api ? 'Invitation created' : 'Invitation created (no email sent)' });
  const revoke = useAction((id: string) => ops.revokeInvite(id), { success: 'Invitation revoked' });

  return (
    <>
      <PageHeader title="Members & roles" description="Invite colleagues, assign roles and recruitment responsibilities." />
      <div className="stack">
        {api ? null : <MockNotice title="Simulated invitations">Invitations are recorded locally; no email is sent and no one can accept them yet.</MockNotice>}
        <Card title="Members">
          <div className="row" style={{ marginBottom: 10 }}>
            <TextField label="Search members" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Name or email" />
            <ChoiceChips<'all' | OrgMember['status']> legend="Status" value={statusFilter} onChange={(v) => { setStatusFilter(v as 'all' | OrgMember['status']); setPage(1); }} options={(['all', 'active', 'invited', 'suspended'] as const).map((v) => ({ value: v, label: v }))} />
          </div>
          {api && apiMembers.isError ? <InfoNotice tone="error">{apiMembers.error instanceof Error ? apiMembers.error.message : 'Members could not be loaded.'}</InfoNotice> : null}
          <DataTable
            caption="Organisation members"
            rows={members}
            rowKey={(m) => m.id}
            columns={[
              { key: 'name', header: 'Name', render: (m) => <span>{m.name}<br /><span className="small muted">{m.email}</span></span>, sortValue: (m) => m.name },
              { key: 'roles', header: 'Roles', render: (m) => <span className="row">{m.roles.map((r) => <Badge key={r} tone="primary">{ROLE_LABELS[r]}</Badge>)}</span> },
              { key: 'dept', header: 'Department', render: (m) => deptName(m.departmentId) },
              { key: 'rec', header: 'Recruits for', render: (m) => (m.recruitingFor.length ? m.recruitingFor.map(deptName).join(', ') : '—') },
              { key: 'status', header: 'Status', render: (m) => <Badge tone={m.status === 'active' ? 'success' : 'warning'}>{m.status}</Badge> },
              {
                key: 'actions',
                header: 'Actions',
                render: (m) => (
                  <span className="row">
                    <Button size="sm" onClick={() => { setEditing(m); setRoles(m.roles); }}>Edit roles</Button>
                    <Button size="sm" variant="ghost" disabled={setStatus.pending} onClick={() => setConfirmStatus(m)}>
                      {m.status === 'active' ? 'Suspend' : 'Reactivate'}
                    </Button>
                  </span>
                ),
              },
            ]}
          />
          {api && apiMembers.data && apiMembers.data.total > 25 ? (
            <div className="row-between" style={{ marginTop: 10 }}>
              <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</Button>
              <span className="small muted">Page {page} of {Math.ceil(apiMembers.data.total / 25)}</span>
              <Button size="sm" disabled={!apiMembers.data.hasNextPage} onClick={() => setPage(page + 1)}>Next →</Button>
            </div>
          ) : null}
        </Card>
        <Card title="Invite a team member">
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (invite.pending || inviteRoles.length === 0) return;
              if (await invite.run(email.trim().toLowerCase(), inviteRoles)) setEmail(''); // keep the input if it failed
            }}
          >
            <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <ChoiceChips<OrgRole> legend="Roles" multiple value={inviteRoles} onChange={(v) => setInviteRoles(v as OrgRole[])} options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
            <div>
              <Button type="submit" variant="primary" pending={invite.pending} disabled={inviteRoles.length === 0}>Send invitation</Button>
            </div>
          </form>
        </Card>
        <Card title="Invitations">
          <DataTable
            caption="Invitations"
            rows={workspace!.invitations}
            rowKey={(i) => i.id}
            empty="No invitations"
            columns={[
              { key: 'email', header: 'Email', render: (i) => i.email },
              { key: 'roles', header: 'Roles', render: (i) => i.roles.map((r) => ROLE_LABELS[r]).join(', ') },
              { key: 'sent', header: 'Sent', render: (i) => formatDateTime(i.sentAt) },
              { key: 'status', header: 'Status', render: (i) => <Badge tone={i.status === 'pending' ? 'warning' : 'default'}>{i.status}</Badge> },
              { key: 'a', header: '', render: (i) => (i.status === 'pending' ? <Button size="sm" variant="danger" disabled={revoke.pending} onClick={() => window.confirm(`Revoke the invitation for ${i.email}?`) && revoke.run(i.id)}>Revoke</Button> : null) },
            ]}
          />
        </Card>
      </div>
      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`Roles for ${editing?.name ?? ''}`}
        actions={
          <>
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              variant="primary"
              pending={saveRoles.pending}
              disabled={roles.length === 0}
              onClick={async () => {
                if (editing && (await saveRoles.run(editing.id, roles))) setEditing(null); // stays open on failure
              }}
            >
              Save roles
            </Button>
          </>
        }
      >
        <ChoiceChips<OrgRole> legend="Roles" multiple value={roles} onChange={(v) => setRoles(v as OrgRole[])} options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
        <p className="small muted">The organisation must always keep at least one active admin.</p>
      </Dialog>
      <Dialog
        open={!!confirmStatus}
        onClose={() => setConfirmStatus(null)}
        title={confirmStatus?.status === 'active' ? `Suspend ${confirmStatus.name}?` : `Reactivate ${confirmStatus?.name ?? ''}?`}
        actions={
          <>
            <Button onClick={() => setConfirmStatus(null)}>Cancel</Button>
            <Button
              variant={confirmStatus?.status === 'active' ? 'danger' : 'primary'}
              pending={setStatus.pending}
              onClick={async () => {
                if (confirmStatus && (await setStatus.run(confirmStatus.id, confirmStatus.status === 'active' ? 'suspended' : 'active'))) setConfirmStatus(null);
              }}
            >
              {confirmStatus?.status === 'active' ? 'Suspend' : 'Reactivate'}
            </Button>
          </>
        }
      >
        <p>{confirmStatus?.status === 'active' ? 'They lose access to this organisation until reactivated.' : 'They regain access with their current roles.'}</p>
      </Dialog>
    </>
  );
}

export default function MembersPage() {
  return (
    <OrgGate permission="org.members.manage">
      <Members />
    </OrgGate>
  );
}
