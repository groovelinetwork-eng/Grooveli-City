'use client';

/**
 * Organisation home overview in API mode: identity, backend dashboard counts,
 * setup checklist, structure and plan. Every number is taken from a backend
 * response or a complete backend collection; nothing is estimated.
 */
import Link from 'next/link';
import { getDistrict } from '@grooveli/frontend-domain';
import { Badge, Card, Stat } from '@/components/ui/primitives';
import { OrgLogo } from '@/components/ui/avatar';
import { ApiQueryView } from '@/components/integration/states';
import { NotificationsSummaryCard } from '@/components/assistant/api-assistant-views';
import { useApiOrgDashboard, useOrgSource } from '@/lib/org-source';

const humanise = (k: string) => k.replace(/[-_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

export function OrgWorkspaceOverview() {
  const src = useOrgSource();
  const dashboard = useApiOrgDashboard();
  const org = src.organization;
  const ws = src.workspace;
  return (
    <>
      {org ? (
        <Card>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <OrgLogo glyph={org.logoGlyph || org.name[0] || '?'} color={org.logoColor} name={org.name} size={56} />
            <div className="stack" style={{ ['--gap' as string]: '4px' }}>
              {org.tagline ? <p className="muted">{org.tagline}</p> : null}
              <p className="small muted">
                {[org.industry, getDistrict(org.district).name, org.size ? `${org.size} people` : ''].filter(Boolean).join(' · ')}
                {org.website ? (
                  <>
                    {' · '}
                    <a href={org.website} target="_blank" rel="noopener noreferrer">
                      Website
                    </a>
                  </>
                ) : null}
              </p>
              <div>
                <Link href={`/companies/${org.id}`} className="small">
                  View public company page
                </Link>
              </div>
            </div>
          </div>
        </Card>
      ) : null}
      <div className="grid" style={{ ['--min' as string]: '280px' }}>
        <Card title="At a glance">
          <ApiQueryView query={dashboard} loadingRows={2} loadingLabel="Loading workspace counts">
            {(d) => (
              <div className="grid" style={{ ['--min' as string]: '110px' }}>
                <Stat label="Open vacancies" value={d.openVacancies} />
                <Stat label="Pending leave" value={d.pendingLeave} />
                <Stat label="Reviews due" value={d.reviewsDue} />
              </div>
            )}
          </ApiQueryView>
        </Card>
        <Card title="Setup checklist">
          <ApiQueryView query={dashboard} loadingRows={2} loadingLabel="Loading checklist" isEmpty={(d) => Object.keys(d.setupChecklist).length === 0} empty={{ title: 'No setup steps' }}>
            {(d) => (
              <ul className="small stack" style={{ ['--gap' as string]: '4px', listStyle: 'none', padding: 0 }}>
                {Object.entries(d.setupChecklist).map(([k, done]) => (
                  <li key={k}>
                    <span aria-hidden="true">{done ? '✅' : '⬜'}</span> {humanise(k)}
                    <span className="sr-only">{done ? ' (done)' : ' (to do)'}</span>
                  </li>
                ))}
              </ul>
            )}
          </ApiQueryView>
        </Card>
        <Card title="Structure & plan">
          {ws ? (
            <ul className="small stack" style={{ ['--gap' as string]: '6px' }}>
              <li>{ws.departments.length} department{ws.departments.length === 1 ? '' : 's'}</li>
              <li>{ws.locations.length} location{ws.locations.length === 1 ? '' : 's'}</li>
              <li>{ws.members.filter((m) => m.status === 'active').length} active member{ws.members.filter((m) => m.status === 'active').length === 1 ? '' : 's'}</li>
              <li>
                Plan: <Badge>{ws.tier}</Badge>
              </li>
            </ul>
          ) : src.query ? (
            <ApiQueryView query={src.query} loadingRows={2} loadingLabel="Loading your organisation">
              {() => null}
            </ApiQueryView>
          ) : null}
        </Card>
        <NotificationsSummaryCard />
      </div>
    </>
  );
}
