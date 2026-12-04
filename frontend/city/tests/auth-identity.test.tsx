import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_AVATAR } from '@grooveli/frontend-domain/public';

// VITE_DATA_MODE=api: identity from the backend session via GET /city/me (same-origin proxy).
vi.mock('../src/app/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/config')>();
  return { ...actual, cityConfig: { ...actual.cityConfig, dataMode: 'api', webUrl: 'http://localhost:3000' } };
});
vi.mock('../src/scene/CityCanvas', async () => ({ default: (await import('./canvasStub')).CanvasStub }));

const { App } = await import('../src/app/App');
const { citySignInHref, identityFromVisitor } = await import('../src/services/identity');

let me: () => Response | Promise<Response>;
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data, message: 'OK' }), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/v1/city/me') return me();
      return new Response(JSON.stringify({ success: false, message: 'x', error: { code: 'NOT_FOUND' } }), { status: 404, headers: { 'content-type': 'application/json' } });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const visitorA = { displayName: 'Ada Lovelace', level: 4, levelProgress: 0.5, avatar: DEFAULT_AVATAR };
/** Synchronous same-process BroadcastChannel: every other instance receives each message immediately. */
class SyncBroadcastChannel {
  static channels = new Set<SyncBroadcastChannel>();
  listeners = new Set<(event: MessageEvent) => void>();
  constructor(public name: string) {
    SyncBroadcastChannel.channels.add(this);
  }
  postMessage(data: unknown) {
    for (const c of SyncBroadcastChannel.channels) if (c !== this && c.name === this.name) for (const l of c.listeners) l({ data } as MessageEvent);
  }
  addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.add(listener as (event: MessageEvent) => void);
  }
  removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.delete(listener as (event: MessageEvent) => void);
  }
  close() {
    SyncBroadcastChannel.channels.delete(this);
  }
}
function useSyncChannel() {
  SyncBroadcastChannel.channels.clear();
  vi.stubGlobal('BroadcastChannel', SyncBroadcastChannel);
}

describe('city session continuity (API mode)', () => {
  it('gates identity during a cross-tab auth event and rejects a late pre-event response', async () => {
    class TestBroadcastChannel {
      static channels = new Set<TestBroadcastChannel>();
      listeners = new Set<(event: MessageEvent) => void>();
      constructor(public name: string) { TestBroadcastChannel.channels.add(this); }
      postMessage(data: unknown) {
        for (const channel of TestBroadcastChannel.channels) {
          if (channel !== this) for (const listener of channel.listeners) listener({ data } as MessageEvent);
        }
      }
      addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        this.listeners.add(listener as (event: MessageEvent) => void);
      }
      removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        this.listeners.delete(listener as (event: MessageEvent) => void);
      }
      close() { TestBroadcastChannel.channels.delete(this); }
    }
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
    let finishOld: ((response: Response) => void) | null = null;
    let attempt = 0;
    me = () => {
      attempt += 1;
      return attempt === 1
        ? new Promise<Response>((resolve) => { finishOld = resolve; })
        : ok(null);
    };
    const { createAuthChannel } = await import('@grooveli/frontend-domain/api');
    render(<App search="" webgl />);
    expect(await screen.findByText(/Checking sign-in/)).toBeInTheDocument();
    act(() => createAuthChannel().post('signed-out'));
    expect(await screen.findByText(/Checking sign-in/)).toBeInTheDocument();
    await act(async () => finishOld?.(ok({ displayName: 'Old User', level: 9, levelProgress: 0.5, avatar: DEFAULT_AVATAR })));
    expect(screen.queryByText(/Old User/)).toBeNull();
  });
  it('two-phase logout: identity hides at begin, stays signed out after completion, and a stale focus refetch cannot restore it; public content stays', async () => {
    useSyncChannel();
    let calls = 0;
    me = () => ((calls += 1), ok(visitorA));
    const { createAuthChannel } = await import('@grooveli/frontend-domain/api');
    const { focusManager } = await import('@tanstack/react-query');
    const view = render(<App search="" webgl />);
    expect(await screen.findByRole('link', { name: /Ada Lovelace/ })).toBeInTheDocument();
    const raw = createAuthChannel();
    act(() => raw.post('logout-begin', 't-city'));
    expect(await screen.findByText(/Checking sign-in/)).toBeInTheDocument();
    expect(screen.queryByText(/Ada Lovelace/)).toBeNull();
    expect(screen.getByRole('region', { name: 'City controls' })).toBeInTheDocument(); // public exploration continues
    act(() => raw.post('logout-complete', 't-city'));
    expect(await screen.findByRole('link', { name: /^Guest/ })).toBeInTheDocument();
    // The backend still answers with the old visitor (e.g. an unconfirmed logout); a focus refetch must not show it.
    view.rerender(<App search="" webgl />);
    const before = calls;
    const realNow = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(realNow + 10 * 60_000); // past the visitor query's staleTime
    try {
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await waitFor(() => expect(calls).toBeGreaterThan(before));
      await act(async () => {});
    } finally {
      clock.mockRestore();
      focusManager.setFocused(undefined);
    }
    expect(screen.queryByText(/Ada Lovelace/)).toBeNull();
    expect(screen.getByRole('link', { name: /^Guest/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'City controls' })).toBeInTheDocument();
  });

  it('a newer sign-in (user B) is not hidden by obsolete logout events of user A', async () => {
    useSyncChannel();
    let current = visitorA;
    me = () => ok(current);
    const { createAuthChannel } = await import('@grooveli/frontend-domain/api');
    render(<App search="" webgl />);
    expect(await screen.findByRole('link', { name: /Ada Lovelace/ })).toBeInTheDocument();
    const raw = createAuthChannel();
    act(() => raw.post('logout-begin', 't-a'));
    expect(await screen.findByText(/Checking sign-in/)).toBeInTheDocument();
    current = { ...visitorA, displayName: 'Grace Hopper' };
    act(() => raw.post('signed-in'));
    expect(await screen.findByRole('link', { name: /Grace Hopper/ })).toBeInTheDocument();
    act(() => raw.post('logout-complete', 't-a'));
    act(() => raw.post('logout-failed', 't-a'));
    await act(async () => {});
    expect(screen.getByRole('link', { name: /Grace Hopper/ })).toBeInTheDocument();
    expect(screen.queryByText(/Checking sign-in/)).toBeNull();
  });

  it('stops waiting when a logout completion never arrives and shows a guest, not the old identity', async () => {
    useSyncChannel();
    const { createAuthChannel, logoutTiming } = await import('@grooveli/frontend-domain/api');
    const original = logoutTiming.recoveryMs;
    logoutTiming.recoveryMs = 40;
    try {
      me = () => ok(visitorA);
      render(<App search="" webgl />);
      expect(await screen.findByRole('link', { name: /Ada Lovelace/ })).toBeInTheDocument();
      act(() => createAuthChannel().post('logout-begin', 't-lost'));
      expect(await screen.findByText(/Checking sign-in/)).toBeInTheDocument();
      expect(await screen.findByRole('link', { name: /^Guest/ })).toBeInTheDocument();
      expect(screen.queryByText(/Ada Lovelace/)).toBeNull();
      expect(screen.getByRole('region', { name: 'City controls' })).toBeInTheDocument();
    } finally {
      logoutTiming.recoveryMs = original;
    }
  });

  it('shows the signed-in visitor from GET /city/me and ignores ?avatar= and the demo bridge', async () => {
    me = () => ok({ displayName: 'Tolu Adebayo', level: 3, levelProgress: 0.25, avatar: DEFAULT_AVATAR });
    localStorage.setItem('grooveli.city-bridge.v1', JSON.stringify({ version: 1, displayName: 'Demo Persona', level: 9, levelProgress: 0.5, avatar: DEFAULT_AVATAR, publicOrgUpdates: {}, updatedAt: new Date().toISOString() }));
    render(<App search="?avatar=1-1-1-1-1-1-1" webgl />);
    const chip = await screen.findByRole('link', { name: /Tolu Adebayo, career level 3/ });
    expect(new URL(chip.getAttribute('href')!).pathname).toBe('/app'); // personal home; organisation choice happens there
    expect(screen.queryByText('Demo Persona')).toBeNull();
  });

  it('a signed-out visitor is a guest whose sign-in returns to the same place in the city', async () => {
    me = () => ok(null);
    render(<App search="?district=tech" webgl />);
    const chip = await screen.findByRole('link', { name: /^Guest/ });
    expect(chip.getAttribute('href')).toBe('http://localhost:3000/login?next=%2Fcity%2F%3Fdistrict%3Dtech');
  });

  it('keeps identity unknown when the session request fails', async () => {
    me = () => Promise.reject(new TypeError('offline'));
    render(<App search="" webgl />);
    expect(screen.getByRole('region', { name: 'City controls' })).toBeInTheDocument();
    expect(screen.getByText(/Checking sign-in/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Checking sign-in/)).toBeNull(), { timeout: 15_000 });
    expect(screen.getByRole('link', { name: /Sign-in unavailable/ })).toBeInTheDocument();
  }, 20_000);

  it('identity helpers never expose more than name, level and avatar', () => {
    expect(identityFromVisitor(undefined, 'pending').source).toBe('checking');
    expect(identityFromVisitor(null, 'success')).toMatchObject({ displayName: 'Guest', source: 'guest' });
    expect(identityFromVisitor(undefined, 'error').source).toBe('unavailable');
    const id = identityFromVisitor({ displayName: 'A', level: 2, levelProgress: 0.5, avatar: DEFAULT_AVATAR, avatarFromProfile: true }, 'success');
    expect(Object.keys(id).sort()).toEqual(['avatar', 'displayName', 'level', 'levelProgress', 'source']);
    expect(citySignInHref('https://grooveli.example/', '')).toBe('https://grooveli.example/login?next=%2Fcity%2F');
    expect(citySignInHref('https://grooveli.example/', '?district=tech&token=secret')).toBe('https://grooveli.example/login?next=%2Fcity%2F%3Fdistrict%3Dtech');
  });
});
