'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getPersona } from '@grooveli/frontend-domain';
import { useDemoStore, useHydrated } from '@/lib/store/store';
import { useCityHref } from '@/lib/city-link';
import { config } from '@/lib/config';
import { homePathFor } from '@grooveli/frontend-domain/api';
import { useOptionalAuth } from '@/lib/auth/api-auth';

const LINKS = [
  { href: '/opportunities', label: 'Opportunities' },
  { href: '/companies', label: 'Companies' },
  { href: '/social', label: 'Events & community' },
  { href: '/city-directory', label: 'City directory' },
  { href: '/games', label: 'Games' },
  { href: '/about', label: 'How it works', group: 'support' },
  { href: '/help', label: 'Help', group: 'support' },
];

/** The header switches from the compact bar (Enter the city + menu button) to the full navigation here. */
const WIDE_QUERY = '(min-width: 1200px)';

type Account = { kind: 'pending' } | { kind: 'signed-out' } | { kind: 'signed-in'; href: string; label: string };

/**
 * Which account actions the header offers. While the session is still being checked the header
 * shows neither "Sign in" nor the workspace link, so a signed-in visitor never sees a sign-in
 * prompt flash past; the space for the actions is reserved either way (no layout shift).
 */
function useHeaderAccount(): Account {
  const hydrated = useHydrated();
  const session = useDemoStore((s) => s.session);
  const auth = useOptionalAuth();
  if (config.dataMode === 'api') {
    if (auth?.session) return { kind: 'signed-in', href: homePathFor(auth.session), label: 'My Grooveli' };
    if (!auth || auth.status === 'loading' || auth.status === 'revalidating') return { kind: 'pending' };
    return { kind: 'signed-out' };
  }
  // The demo persona is a mock-mode concept only; it is known once the demo store has rehydrated.
  if (!hydrated) return { kind: 'pending' };
  const persona = session ? getPersona(session.personaId) : null;
  return persona ? { kind: 'signed-in', href: persona.home, label: 'My workspace' } : { kind: 'signed-out' };
}

function AccountActions({ account, where }: { account: Account; where: 'bar' | 'menu' }) {
  if (account.kind === 'pending') {
    return where === 'menu' ? (
      <p className="site-account-pending" role="status">
        Checking your account…
      </p>
    ) : (
      <span className="site-account-pending" aria-hidden="true" />
    );
  }
  if (account.kind === 'signed-in') {
    return (
      <Link className="btn btn-sm btn-primary" href={account.href}>
        {account.label}
      </Link>
    );
  }
  return (
    <>
      <Link className="btn btn-sm btn-ghost site-signin" href="/login">
        Sign in
      </Link>
      <Link className="btn btn-sm btn-primary" href="/signup">
        Get started
      </Link>
    </>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  const cityHref = useCityHref();
  const account = useHeaderAccount();
  const landing = pathname === '/';
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) toggleRef.current?.focus();
  }, []);

  // A navigation closes the menu.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    // Opening moves focus to the first link; Escape, a click outside or growing to the wide layout closes it.
    navRef.current?.querySelector<HTMLElement>('a[href]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(true);
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!navRef.current?.contains(t) && !toggleRef.current?.contains(t)) close(false);
    };
    const wide = window.matchMedia(WIDE_QUERY);
    const onWide = () => wide.matches && close(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    wide.addEventListener('change', onWide);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      wide.removeEventListener('change', onWide);
    };
  }, [open, close]);

  return (
    <header className={`site-header${landing ? ' site-header--landing' : ''}`} data-account={account.kind}>
      <div className="container site-header-bar">
        <Link href="/" className="logo" aria-label="Grooveli home">
          <span className="logo-mark" aria-hidden="true">
            <img src="/images/GC-Logo.png" alt="Grooveli" />
          </span>
          Grooveli
        </Link>
        <nav id="site-menu" ref={navRef} aria-label="Main" className="site-nav" data-open={open ? 'true' : undefined}>
          <ul className="site-nav-links">
            {LINKS.map((l) => (
              <li key={l.href} className={l.group === 'support' ? 'site-nav-support' : undefined}>
                <Link href={l.href} aria-current={pathname === l.href || pathname.startsWith(`${l.href}/`) ? 'page' : undefined}>
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
          {/* The menu repeats the account actions (the compact bar has room only for Enter the city). */}
          <div className="site-nav-account">
            <AccountActions account={account} where="menu" />
          </div>
        </nav>
        <div className="site-header-actions">
          <a className="btn btn-sm site-enter-city" href={cityHref}>
            Enter the city
          </a>
          <div className="site-account">
            <AccountActions account={account} where="bar" />
          </div>
          <button
            ref={toggleRef}
            type="button"
            className="site-menu-toggle"
            aria-expanded={open}
            aria-controls="site-menu"
            onClick={() => setOpen((v) => !v)}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              {open ? (
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
              ) : (
                <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
              )}
            </svg>
            <span className="sr-only">Menu</span>
          </button>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const landing = usePathname() === '/';
  return (
    <footer className={`site-footer${landing ? ' site-footer--landing' : ''}`}>
      <div className="container">
        <span>
          © 2026 Grooveli Network Technology Ltd. ·{' '}
          {config.dataMode === 'mock'
            ? 'Demo build — all people, companies, jobs and figures are synthetic.'
            : 'Live data comes from the Grooveli API; areas not yet connected are marked as coming to live mode.'}
        </span>
        <nav aria-label="Legal" className="row">
          <Link href="/legal/terms">Terms</Link>
          <Link href="/legal/privacy">Privacy</Link>
          <Link href="/help">Help</Link>
        </nav>
      </div>
    </footer>
  );
}
