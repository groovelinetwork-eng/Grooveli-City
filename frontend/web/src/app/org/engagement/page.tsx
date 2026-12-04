'use client';

import { useState } from 'react';
import { formatDateTime, type Announcement } from '@grooveli/frontend-domain';
import { usePersona } from '@/lib/store/selectors';
import { config } from '@/lib/config';
import { nameOf, useHrCan, useHrRefs } from '@/lib/hr-source';
import { useAnnouncements, useEngagementOps } from '@/lib/engagement-source';
import { HrReady } from '@/components/hr/hr-state';
import { EngagementSummary } from '@/components/engagement/api-engagement-views';

const API = config.dataMode === 'api';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, EmptyState, InfoNotice, PageHeader } from '@/components/ui/primitives';
import { Checkbox, SelectField, TextArea, TextField } from '@/components/ui/form';

function Announcements() {
  const announcements = useAnnouncements();
  return (
    <>
      {API ? <EngagementSummary /> : null}
      <HrReady lists={[announcements]}>
        <AnnouncementBoard list={announcements.items} />
      </HrReady>
    </>
  );
}

function AnnouncementBoard({ list }: { list: Announcement[] }) {
  const persona = usePersona();
  const deps = useHrRefs().departments;
  const deptName = nameOf(deps);
  const canManage = useHrCan('engagement.manage');
  const ops = useEngagementOps();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [f, setF] = useState({ title: '', body: '', audience: 'all' as Announcement['audience'], departmentId: '', pinned: false });
  const input = { title: f.title, body: f.body, audience: f.audience, ...(f.audience === 'department' ? { departmentId: f.departmentId } : {}), pinned: f.pinned };
  const publish = useAction(() => (editingId && ops.updateAnnouncement ? ops.updateAnnouncement(editingId, input) : ops.publishAnnouncement(input, persona?.displayName ?? 'Admin')), {
    success: f.audience === 'public-hq' ? 'Published — visible on the public company page and virtual HQ' : API ? 'Announcement published' : 'Announcement published (no emails sent)',
  });
  const remove = useAction((id: string) => ops.deleteAnnouncement(id), { success: 'Announcement removed' });
  const sorted = [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.publishedAt.localeCompare(a.publishedAt));
  return (
    <>
      <PageHeader title="Announcements & communication" description="Share news with everyone, a department, or publicly on your virtual HQ." />
      <div className="grid-2">
        <div className="stack">
          {sorted.length === 0 ? <EmptyState title="No announcements" /> : null}
          {sorted.map((a) => (
            <Card key={a.id} as="article" title={<h2 style={{ fontSize: '1.05rem' }}>{a.pinned ? '📌 ' : ''}{a.title}</h2>} actions={<Badge tone={a.audience === 'public-hq' ? 'primary' : 'default'}>{a.audience === 'department' ? deptName(a.departmentId) : a.audience}</Badge>}>
              <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</p>
              <div className="row-between" style={{ marginTop: 8 }}>
                <span className="small muted">
                  {a.author} · {formatDateTime(a.publishedAt)}
                </span>
                {canManage ? (
                  <span className="row">
                    {API ? (
                      <Button size="sm" variant="ghost" onClick={() => { setEditingId(a.id); setF({ title: a.title, body: a.body, audience: a.audience, departmentId: a.departmentId ?? '', pinned: a.pinned }); }}>
                        Edit
                      </Button>
                    ) : null}
                    <Button size="sm" variant="ghost" disabled={remove.pending} onClick={() => (!API || window.confirm(`Delete "${a.title}"?`)) && remove.run(a.id)}>
                      Delete
                    </Button>
                  </span>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
        {canManage ? (
          <Card title="New announcement">
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                if (publish.pending) return;
                if (API && !window.confirm(f.audience === 'public-hq' ? 'Publish publicly? Anyone viewing your company page or virtual HQ will see it.' : f.audience === 'department' ? `Publish to ${deptName(f.departmentId)}?` : 'Publish to everyone in the organisation?')) return;
                if (await publish.run()) {
                  setF({ title: '', body: '', audience: 'all', departmentId: '', pinned: false });
                  setEditingId(null);
                }
              }}
            >
              <TextField label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={140} />
              <TextArea label="Message" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={1000} />
              <SelectField
                label="Audience"
                value={f.audience}
                onChange={(e) => setF({ ...f, audience: e.target.value as Announcement['audience'] })}
                options={[
                  { value: 'all', label: 'All employees' },
                  { value: 'department', label: 'One department' },
                  { value: 'public-hq', label: 'Public (company page & virtual HQ)' },
                ]}
              />
              {f.audience === 'department' ? <SelectField label="Department" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })} options={deps.map((d) => ({ value: d.id, label: d.name }))} /> : null}
              {f.audience === 'public-hq' ? <InfoNotice>Public announcements are visible to anyone, including candidates exploring your HQ. Don&apos;t include private information.</InfoNotice> : null}
              <Checkbox label="Pin to top" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} />
              <div>
                <Button type="submit" variant="primary" pending={publish.pending}>
                  {editingId ? 'Save changes' : 'Publish'}
                </Button>
                {editingId ? <Button onClick={() => { setEditingId(null); setF({ title: '', body: '', audience: 'all', departmentId: '', pinned: false }); }}>Cancel</Button> : null}
                {publish.error ? <InfoNotice tone="error">{publish.error}</InfoNotice> : null}
              </div>
            </form>
          </Card>
        ) : null}
      </div>
    </>
  );
}

export default function EngagementPage() {
  return (
    <OrgGate permission="engagement.participate" module="engagement">
      <Announcements />
    </OrgGate>
  );
}
