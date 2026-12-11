/**
 * G06.2 landing page and shared site header, on the API-mode production build with the backend
 * mocked in the browser (page.route): no network, no credentials, no hosted API.
 *
 * Covers the hero video policy (what is downloaded, when), its pause/play control and fallbacks,
 * text readability over every second of the footage, the shared header (no session-dependent
 * layout shift, menu keyboard behaviour) on the landing page and on other public pages, and a
 * 320–1920 px sweep. Screenshots (local evidence, gitignored): e2e/visual/out/g062-landing/.
 */
import { expect, test, type Browser, type BrowserContextOptions, type Page, type Route } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(__dirname, '..', 'visual', 'out', 'g062-landing');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:3100';
const WEBM = '/media/landing/grooveli-city-hero-v1.webm';
const MP4 = '/media/landing/grooveli-city-hero-v1.mp4';

const ok = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, message: 'OK' }) });
const fail = (status: number, code: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Not available', error: { code } }) });

/** Signed in as Ada (or signed out). The session answer is delayed so the header resolves after first paint, as on a real network. */
async function mockBackend(page: Page, signedIn: boolean) {
  if (signedIn) await page.context().addCookies([{ name: 'grooveli_session', value: 'mock-u1', url: BASE, httpOnly: true, sameSite: 'Lax' }]);
  const writes: string[] = [];
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    if (req.method() !== 'GET') writes.push(key);
    if (key === 'GET /health') return route.fulfill(ok({ status: 'ok' }));
    if (key === 'GET /auth/session') {
      await new Promise((r) => setTimeout(r, 400));
      return signedIn
        ? route.fulfill(ok({ user: { id: 'u1', displayName: 'Ada Lovelace', email: 'u1@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }))
        : route.fulfill(fail(401, 'UNAUTHENTICATED'));
    }
    if (key === 'GET /games') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ games: [{ id: 'chess', availability: 'available' }] }) });
    if (!signedIn && key !== 'GET /jobs' && key !== 'GET /organizations' && key !== 'GET /events') return route.fulfill(fail(401, 'UNAUTHENTICATED'));
    if (req.method() === 'GET') return route.fulfill(ok({ items: [], page: 1, pageSize: 20, total: 0 }));
    return route.fulfill(fail(404, 'NOT_FOUND'));
  });
  return writes;
}

type Opened = { page: Page; media: string[]; heavy: string[]; writes: string[] };
async function open(browser: Browser, opts: { signedIn?: boolean; viewport?: { width: number; height: number }; mobile?: boolean; context?: BrowserContextOptions } = {}): Promise<Opened> {
  const viewport = opts.viewport ?? { width: 1440, height: 900 };
  const ctx = await browser.newContext({ baseURL: BASE, viewport, ...(opts.mobile ? { deviceScaleFactor: 2, isMobile: true, hasTouch: true } : {}), ...opts.context });
  const page = await ctx.newPage();
  const writes = await mockBackend(page, !!opts.signedIn);
  const media: string[] = [];
  const heavy: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (u.includes('/media/landing/')) media.push(new URL(u).pathname);
    if (/three|\/city\/|\.glb|\.gltf|\.ktx2/i.test(u)) heavy.push(u);
  });
  page.on('websocket', (ws) => heavy.push(ws.url()));
  return { page, media, heavy, writes };
}

const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const heroMode = (page: Page) => page.locator('.landing-hero-media').getAttribute('data-video');
/** Lazy images below the fold load once they come near the viewport: scroll through before a full-page capture. */
async function loadLazyImages(page: Page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
}

/** CLS of the page load, with the share caused by the site header recorded separately; header height at first paint vs now. */
const OBSERVE_SHIFTS = () => {
  const w = window as unknown as { __cls: number; __header: number; __shifts: string[]; __headerFirst: number };
  w.__cls = 0;
  w.__header = 0;
  w.__shifts = [];
  w.__headerFirst = -1;
  type Shift = { value: number; hadRecentInput: boolean; sources?: { node?: Node; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as unknown as Shift[]) {
      if (e.hadRecentInput) continue;
      const header = (e.sources ?? []).some((x) => x.node instanceof Element && !!x.node.closest('.site-header') && (x.previousRect.y !== x.currentRect.y || x.previousRect.height !== x.currentRect.height));
      w.__cls += e.value;
      if (header) w.__header += e.value;
      w.__shifts.push(`${e.value.toFixed(3)} ${(e.sources ?? []).map((x) => (x.node instanceof Element ? `${x.node.tagName.toLowerCase()}.${String(x.node.className).slice(0, 40)}` : 'text')).join('|')}`);
    }
  }).observe({ type: 'layout-shift', buffered: true });
  document.addEventListener('DOMContentLoaded', () => {
    w.__headerFirst = document.querySelector('.site-header')?.getBoundingClientRect().height ?? -1;
  });
};
const readShifts = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __cls: number; __header: number; __shifts: string[]; __headerFirst: number };
    return { cls: w.__cls, header: w.__header, shifts: w.__shifts, headerFirst: w.__headerFirst, headerNow: document.querySelector('.site-header')?.getBoundingClientRect().height ?? -1 };
  });

test.describe.configure({ mode: 'serial' });

test('desktop: cinematic hero, one video format, pause remembered, no 3D city or game code', async ({ browser }) => {
  const { page, media, heavy, writes } = await open(browser, { signedIn: false });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Grooveli City' })).toBeVisible();
  expect(await page.locator('h1').count()).toBe(1);
  // Calls to action keep their destinations.
  await expect(page.locator('.landing-hero').getByRole('link', { name: /Enter the city/ })).toHaveAttribute('href', /\/city/);
  await expect(page.locator('.landing-hero').getByRole('link', { name: 'Browse opportunities' })).toHaveAttribute('href', '/opportunities');
  await expect(page.locator('.landing-hero').getByRole('link', { name: 'Start your journey' })).toHaveAttribute('href', '/signup');
  for (const [name, href] of [
    ['Careers & opportunities', '/opportunities'],
    ['Companies & businesses', '/companies'],
    ['Community & events', '/social'],
    ['Games & entertainment', '/games'],
  ])
    await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  await expect(page.getByRole('link', { name: 'Set up an organisation →' })).toHaveAttribute('href', '/signup?type=organization');
  await expect(page.getByRole('link', { name: 'Accessible city directory →' })).toHaveAttribute('href', '/city-directory');
  await expect(page.getByRole('heading', { name: 'Newest opportunities' })).toBeVisible();

  // The video plays muted, inline and looped; Chromium takes the WebM and never asks for the MP4.
  await expect.poll(() => heroMode(page), { timeout: 20_000 }).toBe('playing');
  const v = await page.locator('.landing-hero-video').evaluate((el: HTMLVideoElement) => ({ muted: el.muted, loop: el.loop, inline: el.playsInline, src: el.currentSrc, paused: el.paused, hidden: el.closest('[aria-hidden="true"]') !== null }));
  expect(v).toMatchObject({ muted: true, loop: true, inline: true, paused: false, hidden: true });
  expect(new URL(v.src).pathname).toBe(WEBM);
  expect(media.every((m) => m === WEBM)).toBe(true);
  expect(media).not.toContain(MP4);
  await page.screenshot({ path: resolve(OUT, 'desktop-hero.png') });

  // Pause: the control is a labelled button, the choice is remembered, and the next visit downloads nothing until Play.
  await page.getByRole('button', { name: 'Pause background video' }).click();
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeVisible();
  expect(await page.locator('.landing-hero-video').evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  media.length = 0;
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeVisible();
  await page.waitForTimeout(800);
  expect(media).toEqual([]);
  expect(await page.locator('.landing-hero-video').count()).toBe(0);
  await page.getByRole('button', { name: 'Play background video' }).click();
  await expect.poll(() => heroMode(page), { timeout: 20_000 }).toBe('playing');
  expect(media.length).toBeGreaterThan(0);

  await loadLazyImages(page);
  await page.screenshot({ path: resolve(OUT, 'desktop-full.png'), fullPage: true });
  expect(heavy).toEqual([]);
  expect(writes).toEqual([]);
  await page.context().close();
});

test('hero copy stays readable over every second of the footage and over the phone poster', async ({ browser }) => {
  test.setTimeout(180_000);
  const report: Record<string, number> = {};
  // Text sampled against the background actually rendered behind it (video frame + scrim), with the text hidden.
  const TEXT = [
    ['eyebrow', '.landing-hero .landing-eyebrow', '#22d3ee'],
    ['title', '.landing-hero h1', '#f1f5ff'],
    ['tagline', '.landing-hero-tagline', '#f1f5ff'],
    ['lead', '.landing-hero-lead', '#c9d3ec'],
    ['note', '.landing-hero-note', '#c9d3ec'],
    ['stats', '.landing-hero-stats dl', '#a9b6d3'],
  ] as const;
  const worstContrast = async (page: Page, label: string) => {
    const rects = await page.evaluate((sel) => sel.map((s) => document.querySelector(s)!.getBoundingClientRect().toJSON() as DOMRect), TEXT.map((t) => t[1]));
    const hero = (await page.locator('.landing-hero').boundingBox())!;
    await page.addStyleTag({ content: '.landing-hero-content, .landing-hero-video-toggle { visibility: hidden !important; }', }).then((h) => h.evaluate((el) => el.setAttribute('data-probe', '')));
    const png = await page.screenshot({ clip: hero });
    await page.evaluate(() => document.querySelectorAll('style[data-probe]').forEach((s) => s.remove()));
    const result = await page.evaluate(
      async ({ data, rects, hero, colors }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const scale = img.width / hero.width;
        const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        const lum = (r: number, gg: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
        const hex = (h: string) => lum(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16));
        return rects.map((r, i) => {
          const x = Math.max(0, Math.floor((r.x - hero.x) * scale));
          const y = Math.max(0, Math.floor((r.y - hero.y) * scale));
          const w = Math.min(c.width - x, Math.ceil(r.width * scale));
          const h = Math.min(c.height - y, Math.ceil(r.height * scale));
          const px = g.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data;
          let worst = 0;
          for (let p = 0; p < px.length; p += 4) worst = Math.max(worst, lum(px[p]!, px[p + 1]!, px[p + 2]!));
          const text = hex(colors[i]!);
          return (Math.max(text, worst) + 0.05) / (Math.min(text, worst) + 0.05);
        });
      },
      { data: png.toString('base64'), rects, hero, colors: TEXT.map((t) => t[2]) },
    );
    result.forEach((ratio, i) => {
      const key = `${TEXT[i]![0]}`;
      report[key] = Math.min(report[key] ?? Infinity, Math.round(ratio * 100) / 100);
      expect(ratio, `${TEXT[i]![0]} contrast over ${label}`).toBeGreaterThanOrEqual(4.5);
    });
  };

  // Desktop: pause the footage and step through it one second at a time (24 s loop).
  const desk = await open(browser, { viewport: { width: 1440, height: 900 } });
  await desk.page.goto('/');
  await expect.poll(() => heroMode(desk.page), { timeout: 20_000 }).toBe('playing');
  const duration = await desk.page.locator('.landing-hero-video').evaluate((el: HTMLVideoElement) => el.duration);
  expect(duration).toBeGreaterThan(20);
  for (let t = 0; t < duration; t += 1) {
    await desk.page.locator('.landing-hero-video').evaluate(
      (el: HTMLVideoElement, at) =>
        new Promise<void>((done) => {
          el.pause();
          el.addEventListener('seeked', () => requestAnimationFrame(() => requestAnimationFrame(() => done())), { once: true });
          el.currentTime = at;
        }),
      t,
    );
    await worstContrast(desk.page, `video t=${t}s`);
    if (t % 6 === 0) await desk.page.screenshot({ path: resolve(OUT, `readability-video-${String(t).padStart(2, '0')}s.png`) });
  }
  await desk.page.context().close();

  // Tablet width (the scrim covers proportionally more of a narrower hero) and the phone poster.
  for (const [w, h, mobile] of [[768, 1024, true], [390, 844, true], [320, 720, true]] as const) {
    const o = await open(browser, { viewport: { width: w, height: h }, mobile });
    await o.page.goto('/');
    await expect(o.page.getByRole('heading', { level: 1 })).toBeVisible();
    await o.page.waitForFunction(() => [...document.querySelectorAll('.landing-hero-poster img')].every((i) => (i as HTMLImageElement).complete));
    if (w >= 768) {
      await expect.poll(() => heroMode(o.page), { timeout: 20_000 }).toBe('playing');
      await o.page.locator('.landing-hero-video').evaluate((el: HTMLVideoElement) => el.pause());
    }
    await worstContrast(o.page, `${w}px hero`);
    await o.page.context().close();
  }
  writeFileSync(resolve(OUT, 'hero-contrast.json'), JSON.stringify({ minimumContrastRatio: report, threshold: 4.5 }, null, 2));
});

test('reduced motion and data saver: poster only, nothing downloaded until the visitor presses Play', async ({ browser }) => {
  const reduced = await open(browser, { context: { reducedMotion: 'reduce' } });
  await reduced.page.goto('/');
  await expect(reduced.page.getByRole('button', { name: 'Play background video' })).toBeVisible();
  expect(await heroMode(reduced.page)).toBe('off');
  await reduced.page.waitForTimeout(1000);
  expect(reduced.media).toEqual([]);
  expect(await reduced.page.locator('video').count()).toBe(0);
  await reduced.page.screenshot({ path: resolve(OUT, 'reduced-motion.png') });
  await reduced.page.getByRole('button', { name: 'Play background video' }).click();
  await expect.poll(() => heroMode(reduced.page), { timeout: 20_000 }).toBe('playing');
  await reduced.page.context().close();

  const saver = await open(browser);
  await saver.page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true, effectiveType: '4g' } }));
  await saver.page.goto('/');
  await expect(saver.page.getByRole('button', { name: 'Play background video' })).toBeVisible();
  await saver.page.waitForTimeout(1000);
  expect(saver.media).toEqual([]);
  await saver.page.context().close();
});

test('video failure keeps the poster and removes the control', async ({ browser }) => {
  const o = await open(browser);
  await o.page.route('**/media/landing/**', (r) => r.fulfill({ status: 404, body: '' }));
  await o.page.goto('/');
  await expect.poll(() => heroMode(o.page), { timeout: 20_000 }).toBe('failed');
  await expect(o.page.locator('.landing-hero-poster img')).toBeVisible();
  expect(await o.page.locator('video').count()).toBe(0);
  await expect(o.page.getByRole('button', { name: /background video/ })).toHaveCount(0);
  await expect(o.page.getByRole('heading', { level: 1, name: 'Grooveli City' })).toBeVisible();
  await o.page.screenshot({ path: resolve(OUT, 'video-failure.png') });
  await o.page.context().close();
});

test('phones: static poster (no video request), menu with keyboard support, signed in and signed out', async ({ browser }) => {
  for (const signedIn of [false, true]) {
    const tag = signedIn ? 'signed-in' : 'signed-out';
    const o = await open(browser, { signedIn, viewport: { width: 390, height: 844 }, mobile: true });
    await o.page.goto('/');
    await expect(o.page.getByRole('heading', { level: 1, name: 'Grooveli City' })).toBeVisible();
    await expect.poll(() => heroMode(o.page)).toBe('static');
    await expect(o.page.getByRole('button', { name: /background video/ })).toHaveCount(0);
    expect(await noHorizontalOverflow(o.page)).toBe(true);

    // The compact bar: brand, Enter the city and the menu button (≥ 44px target), nothing session-dependent.
    const header = o.page.locator('.site-header');
    await expect(header.getByRole('link', { name: 'Enter the city' })).toBeVisible();
    const toggle = header.getByRole('button', { name: 'Menu' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const box = (await toggle.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await expect(header.getByRole('link', { name: 'Opportunities' })).toBeHidden();
    await o.page.waitForTimeout(600); // session answered
    await o.page.screenshot({ path: resolve(OUT, `mobile-hero-${tag}.png`) });

    // Keyboard: open → focus moves to the first link; Escape closes and returns focus to the button.
    await toggle.focus();
    await o.page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const menu = o.page.getByRole('navigation', { name: 'Main' });
    await expect(menu.getByRole('link', { name: 'Opportunities' })).toBeFocused();
    for (const name of ['Companies', 'Events & community', 'City directory', 'Games', 'How it works', 'Help']) await expect(menu.getByRole('link', { name })).toBeVisible();
    if (signedIn) await expect(menu.getByRole('link', { name: 'My Grooveli' })).toHaveAttribute('href', /\//);
    else {
      await expect(menu.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
      await expect(menu.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/signup');
    }
    await o.page.screenshot({ path: resolve(OUT, `mobile-menu-${tag}.png`) });
    await o.page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();

    // A link in the menu navigates and closes it.
    await toggle.click();
    await menu.getByRole('link', { name: 'Games' }).click();
    await o.page.waitForURL('**/games');
    await expect(o.page.locator('.site-header').getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');

    if (!signedIn) {
      await o.page.goto('/');
      await loadLazyImages(o.page);
      await o.page.screenshot({ path: resolve(OUT, 'mobile-full.png'), fullPage: true });
    }
    expect(o.media, 'phones never download the hero video').toEqual([]);
    await o.page.context().close();
  }
});

test('shared header: no session-dependent layout shift and no overflow, 320–1920 px, landing and other public pages', async ({ browser }) => {
  test.setTimeout(420_000);
  const WIDTHS: [number, number][] = [[320, 720], [375, 812], [390, 844], [412, 915], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]];
  const PAGES: [string, string][] = [['landing', '/'], ['opportunities', '/opportunities'], ['games', '/games']];
  const results: Record<string, { cls: number; header: number; headerFirst: number; headerNow: number }> = {};
  for (const signedIn of [false, true]) {
    for (const [width, height] of WIDTHS) {
      const o = await open(browser, { signedIn, viewport: { width, height }, mobile: width < 768 });
      await o.page.addInitScript(OBSERVE_SHIFTS);
      for (const [name, path] of PAGES) {
        const key = `${name}@${width}-${signedIn ? 'in' : 'out'}`;
        await o.page.goto(path);
        await expect(o.page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
        // Wait for the session to resolve (the header shows its final account state).
        await expect(o.page.locator('.site-header')).not.toHaveAttribute('data-account', 'pending', { timeout: 15_000 });
        await o.page.waitForTimeout(500);
        const s = await readShifts(o.page);
        results[key] = { cls: Math.round(s.cls * 1000) / 1000, header: Math.round(s.header * 1000) / 1000, headerFirst: s.headerFirst, headerNow: s.headerNow };
        expect(s.header, `${key} header shift: ${s.shifts.join(' ; ')}`).toBe(0);
        expect(s.headerNow, `${key} header height first paint → settled`).toBe(s.headerFirst);
        if (name !== 'games') expect(s.cls, `${key} CLS: ${s.shifts.join(' ; ')}`).toBeLessThan(0.1); // the Games Hub's own content is covered by the G06.1 suite
        expect(await noHorizontalOverflow(o.page), key).toBe(true);
        if (width >= 1200) {
          // Wide header: every section link is visible in one row and the account slot is fixed.
          await expect(o.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Games' })).toBeVisible();
          await expect(o.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Help' })).toBeVisible();
          await expect(o.page.locator('.site-header').getByRole('link', { name: signedIn ? 'My Grooveli' : 'Get started' })).toBeVisible();
        }
        if (name === 'landing') {
          await expect(o.page.locator('.landing-hero .landing-hero-actions').getByRole('link', { name: /Enter the city/ })).toBeVisible();
          if (width === 768 || width === 1024) await o.page.screenshot({ path: resolve(OUT, `tablet-${width}-${signedIn ? 'in' : 'out'}.png`) });
        }
        if (width === 390 && signedIn && name !== 'landing') await o.page.screenshot({ path: resolve(OUT, `header-${name}-390-signed-in.png`) });
        if (width === 1440 && signedIn && name !== 'landing') await o.page.screenshot({ path: resolve(OUT, `header-${name}-1440-signed-in.png`) });
      }
      expect(o.heavy.filter((u) => !u.includes('/games')), `@${width}`).toEqual([]);
      await o.page.context().close();
    }
  }
  writeFileSync(resolve(OUT, 'layout-shift.json'), JSON.stringify(results, null, 2));
});

test('keyboard: skip link, header and hero actions in order with visible focus', async ({ browser }) => {
  const o = await open(browser, { signedIn: false });
  await o.page.goto('/');
  await expect(o.page.locator('.site-header')).toHaveAttribute('data-account', 'signed-out', { timeout: 15_000 });
  await o.page.keyboard.press('Tab');
  await expect(o.page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  const order: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    await o.page.keyboard.press('Tab');
    const f = await o.page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      // Experience cards draw the ring around the whole card (the link is stretched over it).
      const style = getComputedStyle(el.closest('.landing-experience') ?? el);
      return { name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim(), outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 };
    });
    order.push(f.name);
    expect(f.outline, `visible focus on ${f.name}`).toBe(true);
  }
  expect(order.slice(0, 14)).toEqual([
    'Grooveli home',
    'Opportunities',
    'Companies',
    'Events & community',
    'City directory',
    'Games',
    'How it works',
    'Help',
    'Enter the city',
    'Sign in',
    'Get started',
    'Enter the city',
    'Browse opportunities',
    'Start your journey',
  ]);
  // The video control follows the hero copy.
  expect(order[14]).toBe('Pause background video');
  await o.page.context().close();
});
