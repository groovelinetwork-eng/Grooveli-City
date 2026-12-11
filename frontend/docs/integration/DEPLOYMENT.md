# Deployment configuration

This page lists the environment for each data mode, the Vercel variables, and the hosting constraints for the integration layer. Deployment settings are changed by the project owner; this document only describes them.

## Configuration per mode

| Variable | Exposure | Local mock | Local API | Production mock (current public site) | API-mode preview | Future production API |
|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_DATA_MODE` | browser (build-time) | unset or `mock` | `api` | **`mock` (required)** | `api` | **`api` (required)** |
| `VITE_DATA_MODE` | browser (build-time, city) | unset or `mock` | `api` | **`mock` (required)** | `api` | **`api` (required)** |
| `API_PROXY_TARGET` | **server only** | — | `https://grooveli-city.onrender.com` or `http://localhost:4000` | — | `https://grooveli-city.onrender.com` | production backend origin (https) |
| `API_PROXY_TIMEOUT_MS` | server only | — | optional (default 55000, max 55000) | — | optional | optional |
| `NEXT_PUBLIC_API_BASE_URL` | browser | default `/api/v1` | default `/api/v1` | default | default | default (keep the same-origin proxy) |
| `NEXT_PUBLIC_API_TIMEOUT_MS` / `VITE_API_TIMEOUT_MS` | browser | optional warm-read timeout (default 20000, max 60000) | optional | — | optional | optional |
| `NEXT_PUBLIC_ENABLE_INTEGRATION_HARNESS` | browser | — (always on in development) | — | **unset** | `true` only if wanted | **unset** |
| `NEXT_PUBLIC_CITY_URL`, `VITE_WEB_URL` | browser | defaults | defaults | as today | the preview's own URL for `VITE_WEB_URL` | as today |

Where each local setting goes:
- **Web:** `frontend/web/.env.local`.
- **City:** `frontend/city/.env.local`. The city needs its own `VITE_DATA_MODE`, and `API_PROXY_TARGET` only for standalone `:3001` development.

Both files are git-ignored. Never put test-account credentials in them; seed verification credentials stay in `frontend/seed-preparation/.env.verification.local`.

**Build guard:** when `VERCEL_ENV=production` (or `GROOVELI_DEPLOY_ENV=production`), the builds stop with a clear error if:
- the data mode is unset; or
- the mode is `api` with the same-origin proxy and `API_PROXY_TARGET` is missing.

Previews and local builds default to `mock` when unset.

**`VITE_WEB_URL` (city → web links).** When it is unset, development uses `http://localhost:3000`. Production builds use the page's own origin, because the deployed city is served by the web app under `/city/`. A production city therefore never silently links to localhost. A city deployed standalone on a different origin must set `VITE_WEB_URL` to the web app's https origin. Invalid values (not absolute http(s), or containing credentials) are ignored.

## Vercel (project root `frontend/web`, see `frontend/web/vercel.json`)

The Vercel build compiles the city with the same environment, so set the `VITE_*` variables on the web project too.

**Production environment (now):**
```
NEXT_PUBLIC_DATA_MODE=mock
VITE_DATA_MODE=mock
```
Required: without them the next production build fails by design (D59).

**Preview environment (to try API mode):**
```
NEXT_PUBLIC_DATA_MODE=api
VITE_DATA_MODE=api
API_PROXY_TARGET=https://grooveli-city.onrender.com     # server-side; not NEXT_PUBLIC_
NEXT_PUBLIC_ENABLE_INTEGRATION_HARNESS=true             # optional, previews only
```

The backend needs no CORS change for proxied traffic: the browser only talks to the frontend origin.

## Timeouts and cold starts

| Item | Value | Status |
|---|---|---|
| Render cold start | 57–62 s (62.2 s for `/health` on 2026-11-28) | **Observed** |
| Warm response time | 0.5–2.5 s | **Observed** |
| Proxy upstream timeout | 55 s | Implemented, unit-tested |
| Proxy route `maxDuration` | 60 s (`src/app/api/v1/[...path]/route.ts`) | Implemented. **Unverified on Vercel.** 60 s is within the documented maximum of every Vercel plan, including Hobby without Fluid compute. Confirm in the project's Functions settings. |
| Browser cold-start budget | 60 s (> proxy, so the proxy's 504 arrives first) | Implemented, unit-tested |
| Readiness before auth | `client.ensureReady()`: one `GET /health`, ≤ 2 attempts, no polling | Implemented, unit-tested; used from Step 2 |

**Effect of a cold start:** the first read returns a retryable 504 after about 55 s and succeeds on retry, about 60–65 s in total. The UI shows "Waking up the Grooveli server…" from 4 s.

**Avoiding the wait:** for demos, wake the server deliberately beforehand (open the site once), or use an always-on backend instance. The frontend does not keep the server awake.

## Verified vs unverified

**Verified locally (2026-11-28/29):**
- API mode through `next dev` and the Vite dev proxy against the live backend: read-only, no credentials.
- The production build serves `/dev/integration` as 404.
- An unconfigured proxy answers 503.
- Proxy policy: unit tests.

**Not verified:**
- Behaviour on Vercel: function duration, request-body limit, CDN treatment of proxied responses.
- Browser login through the proxy (Step 2).
- How Render handles a request held for the full 55 s.

## API-mode preview smoke test (manual, after deploying a preview)

Use the preview environment variables above. Use one test account per check, and at most a handful of logins: the backend allows 10 per 15 minutes per IP and email, and all proxied traffic shares the preview's IP.

1. **Public connectivity:** open `/api/v1/jobs?pageSize=1` (or `/dev/integration` if the harness is enabled). Expect JSON with `success: true`; the first request may take about 60 s.
2. **Cookie:** sign in. In devtools → Application → Cookies, `grooveli_session` should be on the **preview host** (no Render domain), with `HttpOnly`, `Secure` and `SameSite=Lax`. Don't copy its value.
3. **Login:** a candidate lands on `/app` ("Welcome, …"); a member with memberships lands on `/select-organization`.
4. **Restoration:** reload, and open the app in a new tab. You should still be signed in.
5. **Protected routes:** in a private window, `/app` should redirect to `/login?next=%2Fapp`.
6. **Organisation selection** (only when authorised to switch live): choose an organisation and land on `/org` with the right roles.
7. **City:** `/city/` should show your name in the identity chip, or "Guest" with a sign-in link when signed out.
8. **Logout:** you should land on `/login?signedOut=1`; `/api/v1/auth/session` returns 401, and the Back button doesn't show private content.
9. **Function duration:** if a cold request fails at about 10–15 s instead of about 55 s, the project's function limit is below 60 s; raise it (Functions settings) or wake the backend before demos.

Local equivalent: `pnpm --filter @grooveli/frontend-e2e build:api`, then `test:api` (mocked backend) and `test:api:live` (2 real logins).

## Deployment constraints (not solved in Step 1)

1. **Upload size.** Vercel functions accept request bodies up to about 4.5 MB (platform limit, not tested here). The backend accepts CVs up to 5 MB and HR documents up to 10 MB. Large uploads through the proxy will fail until the backend offers a direct-upload path, or uploads use another route. Owner: Step 7 plus the backend team.
2. **Rate-limit identity.** The backend's login throttle (10 per 15 min per IP and email) and global limit (120/min per IP) see the frontend's egress IP for every proxied user. The proxy deliberately does not forward client-supplied `X-Forwarded-For`, so clients can't spoof their identity.
   - Before real traffic, the backend team should decide how to identify clients behind the trusted proxy.
   - One option is a proxy-set client-IP header that the backend trusts only from the proxy.
   - Owner: the backend team, before production API mode.
   - Update (G02): the backend now trusts `x-grooveli-client-ip` only with a matching `x-grooveli-proxy-secret`, and signed-in requests are limited per user. The proxy supports this; see "Games and visitor-IP forwarding" below.
3. **Cookie `Secure` on plain HTTP.** Browsers accept `Secure` cookies on `http://localhost` only. Use localhost or HTTPS for API-mode testing.
4. **Cold starts** on the free tier (see above).
5. **Seed data issues** BCR-01…07 (see `frontend/seed-preparation/BACKEND_CORRECTION_REQUESTS.md`) before any public API-mode use. BCR-07 is the shared test password.

## Games and visitor-IP forwarding (G02)

Full details: `frontend/docs/GAMES_FOUNDATION_REPORT.md`.

**Visitor IP for signed-out rate limits (optional, server-only).** The proxy forwards the visitor IP only when both values are set. Otherwise it sends nothing extra.
```
PROXY_SHARED_SECRET=<the same value as on the backend; at least 32 characters; set in the host's encrypted settings>
API_PROXY_CLIENT_IP_HEADER=x-real-ip      # Vercel sets this header; x-vercel-forwarded-for is also accepted
```
- Never put the secret in a `NEXT_PUBLIC_*` variable, in `.env.example` or in source control.
- The proxy strips any `x-grooveli-client-ip` or `x-grooveli-proxy-secret` sent by a browser.
- It reads the IP only from the configured platform header, and only a single valid IP address.
- It sends the secret only to `API_PROXY_TARGET`, and never follows redirects.
- Hosts other than Vercel must not set `API_PROXY_CLIENT_IP_HEADER` unless the host overwrites that header itself.

**Games live channel (optional, public).**
```
NEXT_PUBLIC_GAMES_REALTIME_ORIGIN=wss://<backend host>    # origin only; unset = HTTP polling only
```
- The browser connects to the backend directly, because the proxy cannot carry WebSockets. Add the frontend origin to the backend's `CORS_ORIGINS`.
- Decide on the 60-second abandonment rule before enabling it (see the report, section 10).
