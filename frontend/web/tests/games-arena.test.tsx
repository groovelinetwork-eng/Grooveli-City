/**
 * Games Arena frame (G06.1): the games navigation, the invitation count and the game banner.
 * Presentation only: nothing here may create, join or change a game.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

const state = vi.hoisted(() => ({ pathname: '/games', invitations: { isSuccess: true, data: [] as unknown[] } }));
vi.mock('next/navigation', () => ({ usePathname: () => state.pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/games/hooks', () => ({ useGameInvitations: () => state.invitations }));
vi.mock('@/lib/city-link', () => ({ useCityHref: () => '/city/?district=plaza' }));

const { ArenaNav, ArenaShell } = await import('@/components/games/arena/arena-shell');
const { GameBanner } = await import('@/components/games/game-shell');

afterEach(() => {
  state.pathname = '/games';
  state.invitations = { isSuccess: true, data: [] };
});

describe('Games Arena navigation', () => {
  it('lists the Hub, the five games by their product names, My Games, Invitations, History and the city', () => {
    render(<ArenaNav />);
    const nav = screen.getByRole('navigation', { name: 'Games Arena' });
    const names = within(nav).getAllByRole('link').map((a) => a.textContent);
    expect(names).toEqual(['Games Hub', 'Grooveli Movers', 'Chess', 'International Draughts', 'Ludo', 'PoolSoon', 'My Games', 'Invitations', 'Game History', 'Return to City']);
    expect(within(nav).getByRole('link', { name: 'International Draughts' })).toHaveAttribute('href', '/games/international-draughts');
    expect(within(nav).getByRole('link', { name: 'Grooveli Movers' })).toHaveAttribute('href', '/games/grooveli-movers');
    expect(within(nav).getByRole('link', { name: 'Return to City' })).toHaveAttribute('href', '/city/?district=plaza');
    expect(nav.textContent).not.toMatch(/leaderboard|ranking|ranked|rating|Checkers|8-Ball/i);
  });

  it('marks the current page, including a game being played', () => {
    const { unmount } = render(<ArenaNav />);
    expect(screen.getByRole('link', { name: 'Games Hub' })).toHaveAttribute('aria-current', 'page');
    unmount();
    state.pathname = '/games/chess/play/sess-1';
    render(<ArenaNav />);
    expect(screen.getByRole('link', { name: 'Chess' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Games Hub' })).not.toHaveAttribute('aria-current');
  });

  it('counts pending invitations only when the list has loaded', () => {
    state.invitations = { isSuccess: true, data: [{}, {}] };
    const { unmount } = render(<ArenaNav />);
    expect(screen.getByRole('link', { name: 'Invitations 2 pending' })).toBeInTheDocument();
    unmount();
    state.invitations = { isSuccess: false, data: [] };
    render(<ArenaNav />);
    expect(screen.queryByTestId('arena-invitation-count')).toBeNull();
  });

  it('wraps every games page in the arena frame with one set of shared paints', () => {
    const { container } = render(
      <ArenaShell>
        <h1>Page</h1>
      </ArenaShell>,
    );
    expect(container.querySelector('.arena > .arena-main h1')).not.toBeNull();
    expect(container.querySelectorAll('#ga-ivory')).toHaveLength(1);
  });
});

describe('Game banner', () => {
  it('has one page heading, decorative art hidden from assistive technology, and the status beside it', () => {
    render(<GameBanner gameId="ludo" title="Ludo" subtitle="Online game" aside={<p>Your turn (Red): roll the dice</p>} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Ludo' })).toBeInTheDocument();
    expect(screen.getByText('Your turn (Red): roll the dice')).toBeInTheDocument();
    const banner = screen.getByRole('banner');
    for (const svg of banner.querySelectorAll('svg')) expect(svg.closest('[aria-hidden="true"]'), 'decorative svg').not.toBeNull();
  });
});
