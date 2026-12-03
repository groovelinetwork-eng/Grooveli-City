'use client';

/**
 * Talent discovery in API mode: the backend's discoverable talent with its
 * documented professional fields only. No local match scores are computed and
 * nothing is filled in from demo data. Inviting a person to a vacancy is an
 * explicit, confirmed action (it creates an application on the backend).
 */
import { useState } from 'react';
import { formatNaira, type WorkMode } from '@grooveli/frontend-domain';
import type { TalentProfile, TalentSearch } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, PageHeader } from '@/components/ui/primitives';
import { SelectField, TextField } from '@/components/ui/form';
import { ApiQueryView } from '@/components/integration/states';
import { useAction } from '@/lib/hooks/use-action';
import { useApiTalent, useRecruitmentSource } from '@/lib/recruitment-source';

const PAGE_SIZE = 12;

export function ApiTalentSearch() {
  const rec = useRecruitmentSource();
  const published = rec.jobs.filter((j) => j.status === 'published');
  const [jobId, setJobId] = useState(published[0]?.id ?? '');
  const [draft, setDraft] = useState({ skills: '', location: '', minYears: '', maxSalary: '', workMode: '' });
  const [search, setSearch] = useState<TalentSearch>({ page: 1, pageSize: PAGE_SIZE });
  const talent = useApiTalent(search);
  const invite = useAction((t: TalentProfile) => rec.ops.inviteTalent(t.id, jobId), { success: 'Invited to the vacancy pipeline' });
  const inPipeline = new Set(rec.applications.filter((a) => a.jobId === jobId).map((a) => a.candidateId));
  const apply = () =>
    setSearch({
      page: 1,
      pageSize: PAGE_SIZE,
      ...(draft.skills.trim() ? { skills: draft.skills.trim() } : {}),
      ...(draft.location.trim() ? { location: draft.location.trim() } : {}),
      ...(Number(draft.minYears) > 0 ? { minYears: Number(draft.minYears) } : {}),
      ...(Number(draft.maxSalary) > 0 ? { maxSalary: Number(draft.maxSalary) } : {}),
      ...(draft.workMode ? { workMode: draft.workMode as WorkMode } : {}),
    });
  const page = search.page ?? 1;
  return (
    <>
      <PageHeader title="Candidate sourcing" description="Search discoverable candidates by skills, experience, location and preferences." />
      <div className="stack">
        <p className="small muted">Only candidates who chose to be discoverable appear here. Grooveli shows their professional details only and does not rank or decide for you.</p>
        <Card>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
          >
            <div className="grid-2">
              <TextField label="Skills (comma separated)" value={draft.skills} onChange={(e) => setDraft({ ...draft, skills: e.target.value })} />
              <TextField label="Location" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} />
              <TextField label="Minimum years" type="number" min={0} value={draft.minYears} onChange={(e) => setDraft({ ...draft, minYears: e.target.value })} />
              <TextField label="Maximum expected salary (₦/month)" type="number" min={0} step={10000} value={draft.maxSalary} onChange={(e) => setDraft({ ...draft, maxSalary: e.target.value })} />
              <SelectField label="Work mode" value={draft.workMode} onChange={(e) => setDraft({ ...draft, workMode: e.target.value })} options={[{ value: '', label: 'Any' }, ...['remote', 'hybrid', 'onsite'].map((v) => ({ value: v, label: v }))]} />
              <SelectField label="Invite to vacancy" value={jobId} onChange={(e) => setJobId(e.target.value)} options={[{ value: '', label: 'Choose a published vacancy' }, ...published.map((j) => ({ value: j.id, label: j.title }))]} />
            </div>
            <div>
              <Button type="submit" variant="primary">
                Search
              </Button>
            </div>
          </form>
        </Card>
        <ApiQueryView query={talent} loadingLabel="Searching talent" isEmpty={(p) => p.items.length === 0} empty={{ title: 'No candidates match these filters' }}>
          {(p) => (
            <>
              <p className="small muted">{p.total} candidate{p.total === 1 ? '' : 's'}</p>
              <div className="grid" style={{ ['--min' as string]: '300px' }}>
                {p.items.map((t) => (
                  <Card key={t.id} as="article" title={<div><h2 style={{ fontSize: '1rem' }}>{t.name}</h2><p className="small muted">{[t.headline, t.location].filter(Boolean).join(' · ')}</p></div>}>
                    <p className="small muted">
                      {t.yearsExperience} yrs · expects {formatNaira(t.expectedSalary, { compact: true })}/mo · {t.workModes.join('/') || '—'} · {t.employmentTypes.join('/') || '—'}
                    </p>
                    <div className="row" style={{ marginTop: 6 }}>
                      {t.skills.map((s) => (
                        <Badge key={s.name}>
                          {s.name} {s.level}
                        </Badge>
                      ))}
                    </div>
                    {t.qualifications.length ? <p className="small" style={{ marginTop: 6 }}>Qualifications: {t.qualifications.join(', ')}</p> : null}
                    <div style={{ marginTop: 8 }}>
                      {inPipeline.has(t.id) ? (
                        <Badge tone="success">In pipeline</Badge>
                      ) : rec.can('recruitment.manage') ? (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={!jobId || invite.pending}
                          onClick={() => window.confirm(`Invite ${t.name} to apply? This adds them to the vacancy's pipeline.`) && invite.run(t)}
                        >
                          Invite to vacancy
                        </Button>
                      ) : null}
                    </div>
                  </Card>
                ))}
              </div>
              {p.total > PAGE_SIZE ? (
                <div className="row-between">
                  <Button size="sm" disabled={page <= 1} onClick={() => setSearch({ ...search, page: page - 1 })}>
                    ← Previous
                  </Button>
                  <span className="small muted">
                    Page {page} of {Math.ceil(p.total / PAGE_SIZE)}
                  </span>
                  <Button size="sm" disabled={!p.hasNextPage} onClick={() => setSearch({ ...search, page: page + 1 })}>
                    Next →
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </ApiQueryView>
      </div>
    </>
  );
}
