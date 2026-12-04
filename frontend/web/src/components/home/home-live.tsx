'use client';

/**
 * Dynamic parts of the landing page. Mock mode renders the fixture values
 * computed by the (server) page, exactly as before. API mode reads published
 * jobs, organisations and upcoming public events from the backend.
 */
import Link from 'next/link';
import { formatDate, type Job } from '@grooveli/frontend-domain';
import { config } from '@/lib/config';
import { salaryRange } from '@/lib/job-format';
import { useEvents, useOrganizations, usePublicJobs } from '@/lib/api/hooks';
import { ApiQueryView } from '@/components/integration/states';

export interface HomeMockData {
  jobs: number;
  orgs: number;
  districts: number;
  recent: { id: string; title: string; org: string; salary: string }[];
  upcoming: { id: string; title: string; start: string }[];
}

const RECENT = { pageSize: 4, sort: '-postedOn' } as const;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="small" style={{ color: '#a5b4fc' }}>
        {label}
      </dt>
      <dd style={{ fontSize: '1.5rem', fontWeight: 700 }}>{value}</dd>
    </div>
  );
}

function ApiStats({ districts }: { districts: number }) {
  const jobs = usePublicJobs(RECENT);
  const orgs = useOrganizations({ pageSize: 100 });
  return (
    <>
      <Stat label="Open roles" value={jobs.data?.total ?? '—'} />
      <Stat label="Organisations" value={orgs.data?.total ?? '—'} />
      <Stat label="City places" value={districts} />
    </>
  );
}

export function HomeStats({ mock }: { mock: HomeMockData }) {
  return (
    <dl className="row" style={{ ['--gap' as string]: '28px', marginTop: 12 }}>
      {config.dataMode === 'api' ? (
        <ApiStats districts={mock.districts} />
      ) : (
        <>
          <Stat label="Open roles (synthetic)" value={mock.jobs} />
          <Stat label="Organisations" value={mock.orgs} />
          <Stat label="City places" value={mock.districts} />
        </>
      )}
    </dl>
  );
}

function RecentList({ items }: { items: HomeMockData['recent'] }) {
  return (
    <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
      {items.map((j) => (
        <li key={j.id} className="row-between">
          <Link href={`/opportunities/${j.id}`}>{j.title}</Link>
          <span className="small muted">
            {j.org} · {j.salary}
          </span>
        </li>
      ))}
    </ul>
  );
}

function UpcomingList({ items }: { items: HomeMockData['upcoming'] }) {
  return (
    <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
      {items.map((e) => (
        <li key={e.id} className="row-between">
          <Link href={`/social/events/${e.id}`}>{e.title}</Link>
          <span className="small muted">{formatDate(e.start)}</span>
        </li>
      ))}
    </ul>
  );
}

function ApiRecent() {
  const jobs = usePublicJobs(RECENT);
  const orgs = useOrganizations({ pageSize: 100 });
  const name = (j: Job) => orgs.data?.items.find((o) => o.id === j.organizationId)?.name ?? '';
  return (
    <ApiQueryView query={jobs} isEmpty={(d) => d.items.length === 0} empty={{ title: 'No open roles right now' }} loadingRows={2}>
      {(d) => <RecentList items={d.items.map((j) => ({ id: j.id, title: j.title, org: name(j), salary: salaryRange(j) }))} />}
    </ApiQueryView>
  );
}

function ApiUpcoming() {
  // Events from today onwards (the API takes a YYYY-MM-DD date).
  const events = useEvents({ pageSize: 3, from: new Date().toISOString().slice(0, 10) });
  return (
    <ApiQueryView query={events} isEmpty={(d) => d.items.length === 0} empty={{ title: 'No upcoming events' }} loadingRows={2}>
      {(d) => <UpcomingList items={d.items.map((e) => ({ id: e.id, title: e.title, start: e.start }))} />}
    </ApiQueryView>
  );
}

export function HomeLatest({ mock }: { mock: HomeMockData }) {
  const api = config.dataMode === 'api';
  return (
    <section className="section container grid-2" aria-label="Latest">
      <div className="card">
        <div className="card-header">
          <h2>Newest opportunities</h2>
          <Link href="/opportunities">See all</Link>
        </div>
        {api ? <ApiRecent /> : <RecentList items={mock.recent} />}
      </div>
      <div className="card">
        <div className="card-header">
          <h2>Upcoming city events</h2>
          <Link href="/social">See all</Link>
        </div>
        {api ? <ApiUpcoming /> : <UpcomingList items={mock.upcoming} />}
      </div>
    </section>
  );
}

/** The hero's "Demo build" badge only applies to mock mode. */
export function DemoBadge() {
  if (config.dataMode === 'api') return null;
  return (
    <span className="badge badge-mock" style={{ alignSelf: 'flex-start' }}>
      Demo build · synthetic data
    </span>
  );
}
