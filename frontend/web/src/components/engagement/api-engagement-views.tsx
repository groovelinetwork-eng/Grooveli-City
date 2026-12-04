'use client';

/**
 * API-mode engagement and analytics views whose data differs from the demo
 * model: surveys (own participation state, aggregate-only results), culture
 * initiatives, workforce analytics, the engagement summary and the
 * self-service card. No scores, sentiment or trends are invented here.
 */
import Link from 'next/link';
import { useState } from 'react';
import { formatDate, formatDateTime, toCsv, type CultureInitiative } from '@grooveli/frontend-domain';
import { isPayrollMetric, MIN_ANONYMOUS_RESPONSES, newEngagementId, SURVEY_SCALE, type ApiSurvey, type SurveyAnswers, type SurveyInput } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, EmptyState, InfoNotice, PageHeader, ProgressBar, Stat } from '@/components/ui/primitives';
import { Checkbox, SelectField, TextArea, TextField } from '@/components/ui/form';
import { BarChart, DataTable, Dialog } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { HrReady } from '@/components/hr/hr-state';
import { downloadCsv } from '@/lib/store/org-hooks';
import { useAction } from '@/lib/hooks/use-action';
import { useHrCan } from '@/lib/hr-source';
import { useActivities, useAnnouncements, useApiSurveys, useApiWorkforce, useEngagementOps, useInitiatives, useRecognitionWall } from '@/lib/engagement-source';

const today = () => new Date().toISOString().slice(0, 10);

// ── surveys ───────────────────────────────────────────────────────────────
function TakeSurvey({ survey, onDone }: { survey: ApiSurvey; onDone: (msg: string) => void }) {
  const ops = useEngagementOps();
  const [answers, setAnswers] = useState<SurveyAnswers>({});
  const submit = useAction(() => ops.respondToSurvey!(survey, answers));
  const complete = survey.questions.filter((q) => q.kind === 'scale').every((q) => typeof answers[q.id] === 'number');
  return (
    <div className="stack">
      {survey.anonymous ? <InfoNotice>This survey is anonymous: results show no names, and they stay hidden until {MIN_ANONYMOUS_RESPONSES} people have answered.</InfoNotice> : <InfoNotice>This survey is not anonymous: the people team can see that you answered.</InfoNotice>}
      {survey.questions.map((q) =>
        q.kind === 'scale' ? (
          <fieldset key={q.id} className="field">
            <legend>{q.text}</legend>
            <div className="chips">
              {Array.from({ length: SURVEY_SCALE.max - SURVEY_SCALE.min + 1 }, (_, i) => i + SURVEY_SCALE.min).map((n) => (
                <label key={n} className="chip">
                  <input type="radio" name={q.id} checked={answers[q.id] === n} onChange={() => setAnswers((a) => ({ ...a, [q.id]: n }))} />
                  <span style={{ minWidth: 36, justifyContent: 'center' }}>{n}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <TextArea key={q.id} label={q.text} value={(answers[q.id] as string) ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} maxLength={2000} />
        ),
      )}
      {submit.error ? <InfoNotice tone="error">{submit.error}</InfoNotice> : null}
      <div>
        <Button
          variant="primary"
          disabled={!complete}
          pending={submit.pending}
          onClick={async () => {
            if (submit.pending) return;
            const r = await submit.run(); // answers are kept if this fails
            if (r) onDone(r === 'already-answered' ? 'You had already answered this survey.' : 'Thanks — your response was recorded.');
          }}
        >
          Submit response
        </Button>
      </div>
    </div>
  );
}

function SurveyResults({ survey }: { survey: ApiSurvey }) {
  if (!survey.results) {
    return <EmptyState title={survey.anonymous ? `Results appear once ${MIN_ANONYMOUS_RESPONSES} people have answered` : 'No results yet'} />;
  }
  return (
    <div className="stack">
      <p className="small muted">{survey.results.responseCount} responses · aggregate results only{survey.anonymous ? ' · anonymous survey' : ''}</p>
      {survey.questions.map((q) => {
        const r = survey.results!.questions.find((x) => x.questionId === q.id);
        if (!r) return null;
        return (
          <div key={q.id}>
            <h3>{q.text}</h3>
            {q.kind === 'scale' ? (
              <>
                <p className="small muted">Average {r.average === null ? '—' : r.average.toFixed(1)} (scale {SURVEY_SCALE.min}–{SURVEY_SCALE.max})</p>
                {r.distribution ? <BarChart title={q.text} data={Object.entries(r.distribution).sort(([a], [b]) => Number(a) - Number(b)).map(([label, value]) => ({ label, value }))} /> : null}
              </>
            ) : (
              <ul className="small" style={{ paddingLeft: 20 }}>
                {r.textAnswers?.length ? r.textAnswers.map((t, i) => <li key={i}>{t}</li>) : <li className="muted">No comments</li>}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

const toQuestions = (text: string): SurveyInput['questions'] =>
  text
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t, i) => ({ id: `q${i + 1}`, text: t, kind: /1\s*[–-]\s*5/.test(t) ? 'scale' : 'text' }));

export function ApiSurveysPage() {
  const list = useApiSurveys();
  const canManage = useHrCan('engagement.manage');
  const ops = useEngagementOps();
  const [taking, setTaking] = useState<ApiSurvey | null>(null);
  const [viewing, setViewing] = useState<ApiSurvey | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: '', anonymous: true, open: true, questions: 'How satisfied are you with your work this month? (1–5)\nWhat should we improve?', closesOn: '' });
  const save = useAction((x: { id: string; input: SurveyInput }) => ops.saveSurvey!(x.id, x.input), { success: 'Survey saved' });
  const transition = (s: ApiSurvey, status: ApiSurvey['status']) => {
    if (!window.confirm(status === 'open' ? `Open "${s.title}" to employees?` : `Close "${s.title}"? No more answers will be accepted.`)) return;
    void save.run({ id: s.id, input: { title: s.title, status, anonymous: s.anonymous, questions: s.questions, closesOn: s.closesOn } });
  };
  return (
    <>
      <PageHeader title="Engagement surveys" description="Pulse and engagement surveys with aggregated results." actions={canManage ? <Button variant="primary" onClick={() => setCreating(true)}>New survey</Button> : null} />
      {notice ? <InfoNotice>{notice}</InfoNotice> : null}
      {save.error ? <InfoNotice tone="error">{save.error}</InfoNotice> : null}
      <HrReady lists={[list]}>
        {list.items.length === 0 ? (
          <EmptyState title="No surveys" />
        ) : (
          <div className="grid" style={{ ['--min' as string]: '300px' }}>
            {list.items.map((s) => (
              <Card key={s.id} as="article" title={<h2 style={{ fontSize: '1.05rem' }}>{s.title}</h2>} actions={<Badge tone={s.status === 'open' ? 'success' : 'default'}>{s.status}</Badge>}>
                <p className="small muted">
                  {s.questions.length} questions · closes {formatDate(s.closesOn)}
                  {s.anonymous ? ' · anonymous' : ''}
                  {s.results ? ` · ${s.results.responseCount} responses` : ''}
                </p>
                <div className="row" style={{ marginTop: 8 }}>
                  {s.respondedByMe ? <Badge tone="success">You answered</Badge> : s.status === 'open' && s.closesOn >= today() ? (
                    <Button size="sm" variant="primary" onClick={() => setTaking(s)}>
                      Take survey
                    </Button>
                  ) : null}
                  {canManage ? (
                    <>
                      <Button size="sm" onClick={() => setViewing(s)}>
                        Results
                      </Button>
                      {s.status !== 'closed' ? (
                        <Button size="sm" variant="ghost" disabled={save.pending} onClick={() => transition(s, s.status === 'draft' ? 'open' : 'closed')}>
                          {s.status === 'draft' ? 'Open' : 'Close'}
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        )}
      </HrReady>
      <Dialog open={!!taking} onClose={() => setTaking(null)} title={taking?.title ?? ''}>
        {taking ? (
          <TakeSurvey
            survey={taking}
            onDone={(m) => {
              setTaking(null);
              setNotice(m);
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={!!viewing} onClose={() => setViewing(null)} title={`Results: ${viewing?.title ?? ''}`}>
        {viewing ? <SurveyResults survey={list.items.find((s) => s.id === viewing.id) ?? viewing} /> : null}
      </Dialog>
      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New survey"
        actions={
          <>
            <Button onClick={() => setCreating(false)}>Cancel</Button>
            <Button
              variant="primary"
              pending={save.pending}
              onClick={async () => {
                if (save.pending) return;
                const ok = await save.run({ id: newEngagementId('svy'), input: { title: draft.title, status: draft.open ? 'open' : 'draft', anonymous: draft.anonymous, questions: toQuestions(draft.questions), closesOn: draft.closesOn } });
                if (ok) setCreating(false);
              }}
            >
              {draft.open ? 'Create & open' : 'Save as draft'}
            </Button>
          </>
        }
      >
        <TextField label="Title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        <TextArea label="Questions (one per line; include “1–5” for a rating question)" value={draft.questions} onChange={(e) => setDraft({ ...draft, questions: e.target.value })} rows={5} />
        <p className="small muted">Detected: {toQuestions(draft.questions).map((q) => q.kind).join(', ') || 'no questions'}. Questions can&apos;t change once people have answered.</p>
        <TextField label="Closes on" type="date" value={draft.closesOn} onChange={(e) => setDraft({ ...draft, closesOn: e.target.value })} />
        <Checkbox label="Anonymous (results show no names; hidden until 5 answers)" checked={draft.anonymous} onChange={(e) => setDraft({ ...draft, anonymous: e.target.checked })} />
        <Checkbox label="Open to employees now" checked={draft.open} onChange={(e) => setDraft({ ...draft, open: e.target.checked })} />
        {save.error ? <InfoNotice tone="error">{save.error}</InfoNotice> : null}
      </Dialog>
    </>
  );
}

// ── culture initiatives ───────────────────────────────────────────────────
export function ApiCulturePage() {
  const list = useInitiatives();
  const ops = useEngagementOps();
  const [f, setF] = useState({ title: '', owner: '' });
  const save = useAction((i: CultureInitiative) => ops.saveInitiative(i), { success: 'Initiative saved' });
  return (
    <>
      <PageHeader title="Culture initiatives" description="Plan and track culture and engagement initiatives." />
      <div className="stack">
        <p className="small muted">Progress is what initiative owners record; Grooveli doesn&apos;t estimate it.</p>
        {save.error ? <InfoNotice tone="error">{save.error}</InfoNotice> : null}
        <HrReady lists={[list]}>
          <Card title="Culture initiatives">
            {list.items.length === 0 ? <EmptyState title="No initiatives yet" /> : null}
            <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
              {list.items.map((i) => (
                <li key={i.id} className="stack" style={{ ['--gap' as string]: '4px' }}>
                  <div className="row-between">
                    <strong>{i.title}</strong>
                    <span className="row">
                      <Badge tone={i.status === 'done' ? 'success' : i.status === 'active' ? 'primary' : 'default'}>{i.status}</Badge>
                      <span className="small muted">{i.owner}</span>
                    </span>
                  </div>
                  <ProgressBar value={i.progress} label={`${i.title} progress`} />
                  <div className="row">
                    <SelectField
                      label="Progress"
                      value={String(i.progress)}
                      disabled={save.pending}
                      onChange={(e) => void save.run({ ...i, progress: Number(e.target.value) })}
                      options={Array.from({ length: 11 }, (_, n) => n * 10).concat(i.progress % 10 ? [i.progress] : []).sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n}%` }))}
                    />
                    <SelectField
                      label="Status"
                      value={i.status}
                      disabled={save.pending}
                      onChange={(e) => (e.target.value !== 'done' || window.confirm(`Mark "${i.title}" as done?`)) && void save.run({ ...i, status: e.target.value as CultureInitiative['status'] })}
                      options={['planned', 'active', 'done'].map((s) => ({ value: s, label: s }))}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <form
              className="row"
              style={{ alignItems: 'flex-end', marginTop: 12 }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (!f.title.trim() || save.pending) return;
                if (await save.run({ id: newEngagementId('ini'), organizationId: '', title: f.title, owner: f.owner || 'People team', progress: 0, status: 'planned' })) setF({ title: '', owner: '' });
              }}
            >
              <TextField label="New initiative" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
              <TextField label="Owner" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} />
              <Button type="submit" variant="primary" disabled={!f.title.trim()} pending={save.pending}>
                Add
              </Button>
            </form>
          </Card>
        </HrReady>
      </div>
    </>
  );
}

// ── workforce analytics ───────────────────────────────────────────────────
export function ApiAnalyticsPage() {
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const metrics = useApiWorkforce(range);
  const canPay = useHrCan('payroll.view');
  return (
    <>
      <PageHeader title="Workforce intelligence" description="Headcount, movement, attendance, leave and performance from your organisation's records." />
      <div className="stack">
        <p className="small muted">Aggregates calculated by Grooveli. Groups smaller than 5 people are hidden to protect privacy. Pay figures appear only for people with payroll access.</p>
        <div className="row">
          <TextField label="From" type="date" value={range.from ?? ''} onChange={(e) => setRange({ ...range, from: e.target.value || undefined })} />
          <TextField label="To" type="date" value={range.to ?? ''} onChange={(e) => setRange({ ...range, to: e.target.value || undefined })} />
        </div>
        <ApiQueryView query={metrics} loadingLabel="Loading workforce metrics" isEmpty={(m) => m.length === 0} empty={{ title: 'No workforce data yet' }}>
          {(all) => {
            // Pay data needs payroll access even when the backend includes it for analytics viewers.
            const shown = all.filter((m) => canPay || !isPayrollMetric(m.key));
            const singles = shown.filter((m) => m.series.length === 1);
            const series = shown.filter((m) => m.series.length !== 1);
            return (
              <>
                <div className="row-between">
                  <div className="grid" style={{ ['--min' as string]: '150px', flex: 1 }}>
                    {singles.map((m) => (
                      <Stat key={m.key} label={m.label} value={m.series[0]!.value} />
                    ))}
                  </div>
                  <Button onClick={() => downloadCsv('workforce-metrics.csv', toCsv(shown.flatMap((m) => m.series.map((s) => ({ metric: m.label, group: s.label, value: s.value })))))}>Export CSV</Button>
                </div>
                <div className="grid-2">
                  {series.map((m) => (
                    <Card key={m.key} title={m.label}>
                      {m.series.length ? (
                        <>
                          <BarChart title={m.label} data={m.series.map((s) => ({ label: s.label, value: s.value }))} />
                          <details>
                            <summary className="small" style={{ cursor: 'pointer' }}>
                              Table view
                            </summary>
                            <DataTable caption={m.label} rows={m.series} rowKey={(s) => s.label} columns={[{ key: 'l', header: 'Group', render: (s) => s.label }, { key: 'v', header: 'Value', numeric: true, render: (s) => s.value }]} />
                          </details>
                        </>
                      ) : (
                        <p className="small muted">No data for this period (or every group is under 5 people).</p>
                      )}
                    </Card>
                  ))}
                </div>
              </>
            );
          }}
        </ApiQueryView>
      </div>
    </>
  );
}

// ── engagement summary (dashboard) and self-service card ─────────────────
export function EngagementSummary() {
  const surveys = useApiSurveys();
  const activities = useActivities();
  const initiatives = useInitiatives();
  const recognition = useRecognitionWall();
  const n = (l: { query?: { status: string }; complete: boolean }, v: number) => (l.query?.status === 'success' && l.complete ? v : '—');
  return (
    <div className="grid" style={{ ['--min' as string]: '150px', marginBottom: 16 }}>
      <Stat label="Open surveys" value={n(surveys, surveys.items.filter((s) => s.status === 'open').length)} />
      <Stat label="Awaiting your answer" value={n(surveys, surveys.items.filter((s) => s.status === 'open' && !s.respondedByMe && s.closesOn >= today()).length)} />
      <Stat label="Upcoming activities" value={n(activities, activities.items.filter((a) => a.date >= today()).length)} />
      <Stat label="Active initiatives" value={n(initiatives, initiatives.items.filter((i) => i.status === 'active').length)} />
      <Stat label="Recognitions shared" value={n(recognition, recognition.items.length)} />
    </div>
  );
}

export function EngagementSelfCard({ employeeId }: { employeeId: string }) {
  const announcements = useAnnouncements();
  const recognition = useRecognitionWall();
  const surveys = useApiSurveys();
  if (announcements.query?.status !== 'success') return null; // hidden when engagement isn't available (e.g. not in the plan)
  const latest = [...announcements.items].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.publishedAt.localeCompare(a.publishedAt)).slice(0, 3);
  const received = recognition.items.filter((r) => r.toEmployeeId === employeeId).length;
  const awaiting = surveys.items.filter((s) => s.status === 'open' && !s.respondedByMe && s.closesOn >= today()).length;
  return (
    <Card title="News & recognition">
      <ul className="small" style={{ paddingLeft: 20 }}>
        {latest.length ? latest.map((a) => (
          <li key={a.id}>
            <strong>{a.title}</strong> — <span style={{ whiteSpace: 'pre-wrap' }}>{a.body}</span> <span className="muted">({formatDateTime(a.publishedAt)})</span>
          </li>
        )) : <li className="muted">No announcements.</li>}
      </ul>
      <p className="small" style={{ marginTop: 8 }}>
        {recognition.query?.status === 'success' ? <>🙌 {received} recognition{received === 1 ? '' : 's'} received · </> : null}
        {surveys.query?.status === 'success' && awaiting ? <><Link href="/org/engagement/surveys">{awaiting} survey{awaiting === 1 ? '' : 's'} awaiting you</Link> · </> : null}
        <Link href="/org/engagement/activities">Team activities</Link>
      </p>
    </Card>
  );
}
