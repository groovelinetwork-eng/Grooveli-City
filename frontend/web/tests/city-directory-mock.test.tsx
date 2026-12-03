import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

interface DemoState {
  jobs: { id: string; district: string; status: string }[];
  organizations: { id: string; name: string; district: string }[];
  events: [];
}

const useDemoStoreMock = vi.hoisted(() => vi.fn());
const useCityWorldMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'mock' } };
});
vi.mock('@/lib/api/hooks', () => ({ useCityWorld: useCityWorldMock }));
vi.mock('@/lib/store/store', () => ({ useDemoStore: useDemoStoreMock }));
vi.mock('@/components/enter-city-button', () => ({
  EnterCityButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

const { default: CityDirectoryPage } = await import('@/app/(public)/city-directory/page');
const demoState: DemoState = {
  jobs: [{ id: 'demo-job', district: 'plaza', status: 'published' }],
  organizations: [{ id: 'demo-company', name: 'Demo Company', district: 'plaza' }],
  events: [],
};

beforeEach(() => {
  useDemoStoreMock.mockImplementation((selector: (state: DemoState) => unknown) => selector(demoState));
  useCityWorldMock.mockReset();
});

it('uses the demo store without invoking API queries in mock mode', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  render(<CityDirectoryPage />);
  expect(screen.getByText('Demo Company')).toBeInTheDocument();
  expect(useDemoStoreMock).toHaveBeenCalled();
  expect(useCityWorldMock).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});
