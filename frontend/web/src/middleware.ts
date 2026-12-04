import { NextRequest, NextResponse } from 'next/server';

/**
 * UX ROUTING ONLY — NOT SECURITY.
 * Reads the demo persona cookie to send signed-out visitors to /login and
 * signed-in visitors away from auth pages. Anyone can set this cookie; real
 * authentication/authorization is owned by the backend (open decision).
 *
 * API mode: see the branch below — the demo cookie is ignored and the backend
 * session decides (AuthBoundary). The city (/city) is intentionally not gated: it only renders public-safe
 * projections and supports guest exploration.
 */
const DEMO_COOKIE = 'grooveli_demo_session';
const PERSONAS = new Set(['candidate', 'org-admin', 'hr-manager', 'recruiter', 'payroll-officer', 'employee']);
const HOME: Record<string, string> = {
  candidate: '/app',
  'org-admin': '/org',
  'hr-manager': '/org/people',
  recruiter: '/org/recruitment',
  'payroll-officer': '/org/payroll',
  employee: '/org/me',
};
const protectedPrefixes = ['/app', '/org', '/onboarding', '/dashboard'];
const authRoutes = ['/login', '/signup'];

/** API mode. Kept in sync with lib/auth/route-access.ts PROTECTED_PREFIXES (tests/auth.test.tsx). */
export const API_PROTECTED_PREFIXES = ['/org', '/app', '/account', '/select-organization', '/onboarding', '/dashboard'];
/** The backend session cookie (httpOnly; set through the same-origin proxy). Only its presence is checked. */
export const BACKEND_SESSION_COOKIE = 'grooveli_session';

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // API mode: the demo cookie is ignored. No network call is made here (a
  // cold backend must not block navigation): a protected route with no
  // backend session cookie at all cannot be signed in, so it goes to /login
  // immediately. A present cookie proves nothing — the client AuthBoundary
  // confirms the session with GET /auth/session before rendering anything private.
  if (process.env.NEXT_PUBLIC_DATA_MODE?.trim() === 'api') {
    const protectedApi = API_PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    if (protectedApi && !request.cookies.get(BACKEND_SESSION_COOKIE)?.value) {
      const url = new URL('/login', request.url);
      url.searchParams.set('next', `${pathname}${search}`.slice(0, 200));
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }
  const raw = request.cookies.get(DEMO_COOKIE)?.value;
  const persona = raw && PERSONAS.has(raw) ? raw : null;

  if (protectedPrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    if (!persona) {
      const url = new URL('/login', request.url);
      url.searchParams.set('next', `${pathname}${search}`.slice(0, 200));
      return NextResponse.redirect(url);
    }
    if (pathname === '/dashboard') {
      return NextResponse.redirect(new URL(HOME[persona] ?? '/app', request.url));
    }
  }

  if (authRoutes.includes(pathname) && persona && !request.nextUrl.searchParams.has('switch')) {
    return NextResponse.redirect(new URL(HOME[persona] ?? '/app', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/app/:path*', '/org/:path*', '/onboarding/:path*', '/dashboard', '/login', '/signup', '/account/:path*', '/select-organization'],
};
