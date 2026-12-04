import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CITY_BRIDGE_STORAGE_KEY, DEFAULT_AVATAR, PUBLIC_HQS, parseCityBridge } from '@grooveli/frontend-domain/public';
import type { CityWorldSnapshot } from '@grooveli/frontend-domain/api';
import { buildingsForWorld, pendingWorldData, worldDataFromSnapshot } from '../src/services/world-data';

vi.mock('../src/app/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/config')>();
  return { ...actual, cityConfig: { ...actual.cityConfig, dataMode: 'api' } };
});
vi.mock('../src/scene/CityCanvas', async () => ({ default: (await import('./canvasStub')).CanvasStub }));

const { App } = await import('../src/app/App');
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data, message: 'OK' }), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/v1/city/me') return ok(null);
      if (path === '/api/v1/city/world') return ok({ hqs: [], events: [], jobCounts: {} });
      if (path === '/api/v1/games') return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ success: false, message: 'Unavailable', error: { code: 'NOT_FOUND' } }), { status: 404, headers: { 'content-type': 'application/json' } });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('city API-mode integration', () => {
  it('keeps API loading and error states empty instead of substituting public fixtures', () => {
    expect(pendingWorldData().hqs).toEqual([]);
    expect(pendingWorldData('error')).toMatchObject({ source: 'pending', status: 'error', events: [], jobCounts: {} });
    expect(buildingsForWorld(pendingWorldData()).find((building) => building.id === 'b-kestrel')).toMatchObject({ name: 'Office building', decor: true, organizationId: undefined, enterable: false });
  });

  it('associates organizations only by stable IDs and leaves unmodelled HQs out of authored buildings', () => {
    const known = PUBLIC_HQS.find((hq) => hq.organization.id === 'kestrel-systems')!;
    const knownWorld = worldDataFromSnapshot({ hqs: [known], events: [], jobCounts: { tech: 4 } } satisfies CityWorldSnapshot);
    expect(buildingsForWorld(knownWorld).find((building) => building.id === 'b-kestrel')).toMatchObject({ name: known.organization.name, organizationId: known.organization.id });

    const unknown = { ...known, organization: { ...known.organization, id: 'new-company', name: 'New Company' } };
    const unknownWorld = worldDataFromSnapshot({ hqs: [unknown], events: [], jobCounts: {} });
    expect(buildingsForWorld(unknownWorld).find((building) => building.id === 'b-kestrel')).toMatchObject({ name: 'Office building', decor: true, organizationId: undefined });
    expect(unknownWorld.hqs[0]?.organization.name).toBe('New Company');
  });

  it('does not read the demo bridge or render mock records in API mode', async () => {
    const bridge = { version: 1, displayName: 'Demo Persona', level: 7, levelProgress: 0.5, avatar: DEFAULT_AVATAR, publicOrgUpdates: {}, updatedAt: new Date().toISOString() };
    expect(parseCityBridge(JSON.stringify(bridge))).not.toBeNull();
    localStorage.setItem(CITY_BRIDGE_STORAGE_KEY, JSON.stringify(bridge));
    render(<App search="?district=tech" webgl={false} />);
    await screen.findByText(/0 public roles in this district/);
    expect(screen.queryByText(/Demo Persona/)).toBeNull();
    expect(screen.queryByText(/Kestrel Systems/)).toBeNull();
    expect(screen.getByRole('link', { name: /all jobs/i })).toBeInTheDocument();
  });
});
