import { useCityHqQuery } from '../app/query';
import type { CityIdentity } from '../services/identity';
import type { WorldData } from '../services/world-data';
import type { InteriorKind, Station } from '../app/interiors';
import type { Interactable } from '../world/layout';
import type { PublicHqProjection } from '@grooveli/frontend-domain/public';
import { BuildingPanel, OrganizationPanel, StationPanel } from './panels';

type QueryStatus = 'loading' | 'error' | 'ready';

function queryStatus(isPending: boolean, isError: boolean): QueryStatus {
  return isError ? 'error' : isPending ? 'loading' : 'ready';
}

export function ApiBuildingPanel({
  target,
  worldHq,
  onClose,
  onEnter,
}: {
  target: Extract<Interactable, { kind: 'building' }>;
  worldHq: PublicHqProjection | null;
  onClose: () => void;
  onEnter: () => void;
}) {
  const organizationId = worldHq?.organization.id ?? null;
  const query = useCityHqQuery(organizationId);
  return (
    <BuildingPanel
      target={target}
      hq={query.data ?? worldHq}
      apiMode
      queryStatus={organizationId ? queryStatus(query.isPending, query.isError) : 'ready'}
      onClose={onClose}
      onEnter={onEnter}
    />
  );
}

export function ApiStationPanel({
  kind,
  station,
  organizationId,
  worldHq,
  identity,
  data,
  onClose,
}: {
  kind: InteriorKind;
  station: Station;
  organizationId: string | null;
  worldHq: PublicHqProjection | null;
  identity: CityIdentity;
  data: WorldData;
  onClose: () => void;
}) {
  const query = useCityHqQuery(kind === 'hq' ? organizationId : null);
  const status = organizationId ? queryStatus(query.isPending, query.isError) : 'error';
  return (
    <StationPanel
      kind={kind}
      station={station}
      hq={query.data ?? worldHq}
      identity={identity}
      data={data}
      queryStatus={status}
      onClose={onClose}
    />
  );
}

export function ApiOrganizationPanel({
  organizationId,
  worldHq,
  onClose,
}: {
  organizationId: string;
  worldHq: PublicHqProjection | null;
  onClose: () => void;
}) {
  const query = useCityHqQuery(organizationId);
  return <OrganizationPanel hq={query.data ?? worldHq} queryStatus={queryStatus(query.isPending, query.isError)} onClose={onClose} />;
}
