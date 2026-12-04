import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ApiError } from '@grooveli/frontend-domain/api';
import { canRenderInMode, FEATURES, routeIntegration } from '@/lib/integration/registry';
import { ApiQueryView } from '@/components/integration/states';
import { QueryProvider } from '@/components/query-provider';
import { usePublicJobs } from '@/lib/api/hooks';
import { config } from '@/lib/config';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

/** Every page route in src/app, as a URL pattern (route groups removed). */
function pageRoutes(): string[] {
  const root = join(__dirname, '..', 'src', 'app');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) return walk(p);
      return f === 'page.tsx' ? [p] : [];
    });
  return walk(root).map((p) => {
    const rel = relative(root, p).split(sep).slice(0, -1).filter((s) => !/^\(.*\)$/.test(s));
    return `/${rel.join('/')}`;
  });
}

describe('feature integration registry', () => {
  it('registers every page route explicitly (no route falls through to "unregistered")', () => {
    const routes = pageRoutes();
    expect(routes.length).toBeGreaterThan(60);
    for (const r of routes) expect(routeIntegration(r).id, r).not.toBe('unregistered');
  });

  it('maps routes to their roadmap stage', () => {
    expect(routeIntegration('/org/payroll/run')).toMatchObject({ id: 'payroll', stage: 8 });
    expect(routeIntegration('/org/people/emp-1')).toMatchObject({ id: 'hr', stage: 7 });
    expect(routeIntegration('/app/missions')).toMatchObject({ id: 'career-development', stage: 4, status: 'integrated' });
    expect(routeIntegration('/app/career-center')).toMatchObject({ id: 'career', stage: 4, status: 'integrated' });
    expect(routeIntegration('/opportunities/x')).toMatchObject({ id: 'public-jobs', stage: 3 });
    expect(routeIntegration('/login')).toMatchObject({ id: 'auth', stage: 2 });
    expect(routeIntegration('/help')).toMatchObject({ status: 'frontend-only' });
    expect(routeIntegration('/')).toMatchObject({ id: 'marketing' });
    expect(routeIntegration('/unknown-area').status).toBe('pending');
  });

  it('API mode renders only integrated, partial or frontend-only features; mock mode renders all', () => {
    expect(canRenderInMode(FEATURES.orgHq, 'api')).toBe(false); // still pending (Step 11)
    expect(canRenderInMode(FEATURES.engagement, 'api')).toBe(true);
    expect(canRenderInMode(FEATURES.payroll, 'api')).toBe(true);
    expect(canRenderInMode(FEATURES.staticContent, 'api')).toBe(true);
    expect(canRenderInMode({ ...FEATURES.orgHq, status: 'integrated' }, 'api')).toBe(true);
    expect(canRenderInMode({ ...FEATURES.payroll, status: 'backend-unavailable' }, 'api')).toBe(false);
    expect(canRenderInMode(FEATURES.orgHq, 'mock')).toBe(true);
  });
});

const query = <T,>(over: Partial<{ status: 'pending' | 'error' | 'success'; data: T; error: unknown; isFetching: boolean }>) => ({
  status: 'success' as const,
  data: undefined as T | undefined,
  error: null as unknown,
  isFetching: false,
  refetch: vi.fn(),
  ...over,
});

describe('ApiQueryView states', () => {
  const renderView = (q: ReturnType<typeof query<string[]>>) =>
    render(
      <ApiQueryView query={q as never} empty={{ title: 'No jobs yet' }}>
        {(d: string[]) => <ul>{d.map((x) => <li key={x}>{x}</li>)}</ul>}
      </ApiQueryView>,
    );

  it('renders data, empty and loading distinctly', () => {
    renderView(query({ data: ['Designer'] }));
    expect(screen.getByText('Designer')).toBeInTheDocument();
    renderView(query({ data: [] }));
    expect(screen.getByText('No jobs yet')).toBeInTheDocument();
    renderView(query({ status: 'pending' }));
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
  });

  it('never shows a failure as an empty list, and offers retry for transient errors', () => {
    const q = query<string[]>({ status: 'error', error: new ApiError({ category: 'network', message: 'x', operation: 'GET /jobs', requestId: 'req_9' }) });
    renderView(q);
    expect(screen.queryByText('No jobs yet')).toBeNull();
    expect(screen.getByText('Connection problem')).toBeInTheDocument();
    expect(screen.getByText(/Reference: req_9/)).toBeInTheDocument();
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(q.refetch).toHaveBeenCalled();
  });

  it.each([
    ['unauthenticated', 'Sign in required'],
    ['forbidden', 'No access'],
    ['plan-restricted', 'Not included in your plan'],
    ['unavailable', 'Service temporarily unavailable'],
    ['unexpected-response', 'Unexpected response'],
  ] as const)('renders the %s state', (category, text) => {
    renderView(query({ status: 'error', error: new ApiError({ category, message: 'Backend says no', operation: 'GET /x' }) }));
    expect(screen.getByText(new RegExp(text))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' }) === null).toBe(category === 'unauthenticated' || category === 'forbidden' || category === 'plan-restricted');
  });
});

describe('feature hooks (mock mode)', () => {
  it('serve fixtures through the query layer without network calls', async () => {
    expect(config.dataMode).toBe('mock');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const wrapper = ({ children }: { children: ReactNode }) => <QueryProvider>{children}</QueryProvider>;
    const { result } = renderHook(() => usePublicJobs({ pageSize: 3 }), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(result.current.data!.items).toHaveLength(3);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
