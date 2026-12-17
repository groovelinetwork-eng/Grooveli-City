# Grooveli City: Character Architecture Assessment (Assignment G06.3A)

Date: 2026-12-11 · Scope: `frontend/` only · Status: **accepted by the owner; revised the same day for the G06.3 character quality decisions**. Read-only: no source file, dependency, backend file, landing page or Games Arena file was changed. Nothing was committed. G07 has not been started.

Companion document: [CHARACTER_ASSET_SPECIFICATION.md](CHARACTER_ASSET_SPECIFICATION.md) (the Blender-facing asset contract, now v1.2).

**Update 2026-12-16 (G06.3B–G06.3C).** The pilot character **GRC-001** is integrated as the **live player avatar** in the street and the three walkable interiors. Sections 1–16 remain the assessment as accepted; **§17 records what was actually built and measured**, and §15 gains the new risks (13–18). NPCs, interior staff, simulated presence, pedestrians and the Games Zone crowd are unchanged.

**Update 2026-12-16 (G06.3D, preparation only).** No change to the live city. **§18** summarises:
- the modular customisation architecture proposal;
- the evaluation of the second file, GRC-002;
- the NPC LOD2 workflow;
- the provenance records;
- the new asset checker.

Risks 19–25 are added to §15. The full report is [CHARACTER_CUSTOMISATION_AND_ASSET_PREPARATION_REPORT.md](CHARACTER_CUSTOMISATION_AND_ASSET_PREPARATION_REPORT.md).

**Revision (owner decision, G06.3 Character Quality Revision).** Sections 1–12 are the measured facts and are unchanged. Sections 13–16 now follow the owner's decisions:
- no LOD0;
- **LOD1 (≤ 8,000 triangles) for the player everywhere**;
- **LOD2 (≤ 2,500) for every NPC**, crowds and Games Zone visitors included;
- the premium style for everyone; block figures only as fallbacks;
- instanced crowds kept, with shared baked animation;
- the Games Zone crowd visual upgrade approved (visuals only).

The draw-call model, skeleton identity rules and Blender export settings were **checked in Blender 5.3.1**. Scripts and results are in `frontend/e2e/visual/out/g063a-characters/tools/blender-check/` (specification §5.3, §13).

## 1. Starting state and method

| Item | Value |
|---|---|
| Branch / HEAD | `Frontend-elsuraj` / `6eafbcd` (unchanged) |
| Working tree | 77 status entries: earlier uncommitted G02–G06.2 work, the owner's `README.md` change and the source videos. All preserved. |
| Method | Read the city source (`frontend/city/src`), the shared domain package, the generated API contract and the backend validation code (read only). Measured a development-mode **mock** build of the city in Chromium on the machine's real GPU (Intel UHD Graphics 620, ANGLE/D3D11) at 1600×900. |
| How measurements were taken | A browser probe found character objects in the scene, counted their meshes and triangles, then hid them for a few frames to measure their share of draw calls. Nothing in the app was modified. The probe is in `frontend/e2e/visual/out/g063a-characters/tools/characters.mjs`; its results are in `character-baseline.json` in the same folder. |
| Reference material | The six sheets attached to the G06.3A brief: the burgundy blazer, emerald suit and navy blazer turnarounds; the modular wardrobe concept sheet; the six-character line-up; the hairstyle and facial-expression sheet. They are not stored in the repository. |

## 2. Reference sheets: what they ask for

| Sheet | Content | Implication |
|---|---|---|
| Three turnarounds (front, side, back) | Stylised adult professionals in an A-pose. Large heads (about 5.5–6 heads tall), soft "premium toy" rendering, solid sculpted hair, simple shoes. | Proportions are close to today's procedural avatar (§5.1), so the camera framing, seat heights and collision radii stay valid. |
| Six-character line-up | A range of ages (young to senior) and body types, everyday office clothing, accessories (glasses, watch, handbag) | Age, grey hair and an executive look are appearance options, not new systems |
| Modular wardrobe sheet | Tops and outerwear (T-shirt, dress shirt, cardigan, blazer, executive jacket), bottoms (chinos, trousers, pencil skirt), footwear (sneakers, loafers, dress shoes, low heels), accessories (eyeglasses, smartwatch, briefcase, lanyard badge, ties). Items carry "Locked", "Unlocked" and "Promotion" badges. | Modular clothing on a shared skeleton (specification §5.3, §7, §11). **The lock and promotion badges have no backend support** (§10). Some labels are AI artefacts ("Proc…skirt", "BUINGI…AZER PROF.") and are not used as item names. |
| Hairstyles and expressions | Six hairstyles (Afro Puffs, Sleek Bob, Neat Side-Part, Textured Fade, Low Bun, Silver Executive Cut) and six expressions (neutral, confident smile, focused, surprised, concerned, talking viseme) | Hair is a modular part. Expressions would need face blendshapes. No runtime system uses facial expressions today, and at city zoom a face is 3–6 px tall (§5.4). Expressions are therefore a **future, optional** item. |

## 3. Inventory of character systems (existing)

| System | File(s) | Used for | Rendering | Animation |
|---|---|---|---|---|
| `Avatar` | `city/src/scene/Avatar.tsx` | The single human model for the player, simulated presence and interior staff | Procedural primitives (capsules, spheres, cylinders, boxes, tori). Shared geometry and materials (`sharedGeometry.ts`). Rigid parts merged per look by `StaticBatch`. | Procedural, per frame (§6) |
| City player | `scene/Player.tsx` | The visitor on the street | `Avatar` with a cyan highlight ring, scale `PERSON_SCALE` = 1.45 | Walk/idle from `motion` |
| Simulated presence | `scene/Presence.tsx`, `services/presence.ts` | Named "SIM" people, **mock mode only** | `Avatar` at 1.45 × 0.95 | Idle only; position updates at 1 Hz (§6) |
| Street pedestrians | `scene/Ambient.tsx`, `world/ambient.ts` | Anonymous ambient people | **Instanced** box/sphere figures: 7 instanced meshes for everyone, per-instance colour, a blob shadow | Vertical bob only; idle people slowly turn |
| Games Zone crowd | `scene/games/GameCrowd.tsx` | Decorative visitors at game tables in the 3D city's Games Zone | Instanced, the same style as pedestrians; sitting and standing variants | Static |
| Interior player | `scene/apartment/Apartment.tsx`, `scene/hq/HqOffice.tsx`, `scene/ai/AiCenter.tsx` + `scene/interior/useInteriorRig.ts` | The visitor inside the apartment, a company HQ or the AI Career Center | `Avatar` at scale 1 | Walk/idle |
| Interior staff (HQ reception, desks, meetings, AI Center) | `scene/interior/Staff.tsx`, specs in `world/hq.ts` and `world/aiCenter.ts` | Simulated people at stations (receptionist, developers, recruiter, interviewer and others) | `Avatar` at scale 1, no shadow casting, a blob shadow | Sitting or standing; `idle`, `type` or `talk`; optional ping-pong walking route |
| Web 2D avatar | `web/src/components/ui/avatar.tsx` | Profile and onboarding preview | SVG from the same `AvatarConfig` | none |

There are no GLB/GLTF files, textures for characters, skinned meshes, skeletons, `AnimationMixer`s or animation clips anywhere in the city.

## 4. Geometry and materials (existing)

- **`Avatar`.**
  - Legs and arms are capsules on hip, knee and shoulder pivot groups. The torso is a capsule with outfit details. The head is a sphere with ears, eyes, brows, nose and mouth, plus a hairstyle and accessories.
  - Measured at runtime: **18–20 meshes, 5,930–8,462 triangles and 6–8 materials per avatar**. Of those meshes, 7–8 are merged batches; the rest are animated limbs.
  - Materials are untextured `MeshStandardMaterial`s from a shared cache keyed by colour and roughness.
- **Pedestrians and Games Zone crowd:** **492 triangles per person** (pedestrians) and 552 (seated/standing crowd). One white `MeshStandardMaterial` for cloth and one for skin, tinted per instance.
- **Appearance is colour plus a handful of shape variants.** There are no textures, normal maps or UVs that matter. Body width is a scale factor: 0.88, 1.0 or 1.15 for slim, regular and broad.

## 5. Dimensions, orientation, scale and camera

### 5.1 Model space (from `Avatar.tsx`)

| Landmark | Height (scale 1, metres) |
|---|---|
| Origin | Ground, between the feet (y = 0) |
| Hip pivots | 0.88 (±0.095 sideways × body width) |
| Knee pivots | 0.48 |
| Torso centre | 1.18 |
| Shoulder pivots | 1.40 (±0.20 × body width) |
| Neck | 1.50 |
| Head centre / eye line | 1.66 / 1.67 |
| Top of skull | ≈ 1.82 |
| Hair top (afro) | ≈ 1.92 |
| Seated hip drop | −0.36, which puts the seat at about 0.48 m |

- **Forward axis: +Z.** The eyes sit at +Z. Every controller computes the heading as `atan2(dx, dz)`, so rotation.y = 0 faces +Z.
- **Up axis: +Y.**
- The head (chin to crown) is about 0.32 m, so the figure is about 5.7 heads tall. That matches the reference sheets.

### 5.2 World scale

| Context | Scale applied to the model | Effective height |
|---|---|---|
| City player | 1.45 (`PERSON_SCALE`, a chibi scale chosen to read from the ortho camera) | ≈ 2.64 world units |
| Simulated presence | 1.3775 | ≈ 2.51 |
| Pedestrians and Games Zone crowd | 1.45 (on their own 1.75-unit model) | ≈ 2.53 |
| Interiors (player and staff) | 1.0 | ≈ 1.82 |

City buildings, roads and colliders are authored in world units at that chibi scale. Interiors are authored in real metres. **Assets must be modelled once at real scale (1 unit = 1 m); the runtime applies 1.45 in the city.**

### 5.3 Cameras

| Scene | Camera | Character on screen (measured) |
|---|---|---|
| City | Orthographic, 48° above the horizon, looking north. Manual quarter turns and entrance assist. Zoom 10–40 px per metre, scaled by viewport width (×0.55–1.4). | **35 CSS px tall at the default zoom** (1600 px wide); **71 px at maximum zoom**; about 19 px on a 390 px phone |
| Interiors | Perspective, three-quarter cutaway (apartment: fov 34°, yaw 45°, pitch 41°), with zoom and pan | About 120–130 CSS px tall at 1600×900 (from screenshots) |

At 48° the camera sees mostly the **top of the head, the shoulders and the hair**. The face is 3–6 px tall in the city and about 20 px in interiors. Silhouette, hair shape and clothing colour carry identity; facial detail only matters in interiors.

## 6. Animation (existing)

All animation is procedural in `Avatar`'s per-frame callback, driven by `useActiveFrame`, which stops while the street is hidden behind an interior.

| Input | Effect |
|---|---|
| `motion` ref (0..1) | Eases a walk amplitude. Phase speed is 4 + 6 × amplitude rad/s. Legs swing ±0.62 rad with a knee bend, arms counter-swing, and the body bobs 3.5 cm. |
| No motion | Idle: breathing (chest scale) and a small arm sway |
| `pose: 'sit'` | Hips drop 0.36 m; thighs forward, shins down |
| `activity: 'type'` | Forearms forward on the desk with alternating keystrokes; head tilted down |
| `activity: 'talk'` | Gesturing right arm; head turns and nods |
| `still` (reduced motion) | Every limb freezes in the neutral pose |

- Pedestrians only bob.
- **Simulated presence receives no `motion`.** Its positions update at 1 Hz, so those figures stand idle and jump about once a second. Any upgrade should interpolate them; that is a presentation change in `Presence.tsx`.

## 7. Movement, navigation and collision (existing; independent of the visual)

| Controller | Speed | Collision | Notes |
|---|---|---|---|
| City player (`Player.tsx`, `world/movement.ts`) | `WALK_SPEED` 7 world units/s (≈ 4.8 m/s at body scale, a run) | Circle radius `PLAYER_RADIUS` 0.6 against AABB colliders; world bounds | Screen-relative input; tap-to-walk seek; eases onto kerbs and the plaza with `groundHeight`; heading = travel direction |
| Interior player (`useInteriorRig.ts`) | 2.8 m/s | Radius 0.28 m (HQ, AI Center) against partition and furniture AABBs | A* grid (`world/nav.ts`, 0.2 m cells) for click-to-walk; eased turning; body hidden for the first 3 frames so the contact-shadow bake sees only furniture |
| Interior staff (`Staff.tsx`) | 1.15 m/s on routes | none (authored positions and routes) | Seated staff sit 0.1 m behind the chair centre |
| Pedestrians (`world/ambient.ts`) | 1.1–1.8 world units/s (0.76–1.24 m/s body-relative); strollers 0.9–1.5 | none (fixed sidewalk loops) | 85% sidewalk loops, 10% plaza laps, 5% standing |

**Key finding:** every controller writes only to a wrapper group's `position` and `rotation.y`, and passes `motion`, `pose`, `activity` and `still` to `Avatar`. Collision, navigation, interaction radii (`INTERACT_RADIUS` 3.4, station radius 1.35) and the camera use only positions and radii, never the mesh. **The visual model can be replaced without touching movement, navigation, collision, interaction or gameplay logic** (details and caveats in §13).

## 8. Population and quality tiers (existing)

| Setting | Low | Medium | High |
|---|---|---|---|
| Default selection | Touch or ≤ 4 CPU cores | Everyone else | Manual only |
| Device pixel ratio | 1 | 1–1.5 | 1–2 |
| Shadows / shadow map | off | soft, 1024 | soft, 2048 |
| Antialiasing | off | on | on |
| Pedestrians | 45 | 110 | 170 |
| Vehicles | 8 | 24 | 36 |
| HQ staff (+ player) | 6 (+1) | 15 (+1) | 21 (+1) |
| AI Center staff (+ player) | 5 (+1) | 11 (+1) | 13 (+1) |
| Games Zone crowd | 33 | 33 | 33 |
| Simulated presence | 8 in mock mode at every tier; 0 in API mode | | |

## 9. Baseline rendering measurements (lab, before any change)

- **Setup:** development-mode mock build, Chromium, Intel UHD 620, 1600×900 at 1×, daytime, median of 8 frames.
- **Draw calls are `renderer.info` values. They exclude shadow-pass draws:** three.js r170 resets its counters after rendering the shadow map. With shadows on (medium and high), every shadow-casting avatar adds about 13–14 more GPU draws that are not in these numbers.
- Characters off-screen are culled, so the street share counts only people in view.

| Scene and tier | Frame draw calls | Frame triangles | Character draw calls | Character triangles | Avatars mounted |
|---|---|---|---|---|---|
| Street, low | 570 | 271,070 | 72 (13%) | 59,214 | 1 player + 8 presence |
| Street, medium | 572 | 394,732 | 72 (13%) | 91,658 | same |
| Street, high | 572 | 440,682 | 72 (13%) | 121,598 | same |
| HQ, low | 403 | 501,156 | 111 (28%) | 41,314 | 7 |
| HQ, medium | 526 | 544,790 | 226 (43%) | 84,804 | 16 |
| HQ, high | 644 | 589,898 | **338 (52%)** | 129,804 | 22 |
| AI Center, low / medium / high | 414 / 535 / 571 | 191,640 / 234,938 / 248,030 | 92 / 195 / 229 (22–40%) | 36,368 / 75,294 / 88,350 | 6 / 12 / 14 |
| Apartment, any tier | 297 | 83,178 | 19 | 6,698 | 1 |

Street breakdown (high):

| Group | Draw calls | Triangles |
|---|---|---|
| Player | 20 | 6,778 |
| Visible presence | 38 | 13,448 |
| 170 pedestrians | **7** | 84,836 |
| 33 Games Zone visitors | 7 | 16,536 |

Other figures:
- GPU memory objects on the street: 378–476 geometries and 64–65 textures; in the HQ, 638–862 geometries.
- **Conclusion:** draw calls, not triangles, are the cost of today's characters. One `Avatar` costs 15–20 draws because each animated limb is its own mesh. A skinned character costs one draw per **primitive** (mesh × material), not per material. A modular character assembled from separate body, hair and outfit files is ≤ 8 primitives as delivered and ≤ 5 after a runtime merge. So it should be **cheaper per person** than today's model even at higher triangle counts. The full counting model and budgets are in specification §9.2.
- **Frame times were not recorded** in this baseline. Specification §10 adds a frame-time median/p95 baseline as the first step of the pilot.

Screenshots in `frontend/e2e/visual/out/g063a-characters/` (gitignored):
- `street-{low,medium,high}.png`;
- `street-default-zoom-2x.png`, `street-closeup-max-zoom.png`, `player-closeup.png`;
- `hq-{low,medium,high}.png`, `hq-high-2x.png`;
- `apartment-*.png`, `ai-center-*.png`.

## 10. Appearance data and backend contracts (existing)

- **`AvatarConfig`** (`domain/src/types.ts`, `domain/src/avatar.ts`) holds seven integers:
  - `body` (0–2);
  - `skin` (6 tones);
  - `hair` (8 styles: Short crop, Afro, Braids, Bun, Long, Buzz, Locs, Bald);
  - `hairColor` (7);
  - `outfit` (6: Business suit, Smart casual, Hoodie, Creative jacket, Scrubs, Kaftan);
  - `outfitColor` (8);
  - `accessory` (5: None, Glasses, Headphones, Cap, Lanyard).
- **Validation.** The frontend validates against the current list lengths. The backend validates each index as **0–63** with a **strict object**: any extra field is rejected.
  - Sources: `backend/api/src/candidate/profile.ts`, `hr/hr.schemas.ts`. Storage is a JSON column (`schema.prisma`).
  - Consequence: **new hairstyles or outfits can be appended to the existing lists without a backend change, as long as existing indices keep their meaning.** New fields (for example separate `top`, `bottom`, `shoes`, `expression`) need backend approval.
- **Where avatars appear in the API contract:** `CandidateProfile`, `CandidateProfileInput`, `CandidateProfilePatch`, `TalentProfile`, `EmployeeRecord`, `EmployeePatch`, `SocialProfile`, `CityMe`, `PresenceProjection`.
- **Not supported anywhere:** wardrobe items, inventory, unlocks, cosmetic rewards, promotion-gated clothing, or facial expressions.
  - `Achievement` and `Mission` exist with `unlocked` and `rewardXp`, but they grant no cosmetics.
  - The lock and promotion badges on the wardrobe sheet must **not** be implemented as functional or as decoration, unless the product and backend teams define that feature.
- **Default mismatch (existing):**
  - frontend `DEFAULT_AVATAR` = `{body 1, skin 3, hair 0, hairColor 0, outfit 1, outfitColor 0, accessory 0}`;
  - backend default = `{body 1, skin 0, …, outfit 0, …}`.
  - Harmless today. Worth aligning when appearance assets are mapped (backend decision).

## 11. Mock mode and API mode differences

| Aspect | Mock | API |
|---|---|---|
| Player appearance | Web bridge (same-origin `localStorage`), then `?avatar=` code, then `DEFAULT_AVATAR` | `GET /city/me` (`CityMe.avatar`) only; `DEFAULT_AVATAR` while checking or as a guest |
| Simulated presence | 8 named SIM avatars (1 Hz) | None ("Live presence unavailable") |
| Pedestrians, crowd, staff | Same (synthetic, deterministic) | Same |

The character renderer receives the same `AvatarConfig` in both modes, so the asset pipeline needs no mode-specific work.

## 12. Resource sharing, disposal and asset loading (existing)

- **Sharing.** `sharedGeometry()` and `sharedStandard()` cache primitives and plain materials for the whole session and never dispose them. That is deliberate: they are reused by every avatar. `StaticBatch` merges rigid parts per look and disposes the merged geometry on unmount.
- **Disposal.** `GameCrowd` disposes its geometry and materials on unmount. `Ambient` creates its instanced geometry and materials once and does not dispose them explicitly. That is minor: the component lives for the session. A GLB pipeline must cache and dispose explicitly (specification §12).
- **GLTF/GLB capability:**
  - **Not used today.**
  - Available without any dependency change:
    - `three` 0.170 `GLTFLoader`, `DRACOLoader`, `KTX2Loader` (with the Basis transcoder in `examples/jsm/libs/basis`), `meshopt_decoder.module.js`, `SkeletonUtils.clone`;
    - `@react-three/drei` 10.7.9 `useGLTF`, `useAnimations`, `Clone`, `Detailed` (LOD), `Instances`.
  - Warning: drei's `useGLTF` **downloads the Draco decoder from `gstatic.com` by default**. The specification requires self-hosting or disabling Draco.
- **Serving.** The city has no `public/` folder yet. Static files placed there would be copied by Vite into `dist`, and by `web/scripts/prepare-city.mjs` into `web/public/city/`, then served at `/city/…`. No cache headers are set for `/city/` assets today.
- **Security policy.** No Content-Security-Policy is configured in the web app or the city (checked `web/next.config.mjs`, `web/src/middleware.ts`, Vite config). If one is added later, KTX2/Draco decoding needs `worker-src blob:` and `'wasm-unsafe-eval'`.

## 13. Can the visual character be replaced without touching gameplay logic?

**Yes, for the player, simulated presence and interior staff.** They all render `<Avatar avatar motion still pose activity castShadows highlight scale />` inside a group their controller moves. A drop-in `<Character>` with the same props replaces the visual alone. Caveats to respect:

1. **Pedestrians and the Games Zone crowd are instanced inside their own components.**
   - The placement logic (`pointOnLoop`, `makePedestrians`, crowd spots) is reused unchanged.
   - Only the instanced render inside `Ambient.tsx` and `GameCrowd.tsx` is replaced, by **instanced** LOD2 archetypes with shared baked animation (specification §6.5). That is a rendering change, not a movement change.
   - **Instancing is preserved; no per-pedestrian skeletal mixer.**
   - The Games Zone crowd's visual upgrade is **approved by the owner**. Game mechanics, game stations and the Games Arena stay untouched.
2. **Asynchronous loading.**
   - Interiors hide people for 3 frames for the contact-shadow bake, and report `SceneReady` after the first frame.
   - A GLB that arrives later must appear in place of the fallback without unmounting the rig or delaying `SceneReady`.
   - So: no React `Suspense` boundary around the rig; the fallback renders until the model is ready.
3. **The highlight ring** lives inside `Avatar` today. Keep it in the wrapper, outside the model.
4. **Seated and typing poses** rely on furniture heights: seat about 0.48 m, desk top 0.75 m, seated staff placed 0.1 m behind the chair centre. Sit and type clips must match (specification §4.5, §6).
5. **`StaticBatch`** cannot merge skinned meshes. The new renderer does not use it.
6. **Reduced motion**: `still` must freeze the mixer in a neutral pose.
7. **Presence moves in 1 Hz steps.** Interpolating it is needed to show walking. That is a small presentation change in `Presence.tsx`.

## 14. Proposed character-rendering architecture (proposal, not implemented)

```
city/src/scene/characters/            (proposed)
  Character.tsx        drop-in for <Avatar>: same props, plus `quality` ('player' → LOD1, 'npc' → LOD2)
  CharacterModel.tsx   skinned GLB assembly: body + parts from the manifest, tinted materials,
                       runtime merge per material (≤ 5 primitives)
  appearance.ts        AvatarConfig → part ids + tints (pure; unit-tested; the single mapping table)
  catalog.ts           loads /city/characters/v1/manifest.json; validates with zod (already a dependency)
  loaders.ts           one GLTFLoader with self-hosted Meshopt and KTX2; no Draco
  animation.ts         shared clip library (one GLB), AnimationMixer for the player and named NPCs,
                       speed→timeScale, pose/activity → clip mapping, reduced-motion freeze
  throttle.ts          animation update rates, off-screen pausing, shadow policy per tier
  crowd/               instanced LOD2 archetypes + baked skeleton-animation texture (GPU skinning)
                       for pedestrians and Games Zone visitors; per-frame cull-and-compact
```

| Capability | Status | Proposed approach |
|---|---|---|
| Player avatar | Existing (procedural) | `Character` at **LOD1** in every city and interior scene. One mixer, every frame. |
| Simulated presence | Existing (procedural, mock only) | `Character` at **LOD2**; individual mixer, throttled; interpolate the 1 Hz positions |
| Office and interior NPCs (reception, desks, interviewers, AI Center staff) | Existing (procedural) | `Character` at **LOD2**; individual mixers (≤ 32 per scene), updated every second frame; the shared clips `sit_type`, `sit_talk`, `sit_idle`, `stand_talk`, `stand_type`, `walk` |
| Street pedestrians | Existing (instanced boxes) | **Instanced LOD2 archetypes** (≤ 8; aim for 1,800–2,200 triangles) with a shared baked animation texture. **No per-pedestrian mixer.** Specification §6.5. |
| Games Zone visitors | Existing (instanced, static) | The same instanced LOD2 archetypes, seated/standing clips. **Approved; visual only.** |
| Shared animations | Not existing | One animation GLB on one master skeleton, identical bind data in every file (checked by `compare-rig.mjs`); clips bound by bone name; loaded once |
| Appearance variation | Existing (7 indices, colour tints) | Same seven indices mapped to modular parts. Existing meanings kept; new choices appended. Palette tints on near-white texture regions, identical at LOD1 and LOD2. **No new API fields.** |
| Performance optimisation | Not existing | **No distance-based LOD switching.** The quality level is fixed by role. Cost is controlled by mixer throttling, off-screen pausing, crowd culling and compaction, shadow policy per tier and, as a last resort, per-tier pedestrian counts. |
| Fallback | Existing procedural `Avatar` and box figures | **Fallback only:** while loading, on load or decode error, on devices missing a required feature, for appearance indices without an asset, and when the pilot flag is off. Never the normal look at any tier. Non-WebGL already falls back to the 2D directory. |
| Facial expressions and visemes | Not existing | Future, optional, player LOD1 only |
| Wardrobe unlocks, rewards, persistent customisation beyond `AvatarConfig` | **Not supported by the backend** | Out of scope until the product and backend teams define contracts |

Expected effect (main pass, high tier; estimates to verify in the pilot, specification §9.2 and §10):

| Scene | Character draws today | Target |
|---|---|---|
| Street | 72 | ≤ 80 (player 5, presence ≤ 40, crowd ≤ 33) |
| HQ | 338 | ≤ 110 |
| AI Center | 229 | ≤ 75 |
| Apartment | 19 | ≤ 5 |

Triangles move the other way. Pedestrians go from 492 to up to 2,500 each, so crowd triangles are the main performance risk on the street (§15).

## 15. Risks and open decisions

| # | Topic | Owner |
|---|---|---|
| 1 | **Index mapping.** Existing saved avatars use indices into today's lists. New parts must be appended and the mapping of old indices agreed (specification §11). | Product + frontend |
| 2 | **New appearance fields** (separate top/bottom/shoes, expressions, smartwatch, briefcase as their own choices) would change `AvatarConfig`, which needs a backend contract change. The recommendation is to express them as outfit presets. | Backend team |
| 3 | **Lock and promotion items** on the wardrobe sheet: no backend support; not to be shown. | Product + backend |
| 4 | **Styles in the code with no reference art:** Short crop, Buzz, Braids, Locs and Bun (high bun), the Hoodie, Scrubs and Kaftan outfits, and the Cap and Headphones accessories. Short crop and Buzz stay distinct from the appended Neat Side-Part and Textured Fade. Until assets exist, these indices use the procedural fallback. | Owner (assets) |
| 5 | **Asset licensing and provenance** of AI-generated and auto-rigged models, and of any animation library (for example Mixamo terms). | Owner |
| 6 | **Hosting and caching** for `/city/characters/…` (immutable headers), and a Content-Security-Policy if one is introduced | Frontend + deployment |
| 7 | **Crowd triangles on low-end devices.** Every tier now uses the premium LOD2 crowd, so pedestrian triangles rise about 4–5×. Mitigation order: leaner archetypes (about 1,800), culling, then, by owner decision, lower per-tier pedestrian counts. Never block figures. | Frontend (measure) + owner |
| 8 | **Baked crowd animation needs a custom vertex-shader patch** and float textures (WebGL 2). Devices without them use the compatibility fallback. Not prototyped yet. | Frontend (pilot stage 2) |
| 9 | **Burgundy is not in the outfit palette** (closest: rose `#be123c`). An exact burgundy needs a new appended colour index. | Owner |
| 10 | **Bun mapping.** Index 3 keeps today's high bun; the reference "Low Bun" is proposed as an appended choice. | Owner (confirm) |
| 11 | **Skeleton drift between files** (a part re-rigged separately) breaks the shared animation and the runtime merge. Mitigated by the single master rig and the `compare-rig.mjs` check. | Asset makers |
| ~~12~~ | ~~Changes to the Games Zone crowd~~: **resolved.** The owner approved the visual upgrade; mechanics and the Games Arena stay untouched. | — |
| 13 | **GRC-001 cannot show saved appearance** (single baked texture, one material, fixed hair and clothes). Handled for now by the *saved look wins* rule (§17.4): players with a saved look keep the procedural avatar. Closing it needs tint masks and modular parts (§17.5). | Owner (assets) + frontend |
| 14 | **No `run` clip.** The street player moves at 4.83 m/s (model scale), a running pace; the walk loop plays at ×3.5 to keep the feet planted and looks hurried. Requirement and blend design in §17.6 and specification §6.6. | Owner (asset) |
| 15 | **GRC-001 deviates from the specification** (one material, PNG textures, no Meshopt/KTX2, no LOD2, Mixamo-style clip set and bone names, soles 1.6 cm below the origin, scale keys, 9 empty scenes): accepted for the pilot only; specification §19. | Owner |
| 16 | **Provenance and licence of GRC-001 and its clips** (AI-generated model; Mixamo-style animation) are not recorded. *G06.3D: records started (`GRC-001.provenance.json`); the licence basis is still unknown (risk 23).* | Owner |
| 17 | **Walk → stop blend lifts the body** up to 5.6 cm (model scale) for about 0.1 s, because a wide stride blended into feet-together folds the legs; the clamp lifts instead of letting feet sink. About 1–2 px on the street. A full fix is leg IK (not proposed for the pilot). | Frontend (later) |
| 18 | **HQ scene tests are sensitive to machine load**: importing the 3D library (drei) took up to 23 s under heavy CPU load and timed out the 20 s HQ test. Not caused by GRC-001 (drei was already imported); passes in about 5.5 s normally. | Frontend (test infra) |
| 19 | **No saved field selects a base body or presentation.** `body` is girth only. A female-presenting player model (for example GRC-002) cannot be chosen from `AvatarConfig` without appending body shapes to `BODY_TYPES` (frontend list) or a new field (backend). It must never be inferred from hair or outfit. | Owner + product (+ backend for a new field) |
| 20 | **Every AI-generated file brings its own skeleton.** GRC-001 and GRC-002 share a hierarchy but no rest transform (0 of 33). Shared clips, part swapping, runtime merging and one crowd bake all need **one master rig** (specification §5.3). | Owner (decision) + asset makers |
| 21 | **Tint masks cannot be derived from AI textures automatically.** Colour clustering put 39 % of GRC-002's shoes into the skin cluster. Masks and neutralised regions must be authored, and pass a round-trip test (specification §9.3). | Asset makers |
| 22 | **Fused AI meshes have no scalp or body under clothes,** so hair and outfits cannot be swapped by extraction; heads need a bald base and outfits are built as outfit-body presets | Asset makers |
| 23 | **Licence basis unknown** for GRC-001 and GRC-002. Meshy's terms (4 Dec 2026) give CC BY 4.0 with credit on the free plan and ownership on paid plans; rigs and animations are licensed only as part of the output. Mixamo terms not verified. A CC BY asset needs an attribution in the product. | Owner |
| 24 | **Interior NPC roles need clips that no file has:** 24 of 34 staff sit and 5 stand talking or typing (`sit_*`, `stand_talk`, `stand_type`) | Owner (asset source) |
| 25 | **KTX2 export not verified.** Blender 5.3.1's KTX2 option produced no KTX2; a separate encoder is needed. Without KTX2, 1024² textures cost about 5.3 MB of GPU memory each. | Asset makers (tool choice) |

## 16. Suggested next steps (not started)

Staged as in specification §14:

1. **Stage 1, pilot.**
   - The owner produces the **burgundy blazer character** at **LOD1 and LOD2**, with `idle` and `walk` only: master rig, body, Neat Side-Part hair, smart-casual blazer preset.
   - A frontend milestone first adds frame-time median/p95 to the baseline.
   - It then builds `scene/characters/` behind a flag that is **off by default**:
     - the player at LOD1 and interior staff at LOD2;
     - the procedural `Avatar` as fallback;
     - tests for the mapping, the fallback and **no appearance writes** (specification §15).
2. **Stage 2, architecture validation:**
   - all 8 clips; more hair and outfit presets, including a skirt; an accessory; body keys;
   - the instanced baked-animation crowd prototype for pedestrians and Games Zone visitors, measured per tier;
   - presence interpolation.
3. **Stage 3, production acceptance:** full mapped set, KTX2, performance gate passed at every scene and tier on the reference machine and a phone.

Each stage needs its own brief and owner approval. **Stage 1 is partly implemented by G06.3B–G06.3C** for the player only (§17); its LOD2 file, tint masks and the NPC side are still open. **G06.3D (§18)** prepared the modular plan, the NPC workflow and provenance records without changing the live city.

## 17. GRC-001 player integration (G06.3B–G06.3C, implemented)

Date: 2026-12-16. Frontend only; no backend, shared package, NPC, staff, presence, pedestrian or Games Zone change. Nothing committed.

### 17.1 What changed

| File | Role |
|---|---|
| `city/assets/GRC-001.glb` | The owner's pilot file (untracked asset), imported with `?url` so Vite fingerprints it into the build |
| `city/src/scene/characters/PlayerCharacter.tsx` | Drop-in for `<Avatar>` at the four player mounts. Keeps the controller's group, the highlight ring and the props (`avatar`, `motion`, `still`, `scale`). Loads the file with `useGLTF(url, false, false)` (no Draco/Meshopt, no CDN), clones the skeleton per mount (`SkeletonUtils.clone`, geometry and textures shared with the cache), hides the model until the first pose, disposes the mixer on unmount. The procedural `Avatar` renders while loading, on load error (error boundary) and if a clip is missing. |
| `city/src/scene/characters/locomotion.ts` | Pure state machine, animator, phase matcher and sole sampler (unit-tested) |
| `city/src/scene/characters/grc001.ts` | Measured profile of the file: clip names, reference speeds, entry times, sole set, ground offset |
| `city/src/scene/characters/flags.ts` | `VITE_CHARACTER_MODELS` and the *saved look wins* decision |
| `Player.tsx`, `apartment/Apartment.tsx`, `hq/HqOffice.tsx`, `ai/AiCenter.tsx` | `<Avatar>` → `<PlayerCharacter model={…}>` for the player only |
| `app/App.tsx`, `CityCanvas.tsx`, `Interior.tsx` | Pass the `playerModel` decision down (one optional prop) |
| `vite-env.d.ts` | Types `VITE_CHARACTER_MODELS` |
| `tests/playerCharacter.test.ts` | 27 tests: transitions, rates, phase matching, sole contact, flag and saved-look rule |
| `src/preview/*`, `character-preview.html`, `tests/characterPreview.test.ts` | G06.3B dev-only preview page (not in the production build) |

Movement, collision, navigation, camera, interaction radii and game logic are untouched: the controllers still write only the group's position and heading and the `motion` flag.

### 17.2 Asset (as delivered, fourth export)

| Metric | GRC-001 | Old procedural player (§4, §9) |
|---|---|---|
| File | 3,112,988 bytes GLB, downloaded once per session (only when GRC-001 is shown) | none |
| Triangles | 7,991 (+80 for the ring) | 6,778 (street, high) |
| Meshes / materials | 1 skinned mesh, 1 material (double-sided; base colour, metal-roughness, normal) | 18–20 meshes, 6–8 materials |
| Main-pass draw calls | **2** (model + ring); +1 shadow draw when shadows are on | **20**; about 13–14 more shadow draws |
| Textures | 3 × 1024² PNG (about 16 MB of GPU memory with mipmaps, uncompressed) | none |
| Skeleton | 33 joints, plain Mixamo-style names (`Hips`, `LeftFoot`…), no root bone | procedural pivots |
| Clips | `idle` 6.40 s · `start-walk` 2.97 s · `walking` 1.07 s (32 frames) · `stop-walking` 3.03 s; all in place | procedural |
| Size / facing | 1.87 m with hair; faces +Z; soles 1.6 cm below the origin (corrected at runtime) | 1.82 m skull, +Z |

Per-frame CPU: one `AnimationMixer` (four actions, at most two active) and the sole sampler (206 vertices, **about 0.1 ms per frame** measured in Chromium under load).

### 17.3 Animation controller

| Movement | Clip | Loop | Rate and entry |
|---|---|---|---|
| Stationary | `idle` | repeat | ×1 |
| Beginning | `start-walk` | once | enters at 0.4 s (after the weight shift); rate = speed ÷ 0.72 m/s (×6.7 street, ×3.9 interiors) so the steps cover the distance actually moved |
| Sustained | `walking` | repeat | rate = speed ÷ 1.371 m/s (×3.5 street, ×2.0 interiors); speed is measured from the group's real movement |
| Ending | `stop-walking` | once | enters inside 1.5–2.1 s (≤ 0.07 m of stepping left, because the game stops the body at once) at ×1, then fades to idle |

- Transitions cross-fade with at most two clips active. The fade covers a fixed span of clip time (0.18 s ÷ rate), and when the body stops the outgoing pose is held while it fades.
- **Phase matching:** `walking` and `stop-walking` start at the time whose ankle and toe positions (relative to the hips) best match the pose on screen.
- Debounce: a movement gap under 0.08 s does not stop the walk; a tap that ends in the first quarter of the start returns straight to idle; resuming during a stop walks on, or starts again once standing.
- Reduced motion holds `idle` frame 0. Hidden scenes stop updating (`useActiveFrame`).
- **Foot contact:** after each update the 206 vertices on the underside of the shoes are skinned; if any is below the ground the model is lifted by exactly that amount (never lowered). Results in the live street and apartment (per frame, model scale):

| Measure | Before the review | Now |
|---|---|---|
| Lowest sole below ground | −2.6 to −3.8 cm on single frames at cross-fades | **0** (never below) |
| Start → walk transition | dips, then 5 cm one-frame pops from the first clamp | lifts ≤ 6 mm |
| Walk → stop transition | dips 3–5 cm | lift up to 5.6 cm ramping over 3–5 frames (≤ 3.4 cm per frame); about 1–2 px on the street |
| Idle, steady walk | within ±1 cm | idle soles +0.4 to +1 mm; walk lifts ≤ 6 mm on contact frames |

### 17.4 Saved appearance: investigation and current rule

Saved appearance is `AvatarConfig` (§10): seven indices, validated 0–63 by the backend. GRC-001 was sampled against the domain palettes (median texel colour per body region):

| Field | Options | GRC-001 depicts | Shown by GRC-001 today? |
|---|---|---|---|
| `body` | Slim / Regular / Broad | Regular | Regular only (no shape keys) |
| `skin` | 6 tones | ≈ tone 0 (`#fdc1a5`, nearest `#f6d3b3`) | **No**: baked into the texture |
| `hair` | 8 styles | short side-part (closest Short crop; the reference "Neat Side-Part") | No |
| `hairColor` | 7 | ≈ 1 (`#52321e`, nearest `#3d2817`) | No |
| `outfit` | 6 | Smart casual (blazer preset) | Index 1 only |
| `outfitColor` | 8 | burgundy `#4e1521`: **not in the palette** | No |
| `accessory` | 5 | None | Index 0 only |

GRC-001 matches almost no saved look, not even `DEFAULT_AVATAR` (skin 3, navy). Showing it to everyone would hide every user's skin tone and style. **Owner decision (G06.3C acceptance): saved look wins.**

| Appearance source (`CityIdentity.source`) | Player shown |
|---|---|
| `session` (signed in), `bridge` (web app's saved look, mock), `url` (`?avatar=`) | Procedural avatar with the saved look; the GLB is not downloaded |
| `guest`, `unavailable` (nothing saved can be shown) | GRC-001 |
| `checking` (sign-in resolving) | Procedural default, so a signed-in user never flashes GRC-001 |
| `VITE_CHARACTER_MODELS=off` | Procedural for everyone |

Nothing is written, migrated or discarded: the saved `AvatarConfig` passes through unchanged.

### 17.5 Proposed path to show saved appearance on the 3D character (no backend change)

1. **Tint masks for GRC-001 (frontend + one asset).** An ID mask texture (R = skin, G = hair, B = tintable garment) authored for GRC-001's UVs, plus a material patch that recolours those regions from the existing palettes (luminance-preserving). Covers `skin`, `hairColor`, `outfitColor`; `body` via `Body_Slim`/`Body_Broad` shape keys (asset) or, as an interim, a horizontal scale. GRC-001 would then be shown for every saved look whose `hair`, `outfit` and `accessory` it can represent (Neat Side-Part, Smart casual, None); others keep the procedural avatar. *(Corrected in G06.3D: Short crop is kept distinct from the side-part (specification §11.1), so this admits no existing saved look until Neat Side-Part, appended index 8, exists. See §18.)*
2. **Modular parts (specification §5.3, §11).** Hair, outfit and accessory parts on the master rig, mapped read-only from the existing indices; unmapped indices keep the procedural fallback.
3. **Owner decisions without backend changes:** an appended burgundy outfit colour and appended hair styles (Neat Side-Part, Textured Fade) need the frontend lists extended; the backend already accepts indices up to 63.

### 17.6 Run animation (proposal; no asset downloaded)

Specification §6.2 already requires `run` (20 frames, 0.67 s, reference 4.8 m/s). With it, a speed-based 1D blend replaces the ×3.5 walk:
- weight `w = clamp((v − 1.371) / (v_run − 1.371), 0, 1)`; the walk and run loops share a normalised phase, and the phase rate follows the blended stride so the planted foot keeps pace;
- street (4.83 m/s): pure run at about ×1; interiors (2.8 m/s): about 40 % run, a natural jog;
- start and stop keep using `start-walk`/`stop-walking` with phase matching against the blend;
- without a `run` clip the controller keeps today's walk-only behaviour (no fake run).

Asset requirements are in specification §6.6.

### 17.7 Verification (G06.3C)

- `tsc --noEmit` OK; ESLint OK on the changed files.
- Vitest: `playerCharacter` 27/27, `characterPreview` 11/11; scene/HUD/identity suites (`interiorPerformance`, `sceneTransition`, `app`, `api-mode`, `auth-identity`) 33/33.
- Live, Chromium, mock mode (dev server on a separate port): guest → GRC-001 with all four clips and transitions, 4.83 m/s, camera yaw unchanged, no drift when stopping; apartment interior likewise; `?avatar=` → saved procedural look, no GLB request; no new console errors (the only 404 is the browser's automatic `/favicon.ico`).
- Not run (per brief): production build, Playwright suites, full regression, visual review on a phone.

### 17.8 Remaining limitations

- Saved appearance is not yet shown **on GRC-001**; it is preserved by showing the procedural avatar (§17.4–17.5).
- No `run` clip: the street walk looks hurried (§17.6).
- Walk → stop lift of up to 5.6 cm for about 0.1 s (risk 17).
- No LOD2 file; NPCs remain procedural (out of scope for G06.3C).
- GRC-001 deviations from the specification (risk 15) and unrecorded provenance (risk 16).
- The dev-only readout `window.__grooveliPlayerAnim` (development builds only, like `__grooveliRender`).

## 18. G06.3D: modular customisation, second character, NPC pipeline, provenance (preparation)

Date: 2026-12-16. **No change to the live city**: the player, the controller, *saved look wins*, NPCs, staff, presence, pedestrians and the Games Zone crowd are as in §17. The full report is [CHARACTER_CUSTOMISATION_AND_ASSET_PREPARATION_REPORT.md](CHARACTER_CUSTOMISATION_AND_ASSET_PREPARATION_REPORT.md).

### 18.1 Implemented

| File | Change |
|---|---|
| `city/scripts/check-character.mjs` (+ `.d.mts`) | Read-only checker for any character GLB against the specification (§16 of the specification). Handles Meshopt files; uses only `three`. |
| `city/tests/characterCheck.test.ts` | 6 tests, on the real GRC-001 and GRC-002 |
| `city/assets/GRC-001.provenance.json`, `GRC-002.provenance.json` | Provenance records (specification §20); unknowns left `null` |
| `city/src/preview/CharacterPreview.tsx`, `city/character-preview.html` | The dev-only preview accepts `?asset=GRC-002` (the default stays GRC-001) |

### 18.2 Verified findings

- **GRC-002 is not production-ready:**
  - 57,660 triangles;
  - 3 × 2048² textures (about 64 MB of GPU memory uncompressed);
  - 41 `mixamorig:` joints that share no rest transform with GRC-001;
  - legs about 25 cm longer than the landmarks;
  - `startwalk` and `stopwalk` move the body 1.43 m and 1.69 m.

  On the positive side: `idle` and `walking` are in place, the soles are at −0.003 m, it faces +Z, and it renders cleanly in the premium style.
- **Recommended role:** NPC (the LOD2 pipeline pilot; standing and walking roles first) and modular reference (Long hair, Pantsuit preset, heels). **Not** a player appearance until a base-body choice exists (risk 19).
- **LOD2 reduction works:** Blender Decimate to 2,200–2,400 triangles keeps the design recognisable at 35, 71 and 125 px. Weights, grounding and walk speed are preserved.
- **Export:** 30 fps is mandatory before import (24 fps opened a 3.3 cm loop seam). Blender's Meshopt export works; its KTX2 option did not.
- **Tint masks:** cannot be colour-keyed from AI textures (risk 21).
- **GRC-001's hair is a side-part,** which no existing hair index represents, so masks on GRC-001 alone would admit no existing saved look (§17.5 corrected).

### 18.3 Proposed (not built)

- **Modular architecture** for AI-sourced art:
  - the parts are head, hair, outfit-body preset (the body from the neck down) and accessory, on one master rig;
  - one shared mask shader, with tints from the existing palettes;
  - 3–4 draws per character, and one instanced draw per crowd archetype;
  - staged M1 (masks) → M2 (rig and first parts) → M3 (accessories and body keys) → M4 (remaining indices).
- **No backend change.** New choices are appended to the frontend lists only by owner decision.

### 18.4 Open decisions

The eleven decisions are listed in §10 of the report. The main ones:
- GRC-002's role;
- how a base body is chosen;
- the master rig;
- outfit-body presets;
- starting M1 together with M2;
- emerald and burgundy colours;
- provenance (Meshy plan, input rights, rig and clip sources);
- `run` and NPC clip sources;
- GRC-002's re-export;
- the KTX2 encoder.
