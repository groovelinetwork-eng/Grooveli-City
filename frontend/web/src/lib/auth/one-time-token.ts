'use client';

/**
 * One-time tokens from emailed links (`/verify-email?token=…`, `/reset-password?token=…`).
 *
 * The token is read once, kept only in component memory and removed from the
 * address bar and history entry. It is never written to storage, logged or put
 * back into a URL. Other query parameters and the fragment are kept.
 */
import { useEffect, useRef, useState } from 'react';
import { isPlausibleToken } from '@grooveli/frontend-domain/api';

/** Splits a URL into its `token` value and the same URL without it (null when there was no token parameter). */
export function takeTokenFromUrl(href: string): { token: string | null; cleaned: string | null } {
  const url = new URL(href);
  if (!url.searchParams.has('token')) return { token: null, cleaned: null };
  const token = url.searchParams.get('token');
  url.searchParams.delete('token');
  return { token, cleaned: `${url.pathname}${url.search}${url.hash}` };
}

/**
 * `undefined` until read on the client, then the token or `null` (missing or malformed).
 *
 * React Strict Mode (development) runs mount effects twice on the same instance.
 * By the second run the token is already gone from the address bar, so the first
 * capture is kept in a ref instead of being read again.
 */
export function useOneTimeToken(): string | null | undefined {
  const captured = useRef<{ token: string | null } | null>(null);
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!captured.current) {
      const { token: raw, cleaned } = takeTokenFromUrl(window.location.href);
      captured.current = { token: isPlausibleToken(raw) ? raw : null };
      if (cleaned !== null) window.history.replaceState(window.history.state, '', cleaned);
    }
    setToken(captured.current.token);
  }, []);
  return token;
}
