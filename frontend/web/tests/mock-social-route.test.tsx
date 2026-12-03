import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'mock' } };
});

const { default: MessagesPage } = await import('@/app/(public)/social/messages/page');

describe('mock social messaging route', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders the explicit unavailable state without requiring an API provider or making API calls', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    render(<MessagesPage />);

    expect(screen.getByText(/not yet connected to the Grooveli API/i)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});
