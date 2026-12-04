import { afterEach, describe, expect, it, vi } from 'vitest';
import { Suspense } from 'react';
import { act, render, screen } from '@testing-library/react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'mock' } };
});

const { QueryProvider } = await import('@/components/query-provider');
const { default: SocialPage } = await import('@/app/(public)/social/page');
const { default: PeoplePage } = await import('@/app/(public)/social/people/page');
const { default: CommunityPage } = await import('@/app/(public)/social/communities/[communityId]/page');
const { default: EventPage } = await import('@/app/(public)/social/events/[eventId]/page');
const { default: InvitationsPage } = await import('@/app/(public)/social/invitations/page');

function resolvedParams<T>(value: T) {
  return Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });
}

const routeCases = [
  { name: 'social hub', element: <SocialPage />, heading: 'Events & communities' },
  { name: 'people', element: <PeoplePage />, heading: 'People & connections' },
  { name: 'community detail', element: <CommunityPage params={resolvedParams({ communityId: 'com-builders' })} />, heading: 'City Builders' },
  { name: 'event detail', element: <EventPage params={resolvedParams({ eventId: 'evt-tech-fair' })} />, heading: 'Tech Hub Career Fair' },
  { name: 'invitations', element: <InvitationsPage />, heading: 'Invitations' },
];

describe('mock social route boundaries', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(routeCases)('$name uses mock rendering without auth context or API calls', async ({ element, heading }) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    render(<QueryProvider><Suspense fallback={<p>Loading route</p>}>{element}</Suspense></QueryProvider>);

    await act(async () => { await Promise.resolve(); });
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});
