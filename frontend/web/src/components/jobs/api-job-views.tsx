'use client';

/**
 * API-mode job and company discovery (Step 3A). Same layouts and components as
 * the mock pages (JobCard, JobFilters, OrgLogo, Card, Badge, Tabs); data comes
 * from the backend through feature hooks. Loading/empty/error/unavailable
 * states use ApiQueryView. Nothing is invented: fields the API does not
 * return (e.g. salary on public vacancy summaries) are not shown.
 */
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatDate, getDistrict, type DistrictId, type Job, type MatchResult, type OrganizationPublicProfile } from '@grooveli/frontend-domain';
import type { JobSearch, OrganizationSearch } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, EmptyState, InfoNotice, LinkButton, PageHeader } from '@/components/ui/primitives';
import { OrgLogo } from '@/components/ui/avatar';
import { SelectField, TextField } from '@/components/ui/form';
import { Tabs } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { EnterCityButton } from '@/components/enter-city-button';
import { EMPTY_FILTERS, FitBadge, JobCard, JobFilters, salaryRange, type JobFilterState } from './job-components';
import { useEvents, useOrganizations, usePublicHq, usePublicJob, usePublicJobs, usePublicOrganization } from '@/lib/api/hooks';
import { useOptionalAuth } from '@/lib/auth/api-auth';
import { useJobMatch, useJobMatches, useSavedJobIds, useToggleSavedJob } from '@/lib/api/candidate-hooks';
import { ApplyAction } from '@/components/applications/api-application-views';
import { DISTRICTS } from '@grooveli/frontend-domain';

const PAGE_SIZE = 12;

/** Organisation lookup for job cards (the public directory is small; unknown ids fall back to the id). */
export function useOrgDirectory(): Map<string, OrganizationPublicProfile> {
  const orgs = useOrganizations({ pageSize: 100 });
  return useMemo(() => new Map((orgs.data?.items ?? []).map((o) => [o.id, o])), [orgs.data]);
}

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** UI filters → documented GET /jobs query (sortable: postedOn, salaryMax). */
export function toJobSearch(f: JobFilterState, page: number): JobSearch {
  return {
    page,
    pageSize: PAGE_SIZE,
    q: f.q.trim() || undefined,
    district: f.district || undefined,
    workMode: f.workMode || undefined,
    employmentType: f.type || undefined,
    level: f.level || undefined,
    minSalary: f.minSalary > 0 ? f.minSalary : undefined,
    sort: f.sort === 'salary' ? '-salaryMax' : '-postedOn',
  };
}

function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="row" aria-label="Pagination" style={{ justifyContent: 'center' }}>
      <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ← Previous
      </Button>
      <span className="small muted" aria-live="polite">
        Page {page} of {pages}
      </span>
      <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next →
      </Button>
    </nav>
  );
}

/** Save toggle for signed-in users (server-confirmed, never retried). */
function useSaveToggle() {
  const auth = useOptionalAuth();
  const signedIn = !!auth?.session;
  const saved = useSavedJobIds();
  const toggle = useToggleSavedJob();
  return {
    enabled: signedIn,
    isSaved: (id: string) => !!saved.data?.includes(id),
    count: saved.data?.length ?? 0,
    toggle: (id: string) => {
      if (toggle.isPending) return;
      toggle.mutate({ jobId: id, save: !saved.data?.includes(id) });
    },
    error: toggle.isError ? 'Saving failed. Please try again.' : null,
    savedQuery: saved,
  };
}

/** Search + filters + pagination over GET /jobs. */
export function ApiJobListing({ initialDistrict, detailHref, saveable }: { initialDistrict?: DistrictId | null; detailHref: (id: string) => string; saveable?: boolean }) {
  const [filters, setFilters] = useState<JobFilterState>({ ...EMPTY_FILTERS, district: initialDistrict ?? '' });
  const [page, setPage] = useState(1);
  const debounced = useDebounced(filters);
  const jobs = usePublicJobs(toJobSearch(debounced, page));
  const orgMap = useOrgDirectory();
  const save = useSaveToggle();
  return (
    <div className="stack" style={{ ['--gap' as string]: '16px' }}>
      <JobFilters
        value={filters}
        onChange={(f) => {
          setFilters(f.sort === 'match' ? { ...f, sort: 'recent' } : f);
          setPage(1);
        }}
      />
      {save.error ? <InfoNotice tone="error">{save.error}</InfoNotice> : null}
      <ApiQueryView query={jobs} isEmpty={(d) => d.items.length === 0} empty={{ title: 'No jobs match these filters', body: 'Try removing a filter or broadening your keywords.' }} loadingLabel="Loading jobs">
        {(d) => (
          <div className="stack" style={{ ['--gap' as string]: '16px' }}>
            <p className="small muted" role="status" aria-live="polite">
              {d.total} {d.total === 1 ? 'opportunity' : 'opportunities'}
            </p>
            <div className="grid" style={{ ['--min' as string]: '320px' }}>
              {d.items.map((j) => (
                <JobCard
                  key={j.id}
                  job={j}
                  org={orgMap.get(j.organizationId)}
                  href={detailHref(j.id)}
                  saved={saveable && save.enabled ? save.isSaved(j.id) : undefined}
                  onToggleSave={saveable && save.enabled ? () => save.toggle(j.id) : undefined}
                />
              ))}
            </div>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </div>
        )}
      </ApiQueryView>
    </div>
  );
}

function JobBody({ job, org }: { job: Job; org?: OrganizationPublicProfile }) {
  return (
    <div className="grid-2">
      <Card title="About the role">
        <p>{job.description}</p>
        <h3 style={{ marginTop: 16 }}>Responsibilities</h3>
        <ul style={{ paddingLeft: 20 }}>
          {job.responsibilities.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </Card>
      <Card title="Requirements">
        <dl className="stack" style={{ ['--gap' as string]: '8px' }}>
          <div>
            <dt className="small muted">Skills</dt>
            <dd className="row">{job.skills.map((s) => <Badge key={s}>{s}</Badge>)}</dd>
          </div>
          <div>
            <dt className="small muted">Experience</dt>
            <dd>{job.minYears}+ years</dd>
          </div>
          <div>
            <dt className="small muted">Mandatory qualifications</dt>
            <dd>{job.requiredQualifications.length ? job.requiredQualifications.join(', ') : 'None'}</dd>
          </div>
          <div>
            <dt className="small muted">District</dt>
            <dd>{getDistrict(job.district).name}</dd>
          </div>
          <div>
            <dt className="small muted">Posted / closes</dt>
            <dd>
              {formatDate(job.postedOn)} · {formatDate(job.closesOn)}
            </dd>
          </div>
          {org ? (
            <div>
              <dt className="small muted">Company</dt>
              <dd>
                <Link href={`/companies/${org.id}`}>{org.name}</Link>
              </dd>
            </div>
          ) : null}
        </dl>
      </Card>
    </div>
  );
}

function JobHeader({ job, org, actions }: { job: Job; org?: OrganizationPublicProfile; actions: ReactNode }) {
  return (
    <header className="row-between">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        {org ? <OrgLogo glyph={org.logoGlyph} color={org.logoColor} name={org.name} size={56} /> : null}
        <div>
          <h1>{job.title}</h1>
          <p className="muted">
            {org ? <Link href={`/companies/${org.id}`}>{org.name}</Link> : null} · {job.department} · {job.location}
          </p>
          <div className="row" style={{ marginTop: 8 }}>
            <Badge>{job.workMode}</Badge>
            <Badge>{job.employmentType}</Badge>
            <Badge>{job.level}</Badge>
            <Badge tone="primary">{salaryRange(job)}</Badge>
          </div>
        </div>
      </div>
      <div className="row">{actions}</div>
    </header>
  );
}

const jobNotFound = (
  <EmptyState title="This job isn't available" action={<LinkButton href="/opportunities">Browse open roles</LinkButton>}>
    It may have closed or never existed.
  </EmptyState>
);

/** /opportunities/[jobId] in API mode. */
export function ApiPublicJobDetail({ jobId }: { jobId: string }) {
  const job = usePublicJob(jobId);
  const org = usePublicOrganization(job.data?.organizationId);
  const auth = useOptionalAuth();
  const target = `/app/jobs/${jobId}`;
  return (
    <div className="container section stack" style={{ ['--gap' as string]: '20px' }}>
      <nav aria-label="Breadcrumb" className="small">
        <Link href="/opportunities">Opportunities</Link> / {job.data?.title ?? 'Job'}
      </nav>
      {job.status === 'error' && job.error && (job.error as { category?: string }).category === 'not-found' ? (
        jobNotFound
      ) : (
        <ApiQueryView query={job} loadingLabel="Loading job">
          {(j) => (
            <>
              <JobHeader
                job={j}
                org={org.data?.profile}
                actions={
                  <>
                    <LinkButton href={auth?.session ? target : `/login?next=${encodeURIComponent(target)}`} variant="primary">
                      {auth?.session ? 'Check your fit' : 'Sign in to check your fit'}
                    </LinkButton>
                    <EnterCityButton district={j.district} organizationId={j.organizationId} label="See HQ in the city" />
                  </>
                }
              />
              <JobBody job={j} org={org.data?.profile} />
            </>
          )}
        </ApiQueryView>
      )}
    </div>
  );
}

const CULTURE_LABELS: Record<string, string> = {
  environment: 'Workplace environment',
  leadership: 'Leadership & management style',
  collaboration: 'Team collaboration',
  development: 'Employee development',
  inclusion: 'Diversity & inclusion',
  workLife: 'Work-life balance',
};

/** /companies in API mode (search, district filter, pagination over GET /orgs). */
export function ApiCompanies() {
  const [q, setQ] = useState('');
  const [district, setDistrict] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const search: OrganizationSearch = { page, pageSize: PAGE_SIZE, q: dq.trim() || undefined, district: (district || undefined) as OrganizationSearch['district'] };
  const orgs = useOrganizations(search);
  return (
    <div className="container section stack" style={{ ['--gap' as string]: '16px' }}>
      <PageHeader title="Companies" description="Understand an organisation's culture, values and ways of working before you apply." />
      <form className="card grid" role="search" aria-label="Filter companies" style={{ ['--min' as string]: '200px' }} onSubmit={(e) => e.preventDefault()}>
        <TextField
          label="Search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder="Name or industry"
        />
        <SelectField
          label="District"
          value={district}
          onChange={(e) => {
            setDistrict(e.target.value);
            setPage(1);
          }}
          options={[{ value: '', label: 'All districts' }, ...DISTRICTS.filter((d) => d.industries.length).map((d) => ({ value: d.id, label: d.name }))]}
        />
      </form>
      <ApiQueryView query={orgs} isEmpty={(d) => d.items.length === 0} empty={{ title: 'No companies match' }} loadingLabel="Loading companies">
        {(d) => (
          <div className="stack" style={{ ['--gap' as string]: '16px' }}>
            <div className="grid" style={{ ['--min' as string]: '300px' }}>
              {d.items.map((o) => (
                <Link key={o.id} href={`/companies/${o.id}`} className="card card-interactive stack">
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <OrgLogo glyph={o.logoGlyph} color={o.logoColor} name={o.name} />
                    <div>
                      <h2 style={{ fontSize: '1.05rem' }}>{o.name}</h2>
                      <p className="small muted">{o.industry}</p>
                    </div>
                  </div>
                  <p className="small">{o.tagline}</p>
                  <div className="row">
                    <Badge>{o.size} people</Badge>
                    {o.verified ? <Badge tone="success">Verified</Badge> : <Badge tone="warning">Unverified</Badge>}
                  </div>
                </Link>
              ))}
            </div>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </div>
        )}
      </ApiQueryView>
    </div>
  );
}

/** /companies/[orgId] in API mode: profile + published vacancies (GET /orgs/{orgId}), public announcements (GET /city/hq/{orgId}), hosted events. */
export function ApiCompanyDetail({ orgId }: { orgId: string }) {
  const detail = usePublicOrganization(orgId);
  const hq = usePublicHq(orgId);
  const events = useEvents({ pageSize: 100 });
  const hosted = (events.data?.items ?? []).filter((e) => e.hostOrganizationId === orgId);
  if (detail.status === 'error' && (detail.error as { category?: string } | null)?.category === 'not-found') {
    return (
      <div className="container section">
        <EmptyState title="Company not found" action={<LinkButton href="/companies">All companies</LinkButton>} />
      </div>
    );
  }
  return (
    <div className="container section stack" style={{ ['--gap' as string]: '20px' }}>
      <nav aria-label="Breadcrumb" className="small">
        <Link href="/companies">Companies</Link> / {detail.data?.profile.name ?? 'Company'}
      </nav>
      <ApiQueryView query={detail} loadingLabel="Loading company">
        {({ profile: org, vacancies }) => (
          <>
            <header className="row-between">
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <OrgLogo glyph={org.logoGlyph} color={org.logoColor} name={org.name} size={64} />
                <div>
                  <h1>{org.name}</h1>
                  <p className="muted">
                    {org.tagline} · {org.industry}
                  </p>
                  <div className="row" style={{ marginTop: 6 }}>
                    <Badge>{org.size} people</Badge>
                    <Badge>{org.workArrangements.join(' / ')}</Badge>
                    <Badge>{getDistrict(org.district).name}</Badge>
                    {org.verified ? <Badge tone="success">Verified</Badge> : <Badge tone="warning">Unverified organisation</Badge>}
                  </div>
                </div>
              </div>
              <EnterCityButton district={org.district} organizationId={org.id} label="Visit virtual HQ" className="btn btn-primary" />
            </header>
            <div className="grid-2">
              <Card title="About">
                <p>{org.description}</p>
                <dl className="stack" style={{ ['--gap' as string]: '6px', marginTop: 12 }}>
                  <div>
                    <dt className="small muted">Structure</dt>
                    <dd>{org.structure}</dd>
                  </div>
                  <div>
                    <dt className="small muted">Headquarters</dt>
                    <dd>{org.headquarters}</dd>
                  </div>
                  <div>
                    <dt className="small muted">Website</dt>
                    <dd>{org.website}</dd>
                  </div>
                </dl>
              </Card>
              <Card title="Values & benefits">
                <div className="row">{org.values.map((v) => <Badge key={v} tone="primary">{v}</Badge>)}</div>
                <ul style={{ paddingLeft: 20, marginTop: 12 }}>
                  {org.benefits.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </Card>
            </div>
            <Card title="What it's like to work here">
              <dl className="grid" style={{ ['--min' as string]: '260px' }}>
                {Object.entries(org.culture).map(([k, v]) => (
                  <div key={k}>
                    <dt className="small muted">{CULTURE_LABELS[k] ?? k}</dt>
                    <dd>{v || '—'}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card title={`Open positions (${vacancies.length})`}>
              {vacancies.length === 0 ? (
                <EmptyState title="No open positions right now" />
              ) : (
                <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
                  {vacancies.map((v) => (
                    <li key={v.id} className="row-between">
                      <Link href={`/opportunities/${v.id}`}>{v.title}</Link>
                      <span className="small muted">
                        {v.department} · {v.workMode} · {v.employmentType}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
      </ApiQueryView>
      {detail.data ? (
        <div className="grid-2">
          <Card title="Announcements">
            <ApiQueryView query={hq} isEmpty={(h) => h.announcements.length === 0} empty={{ title: 'No public announcements' }} loadingRows={1}>
              {(h) => (
                <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
                  {h.announcements.map((a) => (
                    <li key={a.id}>
                      <strong>{a.title}</strong>
                      <p className="small muted">
                        {formatDate(a.publishedAt)} — {a.body}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </ApiQueryView>
          </Card>
          <Card title="Events hosted">
            <ApiQueryView query={events} isEmpty={() => hosted.length === 0} empty={{ title: 'No upcoming events' }} loadingRows={1}>
              {() => (
                <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
                  {hosted.map((e) => (
                    <li key={e.id} className="row-between">
                      <Link href={`/social/events/${e.id}`}>{e.title}</Link>
                      <span className="small muted">{formatDate(e.start)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </ApiQueryView>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

// ── Signed-in candidate (/app/jobs) ──────────────────────────────────────
function MatchGrid({ entries, save, orgMap }: { entries: { job: Job; match?: MatchResult }[]; save: ReturnType<typeof useSaveToggle>; orgMap: Map<string, OrganizationPublicProfile> }) {
  return (
    <div className="grid" style={{ ['--min' as string]: '320px' }}>
      {entries.map(({ job, match }) => (
        <JobCard key={job.id} job={job} org={orgMap.get(job.organizationId)} href={`/app/jobs/${job.id}`} match={match} saved={save.isSaved(job.id)} onToggleSave={() => save.toggle(job.id)} />
      ))}
    </div>
  );
}

function SavedJobs({ ids, save, orgMap }: { ids: string[]; save: ReturnType<typeof useSaveToggle>; orgMap: Map<string, OrganizationPublicProfile> }) {
  if (ids.length === 0) return <EmptyState title="No saved jobs yet">Use ☆ Save on any job to keep it here.</EmptyState>;
  return (
    <div className="grid" style={{ ['--min' as string]: '320px' }}>
      {ids.map((id) => (
        <SavedJobCard key={id} id={id} save={save} orgMap={orgMap} />
      ))}
    </div>
  );
}

function SavedJobCard({ id, save, orgMap }: { id: string; save: ReturnType<typeof useSaveToggle>; orgMap: Map<string, OrganizationPublicProfile> }) {
  const job = usePublicJob(id);
  if (job.status === 'error') {
    return (
      <article className="card">
        <p className="small muted">This saved job is no longer available.</p>
        <Button size="sm" variant="ghost" onClick={() => save.toggle(id)}>
          Remove from saved
        </Button>
      </article>
    );
  }
  if (!job.data) return <div className="skeleton" style={{ height: 120 }} aria-hidden="true" />;
  return <JobCard job={job.data} org={orgMap.get(job.data.organizationId)} href={`/app/jobs/${id}`} saved={save.isSaved(id)} onToggleSave={() => save.toggle(id)} />;
}

export function ApiCandidateJobs({ initialDistrict }: { initialDistrict?: DistrictId | null }) {
  const [tab, setTab] = useState<'matches' | 'search' | 'saved'>('matches');
  const [page, setPage] = useState(1);
  const matches = useJobMatches({ page, pageSize: PAGE_SIZE });
  const save = useSaveToggle();
  const orgMap = useOrgDirectory();
  return (
    <div className="stack" style={{ ['--gap' as string]: '16px' }}>
      {save.error ? <InfoNotice tone="error">{save.error}</InfoNotice> : null}
      <Tabs<'matches' | 'search' | 'saved'>
        label="Job lists"
        value={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'matches',
            label: `Recommended${matches.data ? ` (${matches.data.total})` : ''}`,
            content: (
              <ApiQueryView query={matches} isEmpty={(d) => d.items.length === 0} empty={{ title: 'No recommendations yet', body: 'Complete your profile and skills to get ranked matches.' }} loadingLabel="Finding your matches">
                {(d) => (
                  <div className="stack" style={{ ['--gap' as string]: '16px' }}>
                    <p className="small muted">Ranked by skills, experience, location, salary, work mode, employment type and qualifications. Personality is never used.</p>
                    <MatchGrid entries={d.items} save={save} orgMap={orgMap} />
                    <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
                  </div>
                )}
              </ApiQueryView>
            ),
          },
          { id: 'search', label: 'Search all', content: <ApiJobListing initialDistrict={initialDistrict} detailHref={(id) => `/app/jobs/${id}`} saveable /> },
          {
            id: 'saved',
            label: `Saved (${save.count})`,
            content: (
              <ApiQueryView query={save.savedQuery} loadingLabel="Loading saved jobs">
                {(ids) => <SavedJobs ids={ids} save={save} orgMap={orgMap} />}
              </ApiQueryView>
            ),
          },
        ]}
      />
    </div>
  );
}

/** /app/jobs/[jobId] in API mode: job + explainable match + save. Applying arrives in Step 3B. */
export function ApiCandidateJobDetail({ jobId }: { jobId: string }) {
  const job = usePublicJob(jobId);
  const org = usePublicOrganization(job.data?.organizationId);
  const match = useJobMatch(jobId);
  const save = useSaveToggle();
  return (
    <div className="stack" style={{ ['--gap' as string]: '20px' }}>
      <nav aria-label="Breadcrumb" className="small">
        <Link href="/app/jobs">Find jobs</Link> / {job.data?.title ?? 'Job'}
      </nav>
      {job.status === 'error' && (job.error as { category?: string } | null)?.category === 'not-found' ? (
        jobNotFound
      ) : (
        <ApiQueryView query={job} loadingLabel="Loading job">
          {(j) => (
            <>
              <JobHeader
                job={j}
                org={org.data?.profile}
                actions={
                  <>
                    {match.data ? <FitBadge match={match.data} /> : null}
                    <Button variant="ghost" onClick={() => save.toggle(j.id)} aria-pressed={save.isSaved(j.id)}>
                      {save.isSaved(j.id) ? '★ Saved' : '☆ Save'}
                    </Button>
                    <ApplyAction job={j} orgName={org.data?.profile.name} match={match.data} />
                    <EnterCityButton district={j.district} organizationId={j.organizationId} label="Visit HQ" />
                  </>
                }
              />
              {save.error ? <InfoNotice tone="error">{save.error}</InfoNotice> : null}
              <Card title="Your fit, explained">
                <ApiQueryView query={match} loadingRows={2} loadingLabel="Explaining your fit">
                  {(m) => (
                    <>
                      <div className="grid-2">
                        <div>
                          <h3>Why you match</h3>
                          <ul style={{ paddingLeft: 20 }}>
                            {m.reasons.map((r) => (
                              <li key={r}>{r}</li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <h3>Potential gaps</h3>
                          {m.gaps.length ? (
                            <ul style={{ paddingLeft: 20 }}>
                              {m.gaps.map((g) => (
                                <li key={g}>{g}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="muted">No gaps found.</p>
                          )}
                        </div>
                      </div>
                      <p className="small muted" style={{ marginTop: 12 }}>
                        Hard constraints: {m.constraints.map((c) => `${c.label} ${c.passed ? '✓' : '✗'}`).join(' · ')}. Personality preferences are never used.
                      </p>
                    </>
                  )}
                </ApiQueryView>
              </Card>
              <JobBody job={j} org={org.data?.profile} />
            </>
          )}
        </ApiQueryView>
      )}
    </div>
  );
}
