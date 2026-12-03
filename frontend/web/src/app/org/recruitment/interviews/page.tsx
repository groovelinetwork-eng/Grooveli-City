'use client';

import { useState } from 'react';
import { formatDateTime, type Interview } from '@grooveli/frontend-domain';
import { useRecruitmentSource } from '@/lib/recruitment-source';
import { RecruitmentReady } from '@/components/recruitment/recruitment-state';
import { validateInterviewTime } from '@grooveli/frontend-domain/api';
import { TextField } from '@/components/ui/form';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, MockNotice, PageHeader } from '@/components/ui/primitives';
import { DataTable, Dialog } from '@/components/ui/widgets';
import { TextArea } from '@/components/ui/form';

const CRITERIA = ['Role knowledge', 'Problem solving', 'Communication', 'Values alignment'];

function Interviews() {
  const rec = useRecruitmentSource();
  return (
    <RecruitmentReady rec={rec}>
      <InterviewList rec={rec} />
    </RecruitmentReady>
  );
}

function InterviewList({ rec }: { rec: ReturnType<typeof useRecruitmentSource> }) {
  const api = rec.mode === 'api';
  const interviews = rec.interviews;
  const jobs = rec.jobs;
  const canManage = rec.can('recruitment.manage');
  const [moving, setMoving] = useState<Interview | null>(null);
  const [when, setWhen] = useState({ date: '', time: '10:00' });
  const newAt = `${when.date}T${when.time}:00.000Z`;
  const moveProblem = moving ? validateInterviewTime(newAt, moving.durationMin) : null;
  const [scoring, setScoring] = useState<Interview | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState('');
  const update = useAction((id: string, patch: Partial<Interview>) => rec.ops.updateInterview(id, patch), { success: 'Interview updated' });
  const sorted = [...interviews].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  return (
    <>
      <PageHeader title="Interviews" description="Schedule from the pipeline (🗓️). Record structured scorecards here." />
      <div className="stack">
        {api ? <p className="small muted">Times are shown in your local time. Grooveli doesn&apos;t send calendar invites or create meeting links.</p> : <MockNotice title="Simulated scheduling">No calendar invites or meeting links are created.</MockNotice>}
        <DataTable
          caption="Interviews"
          rows={sorted}
          rowKey={(i) => i.id}
          empty="No interviews scheduled"
          columns={[
            { key: 'c', header: 'Candidate', render: (i) => i.candidateName, sortValue: (i) => i.candidateName },
            { key: 'j', header: 'Vacancy', render: (i) => jobs.find((j) => j.id === i.jobId)?.title ?? '—' },
            { key: 't', header: 'When', render: (i) => formatDateTime(i.scheduledAt), sortValue: (i) => i.scheduledAt },
            { key: 'f', header: 'Format', render: (i) => i.format },
            { key: 'p', header: 'Panel', render: (i) => i.interviewers.join(', ') },
            { key: 's', header: 'Status', render: (i) => <Badge tone={i.status === 'completed' ? 'success' : i.status === 'cancelled' ? 'default' : 'warning'}>{i.status}</Badge> },
            {
              key: 'x',
              header: '',
              render: (i) =>
                canManage && i.status === 'scheduled' ? (
                  <span className="row">
                    <Button size="sm" variant="primary" onClick={() => { setScoring(i); setScores({}); setNotes(''); }}>
                      Scorecard
                    </Button>
                    {api ? (
                      <Button size="sm" onClick={() => { setMoving(i); setWhen({ date: i.scheduledAt.slice(0, 10), time: i.scheduledAt.slice(11, 16) }); }}>
                        Reschedule
                      </Button>
                    ) : null}
                    <Button size="sm" variant="ghost" disabled={update.pending} onClick={() => (!api || window.confirm(`Cancel the interview with ${i.candidateName}?`)) && update.run(i.id, { status: 'cancelled' })}>
                      Cancel
                    </Button>
                  </span>
                ) : i.scorecard.length ? (
                  <span className="small">Avg {(i.scorecard.reduce((a, s) => a + s.score, 0) / i.scorecard.length).toFixed(1)}/5</span>
                ) : null,
            },
          ]}
        />
      </div>
      <Dialog
        open={!!scoring}
        onClose={() => setScoring(null)}
        title={`Scorecard: ${scoring?.candidateName ?? ''}`}
        actions={
          <>
            <Button onClick={() => setScoring(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={Object.keys(scores).length < CRITERIA.length}
              pending={update.pending}
              onClick={async () => {
                if (!scoring) return;
                if (await update.run(scoring.id, { status: 'completed', notes, scorecard: CRITERIA.map((c) => ({ criterion: c, score: scores[c]! })) })) setScoring(null); // input kept on failure
              }}
            >
              Complete interview
            </Button>
          </>
        }
      >
        {CRITERIA.map((c) => (
          <fieldset key={c} className="field">
            <legend>{c}</legend>
            <div className="chips">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="chip">
                  <input type="radio" name={c} checked={scores[c] === n} onChange={() => setScores((s) => ({ ...s, [c]: n }))} />
                  <span>{n}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <TextArea label="Evidence-based notes" value={notes} onChange={(e) => setNotes(e.target.value)} hint="Record what the candidate said or did — avoid personal impressions." />
        {api ? <p className="small muted">Scorecards and notes are visible to your recruitment team only, never to the candidate.</p> : null}
      </Dialog>
      <Dialog
        open={!!moving}
        onClose={() => setMoving(null)}
        title={`Reschedule: ${moving?.candidateName ?? ''}`}
        actions={
          <>
            <Button onClick={() => setMoving(null)}>Cancel</Button>
            <Button variant="primary" disabled={!!moveProblem} pending={update.pending} onClick={async () => { if (moving && (await update.run(moving.id, { scheduledAt: newAt }))) setMoving(null); }}>
              Save new time
            </Button>
          </>
        }
      >
        <div className="grid-2">
          <TextField label="Date" type="date" value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} />
          <TextField label="Time (UTC)" type="time" value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} />
        </div>
        {moveProblem ? <p className="error small" role="alert">{moveProblem}</p> : null}
      </Dialog>
    </>
  );
}

export default function OrgInterviewsPage() {
  return (
    <OrgGate permission="recruitment.view" module="recruitment">
      <Interviews />
    </OrgGate>
  );
}
