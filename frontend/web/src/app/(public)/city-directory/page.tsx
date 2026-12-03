'use client';

import Link from 'next/link';
import { useState } from 'react';
import { BUILDINGS, DISTRICTS, PARK_BLOCK, formatDateTime, intentToPath, isSafeId, type CityEvent, type DistrictId, type PublicHqProjection } from '@grooveli/frontend-domain';
import { config } from '@/lib/config';
import { useCityWorld } from '@/lib/api/hooks';
import { useDemoStore } from '@/lib/store/store';
import { Badge, Card, PageHeader } from '@/components/ui/primitives';
import { EnterCityButton } from '@/components/enter-city-button';

interface DirectoryCompany {
  id: string;
  name: string;
  district: DistrictId;
}

interface DirectoryBuilding {
  id: string;
  name: string;
  kind: string;
  companyId: string | null;
}

function ApiCityDirectory() {
  const world = useCityWorld();
  const snapshot = world.data;
  let unsupportedItems = 0;
  const hqs: PublicHqProjection[] = (snapshot?.hqs ?? []).filter((hq) => {
    const supported = isSafeId(hq.organization.id) && DISTRICTS.some((district) => district.id === hq.organization.district);
    if (!supported) unsupportedItems += 1;
    return supported;
  });
  const events: CityEvent[] = (snapshot?.events ?? []).filter((event) => {
    const supported = isSafeId(event.id) && DISTRICTS.some((district) => district.id === event.district);
    if (!supported) unsupportedItems += 1;
    return supported;
  });
  const jobCounts = snapshot?.jobCounts ?? {};
  for (const district of Object.keys(jobCounts)) {
    if (!DISTRICTS.some((item) => item.id === district)) unsupportedItems += 1;
  }
  const byId = new Map(hqs.map((hq) => [hq.organization.id, hq]));
  const buildings: DirectoryBuilding[] = BUILDINGS.map((building) => {
    const hq = building.organizationId ? byId.get(building.organizationId) : undefined;
    const matchesLocation = hq?.organization.district === building.district;
    return {
      id: building.id,
      name: building.organizationId ? (matchesLocation ? hq.organization.name : 'Office building') : building.name,
      kind: building.kind,
      companyId: matchesLocation ? hq.organization.id : null,
    };
  });
  const companies = hqs.map((hq) => ({
    id: hq.organization.id,
    name: hq.organization.name,
    district: hq.organization.district,
  }));
  return (
    <CityDirectoryView
      source="api"
      status={world.isError ? 'error' : world.isPending ? 'loading' : 'ready'}
      companies={companies}
      buildings={buildings}
      events={events}
      jobCounts={jobCounts}
      unsupportedItems={unsupportedItems}
    />
  );
}

function MockCityDirectory() {
  const jobs = useDemoStore((s) => s.jobs);
  const orgs = useDemoStore((s) => s.organizations);
  const events = useDemoStore((s) => s.events);
  const companies = orgs.map((org) => ({ id: org.id, name: org.name, district: org.district }));
  const buildings: DirectoryBuilding[] = BUILDINGS.map((building) => ({
    id: building.id,
    name: building.name,
    kind: building.kind,
    companyId: building.organizationId ?? null,
  }));
  const jobCounts: Record<string, number> = {};
  for (const job of jobs) {
    if (job.status === 'published') jobCounts[job.district] = (jobCounts[job.district] ?? 0) + 1;
  }
  return (
    <CityDirectoryView
      source="mock"
      status="ready"
      companies={companies}
      buildings={buildings}
      events={events}
      jobCounts={jobCounts}
      unsupportedItems={0}
    />
  );
}

function CityDirectoryView({
  source,
  status,
  companies,
  buildings,
  events,
  jobCounts,
  unsupportedItems,
}: {
  source: 'api' | 'mock';
  status: 'loading' | 'error' | 'ready';
  companies: DirectoryCompany[];
  buildings: DirectoryBuilding[];
  events: CityEvent[];
  jobCounts: Record<string, number>;
  unsupportedItems: number;
}) {
  const [selected, setSelected] = useState<DistrictId>('plaza');
  const district = DISTRICTS.find((item) => item.id === selected)!;
  const cell = 120;
  const gap = 24;
  const listedBuildings = buildings.filter((building) => {
    const sourceBuilding = BUILDINGS.find((item) => item.id === building.id);
    return sourceBuilding?.district === selected;
  });
  const representedCompanies = new Set(listedBuildings.flatMap((building) => building.companyId ? [building.companyId] : []));
  const otherCompanies = companies.filter((company) => company.district === selected && !representedCompanies.has(company.id));
  const districtEvents = events.filter((event) => event.district === selected);

  return (
    <div className="container section">
      <PageHeader
        title="City directory"
        description={source === 'api' ? 'Public companies, career opportunities and events from the city service, without 3D.' : 'Every place in Grooveli City, without 3D. Demo listings are synthetic.'}
        actions={<EnterCityButton district={selected} label={`Open ${district.name} in 3D`} className="btn btn-primary" />}
      />
      {status !== 'ready' ? (
        <p className="notice" role="status">{status === 'loading' ? 'Loading public city information…' : 'Public city information could not be loaded. No demo records are shown in API mode.'}</p>
      ) : null}
      {unsupportedItems > 0 ? <p className="notice small" role="status">Some city records use unsupported identifiers or districts and were omitted.</p> : null}
      <div className="grid-2">
        <Card title="Map">
          <svg viewBox={`0 0 ${4 * cell + 3 * gap} ${3 * cell + 2 * gap}`} role="group" aria-label="City map. Use Tab to move between districts and Enter to select." className="chart">
            {DISTRICTS.map((item) => {
              const x = item.grid.x * (cell + gap);
              const y = item.grid.z * (cell + gap);
              const active = item.id === selected;
              return (
                <g
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={active}
                  aria-label={item.name}
                  onClick={() => setSelected(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelected(item.id);
                    }
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <rect x={x} y={y} width={cell} height={cell} rx={12} fill={item.color} opacity={active ? 1 : 0.55} stroke={active ? 'var(--g-text)' : 'none'} strokeWidth={3} />
                  <text x={x + cell / 2} y={y + cell / 2} textAnchor="middle" style={{ fill: '#fff', fontWeight: 700, fontSize: 12 }}>
                    {item.name.replace(' District', '').replace(' & Training Center', '')}
                  </text>
                </g>
              );
            })}
            <rect x={PARK_BLOCK.x * (cell + gap)} y={PARK_BLOCK.z * (cell + gap)} width={cell} height={cell} rx={12} fill="#16a34a" opacity={0.35} />
            <text x={PARK_BLOCK.x * (cell + gap) + cell / 2} y={PARK_BLOCK.z * (cell + gap) + cell / 2} textAnchor="middle">
              City Park
            </text>
          </svg>
        </Card>
        <Card title={district.name} actions={<Badge>{district.tagline}</Badge>}>
          <div className="stack" aria-live="polite">
            <p>{district.description}</p>
            <h3>Things to do</h3>
            <ul className="stack" style={{ listStyle: 'none', padding: 0, ['--gap' as string]: '6px' }}>
              {district.actions.map((action) => (
                <li key={action.label}>
                  <Link href={intentToPath(action.intent)}>{action.label} →</Link>
                </li>
              ))}
            </ul>
            <h3>Buildings</h3>
            <ul className="stack" style={{ listStyle: 'none', padding: 0, ['--gap' as string]: '6px' }}>
              {listedBuildings.map((building) => (
                <li key={building.id} className="row-between">
                  <span>{building.name}</span>
                  {building.companyId ? <Link href={`/companies/${building.companyId}`}>Company profile</Link> : <span className="small muted">{building.kind}</span>}
                </li>
              ))}
            </ul>
            {otherCompanies.length ? (
              <>
                <h3>Other public companies</h3>
                <ul className="stack" style={{ listStyle: 'none', padding: 0, ['--gap' as string]: '6px' }}>
                  {otherCompanies.map((company) => (
                    <li key={company.id} className="row-between">
                      <span>{company.name}</span>
                      <span className="row-btns">
                        <Link href={`/companies/${company.id}`}>Company profile</Link>
                        <EnterCityButton district={company.district} organizationId={company.id} label="Open in city" className="link-btn" />
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <p className="small muted">
              {status === 'ready' ? `${jobCounts[selected] ?? 0} public roles · ${districtEvents.length} upcoming public events` : 'Job and event counts unavailable.'}
            </p>
            {districtEvents.length ? (
              <>
                <h3>Upcoming events</h3>
                <ul className="stack" style={{ listStyle: 'none', padding: 0, ['--gap' as string]: '6px' }}>
                  {districtEvents.map((event) => (
                    <li key={event.id}>
                      <Link href={intentToPath({ type: 'viewEvent', eventId: event.id })}>{event.title}</Link>
                      <span className="small muted"> · {formatDateTime(event.start)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        </Card>
      </div>
      <h2 style={{ marginTop: 24 }}>All places</h2>
      <ul className="grid" style={{ ['--min' as string]: '240px', listStyle: 'none', padding: 0, marginTop: 12 }}>
        {DISTRICTS.map((item) => (
          <li key={item.id} className="card">
            <button type="button" className="btn btn-ghost" style={{ padding: 0, minHeight: 0 }} onClick={() => setSelected(item.id)} aria-pressed={item.id === selected}>
              <strong>{item.name}</strong>
            </button>
            <p className="small muted">{item.tagline}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Non-WebGL, keyboard- and screen-reader-friendly alternative to the 3D city. */
export default function CityDirectoryPage() {
  return config.dataMode === 'api' ? <ApiCityDirectory /> : <MockCityDirectory />;
}
