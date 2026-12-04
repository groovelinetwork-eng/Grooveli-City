# City and web performance verification

## City desktop

Record browser, version, hardware, viewport, quality preset, network and night/day state. Measure:

- Initial city load and time until 3D or directory fallback.
- Normal-movement frame rate.
- Busy street and HQ-entry frame rate.
- HQ entry/exit repeated 10 times.
- Day/night switch.
- Full-map open/close.
- `window.__groovelRender` calls and triangles if present in development builds.
- Long-task count and browser memory snapshots.
- Market and `/city/world` request count during camera movement.

## City mobile

Record device model, viewport, touch controls and low/medium preset. Verify at least 30 FPS target only if the hardware can support the experience. Do not claim a target from lab speculation.

## Web Core Web Vitals

Measure separately in lab and field:

- LCP at or below 2.5 seconds.
- INP at or below 200 milliseconds.
- CLS at or below 0.1.

Record route, device, network, cache state and whether the city asset is copied through Next.

## Three.js runtime check

Run on a real WebGL browser context:

1. Open DevTools network/module view.
2. Confirm only one resolved `three@0.170.0` package in the performance/module trace.
3. Reproduce interior navigation and inspect console text.
4. If no warning appears and module resolution is singular, classify the Vitest warning as test-environment-specific.

**Outcome (2026-12-03, Assignment 06): test-environment-only, corrected.**
- **Cause:** fiber's CommonJS build `require()`d `three.cjs` alongside the ES module `three.module.js` under Vitest's Node resolver.
- **Browsers:** no warning in the dev or production browser runs. The production bundle holds one Three.js copy, in the `three-*` chunk.
- **Fix:** `city/vitest.config.ts` now resolves fiber and drei through Vite's `module` field. The full suite passes with 0 warnings.

Details are in STEP12_REPORT, "ENG-001". The owner check above is still worth one pass on real hardware.

Do not use matching `THREE.REVISION` values as proof of a single module instance. Revision is a version identifier, not runtime identity. A reliable browser investigation should compare module/constructor identity through DevTools or an opt-in development diagnostic, inspect the production module graph and reproduce in a real WebGL context.

## Assignment 06 measurements (2026-12-03)

These are **laboratory** results from headless Chromium on the development machine. They are not field data and not representative-device results.

- **Builds:** mock production builds (`next start` on :3000, `vite preview` on :3001), cold cache per run.
- **Mobile profile:** Pixel 7 emulation, 4× CPU throttling and a custom network of 150ms RTT at 1.6 Mbps down. This profile is arbitrary: use it to compare before and after, not as a pass/fail result.
- **INP:** not measured. There is no field data, and Lighthouse TBT is not used as a substitute.

### Web lab vitals (before → after)

| Profile | Route | LCP ms | CLS |
|---|---|---|---|
| desktop | `/` | 204 → 200 | 0 → 0 |
| desktop | `/opportunities` | 308 → 292 | **0.080 → 0** |
| desktop | `/login` | 296 → 412 | **0.051 → 0** |
| desktop | `/signup` | 288 → 280 | **0.062 → 0** |
| desktop | `/app` · `/org` · `/org/people` | 228 · 248 · 268 → 204 · 204 · 264 | 0 → 0 |
| mobile | `/` | 1796 → 1424 | 0 → 0 |
| mobile | `/opportunities` | 1032 → 848 | **0.145 → 0** |
| mobile | `/login` | 3312 → 3072 | **0.145 → 0** |
| mobile | `/signup` | 3500 → 3656 | **0.133 → 0** |
| mobile | `/app` · `/org` · `/org/people` | 2300 · 2360 · 2920 → 2272 · 2232 · 2804 | 0 → 0 |
| mobile | `/social` · `/social/messages` · `/companies` | 1956 · 852 · 1116 → 2032 · 996 · 1096 | 0 → 0 |

LCP changes of a few hundred milliseconds are within run-to-run noise in this setup. No LCP-targeted change was made.

Lab LCP above 2.5s remains on mobile `/login`, `/signup` and `/org/people` (see STEP12_REPORT, "Not changed").

Route first-load JS from `next build` was unchanged by this assignment:
- `/`: 190 kB
- `/opportunities`: 226 kB
- `/login`: 210 kB
- `/app`: 247 kB
- `/org`: 248 kB
- shared: 103 kB

### City bundle (mock, `vite build`)

| Chunk | Before (bytes) | After (gzip after) |
|---|---|---|
| `three-*.js` | 687,740 | 687.74 kB (177.32 kB) |
| `r3f-*.js` | 420,088 | 415.93 kB (130.68 kB): drei `ContactShadows` no longer bundled |
| `CityCanvas-*.js` | 286,256 | 290.69 kB (89.11 kB): local `ContactShadows` |
| `index-*.js` | 278,513 | 278.51 kB (85.27 kB) |

### City render statistics

Conditions:
- City dev server (`window.__grooveliRender` and `__grooveliGl` are dev-only).
- Headless Chromium with **SwiftShader software WebGL**.
- 1366×860, DPR 1, medium quality preset, day, touch controls off.

| Scene | Draw calls | Triangles | Programs |
|---|---|---|---|
| Street (Kestrel HQ entrance) | 507–570 | 398,860–422,182 | 32 |
| Inside Kestrel HQ | 288 | 459,778 | 47–51 |

In a separate low-preset run (1000×700), HQ draw calls were identical on visits 1–5 (414 per frame after the first frame).

**FPS:**
- Under software WebGL the measured 0.1–1.1 fps (p95 frame time 1.3–7.9s) says nothing about real hardware. It is recorded only to show it was observed, and is **not** a result.
- The ~60 FPS desktop and ≥30 FPS mobile targets remain **owner-measured** on real GPUs.

**Network during movement:** 5 seconds of walking (D then W) made 0 requests.

### GPU resources across repeated HQ entry and exit

Counts are `renderer.info.memory`, read on the street after each exit (dev, medium preset).

| After exit # | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| Textures before | 105 | 118 | 127 | 138 | 148 | 158 | 167 | 178 | 188 | 201 |
| Textures after | 91 | 92 | 93 | 91 | 92 | 91 | 92 | 93 | 93 | 94 |
| Geometries before | 499 | 664 | 547 | 704 | 724 | 744 | 627 | 784 | 804 | 833 |
| Geometries after | 475 | 612 | 629 | 475 | 612 | 475 | 612 | 616 | 691 | 754 |

How the leak was attributed:
- **Method:** instrumented `dispose` listeners, with creation stacks.
- **Before the fix:** visits 2–3 left 11 drei `ContactShadows` 1024² render-target pairs, their plane geometries, and 30 `LatheGeometry` objects undisposed.
- **After the fix:** visits 2–5 left no texture or render target and no per-visit geometry undisposed.
- **What the remaining geometry movement is:** startup shared caches, re-uploaded when a room mounts. It is not new allocation.

Owner follow-up on hardware:
- Repeat with DevTools → Memory and `performance.memory` enabled (`--enable-precise-memory-info`).
- Watch the GPU process memory in the browser task manager over 20 HQ visits.

### Responsive and accessibility audit (automated heuristics, not a WCAG conformance claim)

- **Web:** 22 routes (public, candidate, organisation) × 320/390/768/1024/1440/1920 px.
  - Before: 6 page-overflow failures. After: 0.
  - 0 unnamed controls and 0 unlabelled inputs.
  - Closed-drawer hidden Tab stops: 16 → 0.
- **City:**
  - 320×568, 390×844, 844×390 (landscape), 768×1024, 1024×768, 1440×900 and 1920×1080: 0 page overflow, 0 unnamed or obscured controls, no control under 24px.
  - HQ at 390×844, 844×390 and 1440×900: station panels keep focus inside and close on Escape.
  - 2D fallback at 320 and 390: no overflow.
- **Not covered by automation:**
  - colour contrast (no axe-core dependency added);
  - screen-reader announcements;
  - real touch devices;
  - text zoom to 200% and 400%.

### Owner measurement checklist (still required)

1. **City desktop**, on a real GPU:
   - Production build, Chrome DevTools → Performance with "Screenshots" off; record 10s each of walking, the busy plaza, HQ entry and HQ exit.
   - Record: browser and version, GPU, viewport, DPR, quality preset, day/night; average FPS; frame-time p95; long tasks.
2. **City mobile**, on a real mid-range Android and an iPhone over USB remote debugging:
   - Low and medium presets, portrait and landscape.
   - Record the same metrics, and confirm ≥30 FPS only where the hardware sustains it.
3. **Memory**: 20 HQ entry/exit cycles in the production build. Watch the browser task manager's GPU memory and JS heap; it should plateau after the first visit.
4. **Web field vitals**:
   - Collect LCP, INP and CLS from real users (for example a `web-vitals` beacon or CrUX) after deployment.
   - Lab runs can't stand in for INP.
