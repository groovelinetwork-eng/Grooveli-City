import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
vi.mock('@/lib/api/hooks', () => ({
  useCityWorld: () => ({
    data: { hqs: [{ organization: { id: 'api-company', name: 'API Company', district: 'plaza' } }], events: [], jobCounts: { plaza: 2 } },
    isError: false,
    isPending: false,
  }),
}));
vi.mock('@/lib/store/store', () => ({ useDemoStore: vi.fn() }));
vi.mock('@/components/enter-city-button', () => ({
  EnterCityButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

const { default: CityDirectoryPage } = await import('@/app/(public)/city-directory/page');
const { useDemoStore } = await import('@/lib/store/store');

it('uses only public API records in API mode', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  render(<CityDirectoryPage />);
  expect(screen.getByText('API Company')).toBeInTheDocument();
  expect(screen.queryByText('Kestrel Systems')).toBeNull();
  expect(useDemoStore).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});
