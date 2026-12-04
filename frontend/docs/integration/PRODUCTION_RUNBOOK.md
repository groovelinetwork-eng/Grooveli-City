# Frontend production runbook

## Data modes

Set both frontend mode variables explicitly for production:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='api'
$env:VITE_DATA_MODE='api'
$env:API_PROXY_TARGET='https://<approved-backend-origin>'
```

Mock preview is for owner-approved local or preview environments only. Never expose mock data as live production data.

Supported prerequisites:

- Node.js 20 or newer.
- pnpm 11.5.1 or the workspace packageManager release.
- Chromium installed for Playwright owner verification.
- An approved backend origin only when API mode is used.

Public variables:

- `NEXT_PUBLIC_DATA_MODE`
- `NEXT_PUBLIC_API_BASE_URL`
- `NEXT_PUBLIC_API_TIMEOUT_MS`
- `NEXT_PUBLIC_CITY_URL`
- `NEXT_PUBLIC_CV_UPLOAD_MAX_BYTES`
- `NEXT_PUBLIC_HR_DOCUMENT_UPLOAD_MAX_BYTES`
- `VITE_DATA_MODE`
- `VITE_API_BASE_URL`
- `VITE_API_TIMEOUT_MS`
- `VITE_WEB_URL`
- `VITE_MARKETS_URL`
- `VITE_MARKETS_FEED_URL`
- `VITE_MARKETS_REFRESH_SECONDS`

Server-only variables:

- `API_PROXY_TARGET`
- `API_PROXY_TIMEOUT_MS`
- Optional `CITY_DEV_ORIGIN` for web dev rewrites.

Never place credentials or backend tokens in `NEXT_PUBLIC_*` or `VITE_*` values.

## City asset delivery

```powershell
pnpm --filter @grooveli/city exec vite build --outDir dist-api --emptyOutDir
pnpm --filter @grooveli/web city:prepare
```

Verify the city `/city/` asset base and same-origin `/api/v1` proxy from the deployed origin. Do not place proxy credentials or backend tokens in public `NEXT_PUBLIC_*` or `VITE_*` variables.

Actual city scripts:

- `pnpm --filter @grooveli/city build` builds `frontend/city/dist` and runs `check-bundle.mjs` for the default output.
- `pnpm --filter @grooveli/web city:prepare` builds `frontend/city/dist` and copies it to `frontend/web/public/city`.
- `pnpm --filter @grooveli/web city:copy --skip-build` copies an existing `frontend/city/dist`.
- `pnpm --filter @grooveli/web city:copy:api` copies `frontend/city/dist-api`.
- `frontend/e2e/scripts/build-api-mode.mjs` builds `frontend/city/dist-api` and `frontend/web/.next-api`.

Mock production sequence:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='mock'
$env:VITE_DATA_MODE='mock'
pnpm --filter @grooveli/city exec vite build --outDir dist-mock --emptyOutDir
node frontend/city/scripts/check-bundle.mjs frontend/city/dist-mock
pnpm --filter @grooveli/web city:prepare
pnpm --filter @grooveli/web build
```

API production sequence:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='api'
$env:VITE_DATA_MODE='api'
$env:API_PROXY_TARGET='<approved-backend-origin>'
pnpm --filter @grooveli/frontend-e2e build:api
node frontend/city/scripts/check-bundle.mjs frontend/city/dist-api
pnpm --filter @grooveli/web city:copy:api
pnpm --filter @grooveli/web exec next build
```

No script deploys hosting infrastructure or switches DNS.

## Session operations

- Backend `GET /auth/session` is authoritative.
- Private rendering waits for session confirmation.
- Cross-tab auth events trigger revalidation, not identity substitution.
- Browser back/forward must revalidate before private rendering.

## Failure diagnosis

- `503/502/504`: use configured cold-start retry budgets; do not retry writes automatically.
- `401`: revalidate the session and preserve no stale identity.
- `403`: keep route feedback, but backend authorization remains authoritative.
- `404`: show not-found; do not replace it with mock records.
- Network failures: preserve unavailable state and public city/static content where possible.

## Bundle verification

```powershell
node frontend/city/scripts/check-bundle.mjs frontend/city/dist-mock
node frontend/city/scripts/check-bundle.mjs frontend/city/dist-api
```

Do not inspect marker checks as complete privacy proof; inspect network payloads and public DTO boundaries too.
