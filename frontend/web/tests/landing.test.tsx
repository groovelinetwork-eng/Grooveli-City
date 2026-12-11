/**
 * G06.2 landing page: the hero video policy and controller, the shared site header (session-independent
 * layout, menu keyboard behaviour) and the landing content. The browser-level checks (real playback,
 * requests, layout shift, contrast over the footage) live in e2e/tests/api-landing.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({
  pathname: '/',
  mode: 'mock' as 'mock' | 'api',
  hydrated: true,
  session: null as null | { personaId: string },
  auth: null as null | { status: string; session: unknown },
}));
vi.mock('next/navigation', () => ({ usePathname: () => state.pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/city-link', () => ({ useCityHref: () => '/city/' }));
vi.mock('@/lib/store/store', () => ({
  useHydrated: () => state.hydrated,
  useDemoStore: (select: (s: { session: typeof state.session }) => unknown) => select({ session: state.session }),
}));
vi.mock('@/lib/auth/api-auth', () => ({ useOptionalAuth: () => state.auth }));
vi.mock('@/lib/config', async (orig) => {
  const real = (await orig()) as { config: Record<string, unknown> };
  return { ...real, config: new Proxy(real.config, { get: (t, k) => (k === 'dataMode' ? state.mode : t[k as string]) }) };
});

const { decideHeroVideo, HeroVideo, HERO_VIDEO_PREF_KEY, HERO_VIDEO_SOURCES } = await import('@/components/landing/hero-video');
const { SiteHeader, SiteFooter } = await import('@/components/shell/site-chrome');
const { homePathFor } = await import('@grooveli/frontend-domain/api');

const SESSION = { user: { id: 'u1', displayName: 'Ada Lovelace', email: 'u1@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true };

afterEach(() => {
  state.pathname = '/';
  state.mode = 'mock';
  state.hydrated = true;
  state.session = null;
  state.auth = null;
  vi.restoreAllMocks();
});

describe('hero video policy', () => {
  const base = { wide: true, reducedMotion: false, saveData: false, pausedBefore: false };
  it('autoplays only on wide screens with no reason to hold back', () => {
    expect(decideHeroVideo(base)).toEqual({ kind: 'autoplay' });
    expect(decideHeroVideo({ ...base, wide: false })).toEqual({ kind: 'static' });
    expect(decideHeroVideo({ ...base, wide: false, reducedMotion: true })).toEqual({ kind: 'static' });
    expect(decideHeroVideo({ ...base, reducedMotion: true })).toEqual({ kind: 'off', reason: 'reduced-motion' });
    expect(decideHeroVideo({ ...base, saveData: true })).toEqual({ kind: 'off', reason: 'save-data' });
    expect(decideHeroVideo({ ...base, pausedBefore: true })).toEqual({ kind: 'off', reason: 'paused-before' });
  });
  it('offers WebM first and the H.264 MP4 as the fallback', () => {
    expect(HERO_VIDEO_SOURCES.map((s) => s.type)).toEqual(['video/webm', 'video/mp4']);
  });
});

describe('HeroVideo', () => {
  let media: Record<string, boolean>;
  let play: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    media = { '(min-width: 768px)': true, '(prefers-reduced-motion: reduce)': false, '(prefers-reduced-data: reduce)': false };
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (q: string) => ({ matches: !!media[q], media: q, addEventListener: () => {}, removeEventListener: () => {} }),
    });
    play = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: play });
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: vi.fn() });
  });
  const poster = <span data-testid="poster" />;
  const mediaLayer = (c: HTMLElement) => c.querySelector('.landing-hero-media')!;

  it('wide screen: creates the muted looping video, plays it and offers Pause; pausing is remembered', async () => {
    const { container } = render(<HeroVideo poster={poster} />);
    const video = container.querySelector('video')!;
    expect(video).not.toBeNull();
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect([...video.querySelectorAll('source')].map((s) => s.getAttribute('type'))).toEqual(['video/webm', 'video/mp4']);
    expect(mediaLayer(container)).toHaveAttribute('aria-hidden', 'true');
    expect(play).toHaveBeenCalled();
    act(() => void fireEvent(video, new Event('playing')));
    expect(mediaLayer(container)).toHaveAttribute('data-video', 'playing');
    await userEvent.click(screen.getByRole('button', { name: 'Pause background video' }));
    expect(localStorage.getItem(HERO_VIDEO_PREF_KEY)).toBe('off');
    expect(screen.getByRole('button', { name: 'Play background video' })).toBeInTheDocument();
    expect(screen.getByTestId('poster')).toBeInTheDocument();
  });

  it('phones: the poster only, no video element and no control', () => {
    media['(min-width: 768px)'] = false;
    const { container } = render(<HeroVideo poster={poster} />);
    expect(container.querySelector('video')).toBeNull();
    expect(mediaLayer(container)).toHaveAttribute('data-video', 'static');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['reduced motion', () => void (media['(prefers-reduced-motion: reduce)'] = true)],
    ['data saver', () => void Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })],
    ['an earlier pause', () => localStorage.setItem(HERO_VIDEO_PREF_KEY, 'off')],
  ])('%s: nothing is created until the visitor presses Play', async (_name, arrange) => {
    arrange();
    const { container } = render(<HeroVideo poster={poster} />);
    expect(container.querySelector('video')).toBeNull();
    expect(play).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Play background video' }));
    expect(container.querySelector('video')).not.toBeNull();
    expect(play).toHaveBeenCalled();
    expect(localStorage.getItem(HERO_VIDEO_PREF_KEY)).toBeNull();
    Object.defineProperty(navigator, 'connection', { configurable: true, value: undefined });
  });

  it('a failed source removes the video and the control; the poster stays', () => {
    const { container } = render(<HeroVideo poster={poster} />);
    const sources = container.querySelectorAll('source');
    act(() => void fireEvent.error(sources[sources.length - 1]!));
    expect(container.querySelector('video')).toBeNull();
    expect(mediaLayer(container)).toHaveAttribute('data-video', 'failed');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('poster')).toBeInTheDocument();
  });

  it('autoplay blocked by the browser: poster with a Play control', async () => {
    play.mockImplementationOnce(() => Promise.reject(new DOMException('blocked', 'NotAllowedError')));
    render(<HeroVideo poster={poster} />);
    expect(await screen.findByRole('button', { name: 'Play background video' })).toBeInTheDocument();
  });
});

describe('SiteHeader', () => {
  const bar = () => document.querySelector('.site-account') as HTMLElement;

  it('while the session is unknown it offers neither Sign in nor a workspace (API mode)', () => {
    state.mode = 'api';
    state.auth = { status: 'loading', session: null };
    render(<SiteHeader />);
    expect(screen.getByRole('banner')).toHaveAttribute('data-account', 'pending');
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'My Grooveli' })).toBeNull();
    expect(bar()).toBeInTheDocument(); // the slot is still there (fixed width in CSS)
    expect(screen.getByRole('link', { name: 'Enter the city' })).toHaveAttribute('href', '/city/');
  });

  it('signed out and signed in (API mode), and the mock persona workspace', () => {
    state.mode = 'api';
    state.auth = { status: 'anonymous', session: null };
    const { unmount } = render(<SiteHeader />);
    expect(within(bar()).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(within(bar()).getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/signup');
    unmount();
    state.auth = { status: 'authenticated', session: SESSION };
    const second = render(<SiteHeader />);
    expect(within(bar()).getByRole('link', { name: 'My Grooveli' })).toHaveAttribute('href', homePathFor(SESSION as never));
    second.unmount();
    state.mode = 'mock';
    state.auth = null;
    state.session = { personaId: 'candidate' };
    render(<SiteHeader />);
    expect(within(bar()).getByRole('link', { name: 'My workspace' })).toBeInTheDocument();
  });

  it('lists every section, marks the current one and keeps Games', () => {
    state.pathname = '/games/chess';
    render(<SiteHeader />);
    const nav = screen.getByRole('navigation', { name: 'Main', hidden: true });
    const links = within(nav).getAllByRole('link', { hidden: true }).map((a) => a.textContent);
    expect(links.slice(0, 7)).toEqual(['Opportunities', 'Companies', 'Events & community', 'City directory', 'Games', 'How it works', 'Help']);
    expect(within(nav).getByRole('link', { name: 'Games', hidden: true })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('banner')).not.toHaveClass('site-header--landing');
  });

  it('menu button: expands, moves focus to the first link, closes on Escape and returns focus', async () => {
    render(<SiteHeader />);
    const toggle = screen.getByRole('button', { name: 'Menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'site-menu');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('site-menu')).toHaveAttribute('data-open', 'true');
    expect(screen.getByRole('link', { name: 'Opportunities' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
  });

  it('landing page: transparent header and dark footer modifiers only on /', () => {
    const { unmount } = render(
      <>
        <SiteHeader />
        <SiteFooter />
      </>,
    );
    expect(screen.getByRole('banner')).toHaveClass('site-header--landing');
    expect(screen.getByRole('contentinfo')).toHaveClass('site-footer--landing');
    unmount();
    state.pathname = '/opportunities';
    render(<SiteFooter />);
    expect(screen.getByRole('contentinfo')).not.toHaveClass('site-footer--landing');
  });
});

describe('landing page content', () => {
  it('one h1, the approved sections, and calls to action that keep their destinations', async () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
    const { default: HomePage } = await import('@/app/(public)/page');
    render(<HomePage />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Grooveli City']);
    for (const name of ['More than a destination.', 'A career platform you can walk around in.', 'Three connected ecosystems', 'Your city. Your next chapter.'])
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    const hero = screen.getByRole('region', { name: 'Grooveli City' });
    expect(within(hero).getByRole('link', { name: /Enter the city/ })).toHaveAttribute('href', '/city/');
    expect(within(hero).getByRole('link', { name: 'Browse opportunities' })).toHaveAttribute('href', '/opportunities');
    expect(within(hero).getByRole('link', { name: 'Start your journey' })).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Games & entertainment' })).toHaveAttribute('href', '/games');
    expect(screen.getByRole('link', { name: 'Set up an organisation →' })).toHaveAttribute('href', '/signup?type=organization');
    expect(screen.getByRole('link', { name: /Enter Grooveli City/ })).toHaveAttribute('href', '/city/');
    // Mock mode says so; no invented figures: the stats come from the fixtures.
    expect(screen.getByText('Demo build · synthetic data')).toBeInTheDocument();
    expect(screen.getByText('Open roles (synthetic)')).toBeInTheDocument();
    // The decorative hero media is hidden from assistive tech; the city screenshot is described.
    expect(document.querySelector('.landing-hero-media')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('img', { name: /Grooveli City by day/ })).toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull(); // jsdom has no wide screen: static poster
  });
});
