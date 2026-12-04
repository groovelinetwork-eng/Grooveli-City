# Frontend integration docs

This is the working reference for connecting `frontend/web` and `frontend/city` to the Grooveli API (roadmap Steps 1–12). Everything here is version-controlled. The project's handoff documents in the root `docs/` folder are git-ignored by design.

| Document | Purpose |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Layers, package boundaries, client, errors, generated contract, query layer, data modes, proxy, session model, timeouts and cold starts |
| [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md) | How to add an endpoint, adapter, query or mutation; how to test both modes |
| [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md) | Every web route and city module mapped to backend operations, stage and status |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Environment per mode, Vercel variables, hosting constraints, verified vs unverified |
| [DECISIONS.md](DECISIONS.md) | Integration decision records D55 onward |
| [STEP1_REPORT.md](STEP1_REPORT.md) | Step 1 implementation report |
| [STEP1_CLOSEOUT.md](STEP1_CLOSEOUT.md) | Step 1 review closeout |
| [STEP2_REPORT.md](STEP2_REPORT.md) | Step 2: authentication and sessions |
| [STEP3A_REPORT.md](STEP3A_REPORT.md) | Step 3A: job discovery |
| [STEP3B1_REPORT.md](STEP3B1_REPORT.md) | Step 3B.1: candidate application journey |
| [STEP3B2_REPORT.md](STEP3B2_REPORT.md) | Step 3B.2: candidate profile and CV |
| [STEP4A_REPORT.md](STEP4A_REPORT.md) | Step 4A: career development |
| [STEP4B_REPORT.md](STEP4B_REPORT.md) | Step 4B: AI career centre and notifications |
| [STEP5_REPORT.md](STEP5_REPORT.md) | Step 5: organisation management |
| [STEP6_REPORT.md](STEP6_REPORT.md) | Step 6: recruitment |
| [STEP7_REPORT.md](STEP7_REPORT.md) | Step 7: human resources |
| [STEP8_REPORT.md](STEP8_REPORT.md) | Step 8: payroll and compensation |
| [STEP9_REPORT.md](STEP9_REPORT.md) | Step 9: engagement and workforce analytics (+ Steps 7–9 verification) |
| [STEP10_REPORT.md](STEP10_REPORT.md) | Step 10: social, messaging, privacy and account controls |
| [STEP11_REPORT.md](STEP11_REPORT.md) | Step 11: API-backed city world and accessible directory |

## Status

| Step | Status |
|---|---|
| 0 / 0B: seed preparation, live verification | Complete with documented exceptions (`frontend/seed-preparation/`) |
| 1: integration foundation | Approved (2026-11-29) |
| 2: authentication and sessions | Approved (2026-11-29) |
| 3A: job discovery | Approved (2026-11-29) |
| 3B.1: candidate application journey | Approved (2026-11-29) |
| 3B.2: candidate profile and CV | Approved (2026-11-30) |
| 4A: career development | Approved (2026-11-30) |
| 4B: AI career centre and notifications | Approved (2026-11-30) |
| 5: organisation management | Approved at implementation level (2026-11-30) |
| 6: recruitment | Approved at implementation level (2026-11-30) |
| 7: human resources | Approved at implementation level (2026-11-30) |
| 8: payroll and compensation | Approved at implementation level (2026-11-30) |
| 9: engagement and workforce analytics | Implemented (2026-11-30); Steps 7–9 owner verification pending |
| 10: social, messaging, privacy and account controls | Implemented (2026-11-30); owner verification pending |
| 11: API-backed city world and accessible directory | Provisionally accepted; Step 11 closeout complete; owner approval pending |
| 12 | Security remediation and source audit complete; multi-tab browser scenarios prepared; final owner verification pending |

## Checks

```bash
pnpm --filter @grooveli/frontend-domain test && pnpm --filter @grooveli/frontend-domain api:check
pnpm --filter @grooveli/web typecheck && pnpm --filter @grooveli/web lint && pnpm --filter @grooveli/web test
pnpm --filter @grooveli/city typecheck && pnpm --filter @grooveli/city lint && pnpm --filter @grooveli/city test
pnpm --filter @grooveli/city build && pnpm --filter @grooveli/web build && pnpm --filter @grooveli/frontend-e2e test
```

API-mode browser journeys: `pnpm --filter @grooveli/frontend-e2e build:api && pnpm --filter @grooveli/frontend-e2e test:api` (mocked) and `test:api:live` (2 real logins).

Latest results are in [STEP2_REPORT.md](STEP2_REPORT.md) §15.
