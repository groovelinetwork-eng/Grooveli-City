import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { createQueryClientConfig } from '@grooveli/frontend-domain/api';
import { CityQueryProvider, useCityWorldQuery, useGamesCatalogueQuery } from '../src/app/query';
import { cityConfig } from '../src/app/config';

const wrapper = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <CityQueryProvider client={client}>{children}</CityQueryProvider>;
  };
const freshClient = () => new QueryClient(createQueryClientConfig({ queries: { retry: false } }));

afterEach(() => vi.restoreAllMocks());

describe('city integration foundation', () => {
  it('defaults to mock mode and the same-origin API base', () => {
    expect(cityConfig.dataMode).toBe('mock');
    expect(cityConfig.apiBaseUrl).toBe('/api/v1');
  });

  it('serves the city world and games from fixtures in mock mode without network calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = freshClient();
    const world = renderHook(() => useCityWorldQuery(), { wrapper: wrapper(client) });
    const games = renderHook(() => useGamesCatalogueQuery(), { wrapper: wrapper(client) });
    await waitFor(() => expect(world.result.current.status).toBe('success'));
    await waitFor(() => expect(games.result.current.status).toBe('success'));
    expect(world.result.current.data!.hqs.length).toBeGreaterThan(0);
    expect(games.result.current.data!.every((g) => g.availability === 'coming-soon')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(client.getQueryCache().getAll().map((q) => q.queryKey[1])).toEqual(['mock', 'mock']);
  });

  it('city source imports only the browser-safe API entry (never the proxy or operation catalogue)', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
      });
    for (const f of files(join(__dirname, '..', 'src'))) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/frontend-domain\/api\/proxy|generated\/operations/);
      expect(text, f).not.toMatch(/\bfetch\(\s*['"`]\/api\/v1/); // no ad-hoc API calls outside the client
    }
  });
});
