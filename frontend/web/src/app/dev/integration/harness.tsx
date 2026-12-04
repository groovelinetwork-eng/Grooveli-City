'use client';

import { useQueryClient } from '@tanstack/react-query';
import { QUERY_ROOT } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, PageHeader } from '@/components/ui/primitives';
import { ApiQueryView } from '@/components/integration/states';
import { useCityWorld, useConnectivity, useGamesCatalogue, usePublicJob, usePublicJobs, usePublicOrganization } from '@/lib/api/hooks';
import { config } from '@/lib/config';

/** Probe id that cannot exist, used to show the not-found state. Not a seeded record. */
const MISSING_JOB_PROBE = 'integration-probe-missing';

export function IntegrationHarness() {
  const queryClient = useQueryClient();
  const connectivity = useConnectivity();
  const jobs = usePublicJobs({ page: 1, pageSize: 5 });
  // Organisation chosen from live data, never a hard-coded seed id.
  const firstOrgId = jobs.data?.items[0]?.organizationId ?? null;
  const org = usePublicOrganization(firstOrgId);
  const world = useCityWorld();
  const games = useGamesCatalogue();
  const missing = usePublicJob(MISSING_JOB_PROBE);

  return (
    <div className="stack" style={{ ['--gap' as string]: '16px' }}>
      <PageHeader
        title="Integration harness"
        badge={<Badge tone={config.dataMode === 'api' ? 'primary' : 'mock'}>{config.dataMode === 'api' ? 'API mode' : 'Mock mode'}</Badge>}
        description="Development only. Read-only requests through feature hooks, the query layer, adapters, the REST client and the same-origin proxy."
        actions={
          <>
            <Button size="sm" onClick={() => void queryClient.invalidateQueries({ queryKey: [QUERY_ROOT] })}>
              Refetch all
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void queryClient.cancelQueries({ queryKey: [QUERY_ROOT] })}>
              Cancel in-flight
            </Button>
          </>
        }
      />
      <p className="small muted" role="status" aria-live="polite">
        API base <code>{config.apiBaseUrl}</code> · timeout {Math.round(config.apiTimeoutMs / 1000)} s · connectivity <strong>{connectivity.status}</strong> ({connectivity.pending} pending
        {connectivity.slow ? `, ${connectivity.slow} slow` : ''})
      </p>

      <div className="grid" style={{ ['--min' as string]: '320px' }}>
        <Card title="Public collection · GET /jobs">
          <ApiQueryView query={jobs} isEmpty={(d) => d.items.length === 0} empty={{ title: 'No published jobs' }} loadingLabel="Loading jobs">
            {(d) => (
              <div className="stack" style={{ ['--gap' as string]: '6px' }}>
                <p className="small">
                  {d.total} published · page {d.page} · {d.hasNextPage ? 'more pages available' : 'last page'}
                </p>
                <ul className="small">
                  {d.items.map((j) => (
                    <li key={j.id}>
                      {j.title} <span className="muted">· {j.district}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </ApiQueryView>
        </Card>

        <Card title="Public detail · GET /orgs/{orgId}">
          {firstOrgId ? (
            <ApiQueryView query={org} loadingLabel="Loading organisation">
              {(d) => (
                <div className="stack" style={{ ['--gap' as string]: '6px' }}>
                  <p>
                    <strong>{d.profile.name}</strong> {d.profile.verified ? <Badge tone="success">Verified</Badge> : null}
                  </p>
                  <p className="small">{d.profile.tagline}</p>
                  <p className="small muted">
                    {d.profile.industry} · {d.profile.size} · {d.vacancies.length} published vacancies
                  </p>
                </div>
              )}
            </ApiQueryView>
          ) : (
            <p className="small muted">Waiting for the job list to choose an organisation…</p>
          )}
        </Card>

        <Card title="City world · GET /city/world">
          <ApiQueryView query={world} loadingLabel="Loading city world">
            {(d) => (
              <div className="stack" style={{ ['--gap' as string]: '6px' }}>
                <p className="small">
                  {d.hqs.length} headquarters · {d.events.length} events
                </p>
                <p className="small muted">
                  Jobs by district:{' '}
                  {Object.entries(d.jobCounts)
                    .map(([k, v]) => `${k} ${v}`)
                    .join(', ') || 'none reported'}
                </p>
              </div>
            )}
          </ApiQueryView>
        </Card>

        <Card title="Bare response · GET /games">
          <ApiQueryView query={games} empty={{ title: 'No games listed' }} loadingLabel="Loading games">
            {(d) => (
              <ul className="small">
                {d.map((g) => (
                  <li key={g.id}>
                    {g.id}: {g.availability}
                    {g.message ? ` (${g.message})` : ''}
                  </li>
                ))}
              </ul>
            )}
          </ApiQueryView>
        </Card>

        <Card title="Error handling · GET /jobs/{jobId} (missing)">
          <ApiQueryView query={missing} loadingLabel="Checking not-found handling">
            {(d) => <p className="small">Unexpectedly found: {d.title}</p>}
          </ApiQueryView>
        </Card>
      </div>
    </div>
  );
}
