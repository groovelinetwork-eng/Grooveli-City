import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

// Simulates a build with NEXT_PUBLIC_DATA_MODE=api.
vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
let pathname = '/org/hq';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

const { IntegrationRouteGate } = await import('@/components/integration/states');
const { getService, ApiNotAvailableError } = await import('@/lib/services');

describe('API mode', () => {
  it('shows an honest integration-pending state instead of mock business records', () => {
    pathname = '/org/hq'; // a module still pending (Step 11); the core org modules are integrated through Step 9
    render(
      <IntegrationRouteGate chrome={<header>Site header</header>}>
        <p>Mock HQ rows</p>
      </IntegrationRouteGate>,
    );
    expect(screen.queryByText('Mock HQ rows')).toBeNull();
    expect(screen.getByText(/Virtual HQ management: coming to live mode/)).toBeInTheDocument();
    expect(screen.getByText(/integration step 11/)).toBeInTheDocument();
    expect(screen.getByText('Site header')).toBeInTheDocument();
  });

  it('still renders frontend-only content', () => {
    pathname = '/help';
    render(
      <IntegrationRouteGate>
        <p>Help content</p>
      </IntegrationRouteGate>,
    );
    expect(screen.getByText('Help content')).toBeInTheDocument();
  });

  it('announces a cold start while a request is slow, then clears', async () => {
    const { ApiModeBanner } = await import('@/components/integration/states');
    const { connectivity } = await import('@/lib/api/runtime');
    const { act } = await import('@testing-library/react');
    render(<ApiModeBanner />);
    expect(screen.queryByText(/Waking up the Grooveli server/)).toBeNull();
    const tracker = connectivity.begin();
    act(() => tracker.markSlow());
    expect(screen.getByText(/Waking up the Grooveli server/)).toBeInTheDocument();
    act(() => tracker.end('success'));
    expect(screen.queryByText(/Waking up the Grooveli server/)).toBeNull();
    const failing = connectivity.begin();
    act(() => failing.end('network'));
    expect(screen.getByText(/not reachable right now/)).toBeInTheDocument();
  });

  it('legacy demo mutations reject visibly with no network request and no mock fallback', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(getService().jobs.apply('job', { coverLetter: 'x' })).rejects.toBeInstanceOf(ApiNotAvailableError);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
