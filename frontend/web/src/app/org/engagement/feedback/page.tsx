'use client';

import { useState } from 'react';
import { formatDateTime, type FeedbackItem } from '@grooveli/frontend-domain';
import { config } from '@/lib/config';
import { useHrCan } from '@/lib/hr-source';
import { useEngagementOps, useFeedbackList, type ApiFeedbackItem } from '@/lib/engagement-source';
import { HrReady } from '@/components/hr/hr-state';

const API = config.dataMode === 'api';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, InfoNotice, PageHeader } from '@/components/ui/primitives';
import { Checkbox, SelectField, TextArea } from '@/components/ui/form';

function Feedback() {
  const canManage = useHrCan('engagement.manage');
  // Only engagement managers can list feedback; everyone else just submits.
  const list = useFeedbackList(canManage);
  const items: ApiFeedbackItem[] = list.items;
  const ops = useEngagementOps();
  const [f, setF] = useState({ category: 'idea' as FeedbackItem['category'], body: '', anonymous: true });
  const submit = useAction(() => ops.submitFeedback(f), { success: 'Feedback submitted — thank you' });
  const setStatus = useAction((id: string, s: FeedbackItem['status']) => ops.setFeedbackStatus(id, s), { success: 'Status updated' });
  return (
    <>
      <PageHeader title="Feedback" description="Ideas, concerns, praise and questions from employees." />
      <div className="grid-2">
        <Card title="Share feedback">
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (submit.pending) return;
              if (await submit.run()) setF({ ...f, body: '' }); // text kept on failure
            }}
          >
            <SelectField
              label="Category"
              value={f.category}
              onChange={(e) => setF({ ...f, category: e.target.value as FeedbackItem['category'] })}
              options={['idea', 'concern', 'praise', 'question'].map((c) => ({ value: c, label: c }))}
            />
            <TextArea label="Your feedback" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={1000} />
            <Checkbox label="Submit anonymously" checked={f.anonymous} onChange={(e) => setF({ ...f, anonymous: e.target.checked })} />
            {API ? (
              <InfoNotice>{f.anonymous ? 'Anonymous: your name is not stored with this feedback or shown to the people team.' : 'Named: the people team will see your name.'} This is engagement feedback, separate from performance reviews.</InfoNotice>
            ) : (
              <InfoNotice>Demo: anonymity is a display setting only. Real anonymity guarantees need backend design.</InfoNotice>
            )}
            {submit.error ? <InfoNotice tone="error">{submit.error}</InfoNotice> : null}
            <div>
              <Button type="submit" variant="primary" pending={submit.pending}>
                Submit
              </Button>
            </div>
          </form>
        </Card>
        {canManage ? (
          <HrReady lists={[list]}>
          <div className="stack">
            {items.map((i) => (
              <Card key={i.id} as="article">
                <div className="row-between">
                  <Badge tone="primary">{i.category}</Badge>
                  <span className="small muted">
                    {formatDateTime(i.at)} · {i.anonymous ? 'anonymous' : i.author ? `from ${i.author}` : 'named'}
                  </span>
                </div>
                <p className="small" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>
                  {i.body}
                </p>
                <div className="row" style={{ marginTop: 6 }}>
                  {(['new', 'acknowledged', 'actioned'] as const).map((s) => (
                    <Button key={s} size="sm" variant={i.status === s ? 'primary' : 'ghost'} aria-pressed={i.status === s} disabled={setStatus.pending} onClick={() => setStatus.run(i.id, s)}>
                      {s}
                    </Button>
                  ))}
                </div>
              </Card>
            ))}
            {items.length === 0 ? <p className="small muted">No feedback yet.</p> : null}
          </div>
          </HrReady>
        ) : (
          <Card title="What happens next">
            <p className="small muted">The people team reviews feedback weekly and marks items acknowledged or actioned.</p>
          </Card>
        )}
      </div>
    </>
  );
}

export default function FeedbackPage() {
  return (
    <OrgGate permission="engagement.participate" module="engagement">
      <Feedback />
    </OrgGate>
  );
}
