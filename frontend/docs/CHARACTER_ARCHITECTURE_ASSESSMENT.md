# Grooveli City: Character Architecture Assessment (Assignment G06.3A)

Date: 2026-12-11 · Scope: `frontend/` only · Status: **read-only assessment**. No source file, dependency, backend file, landing page or Games Arena file was changed. Nothing was committed. G07 has not been started.

Companion document: [CHARACTER_ASSET_SPECIFICATION.md](CHARACTER_ASSET_SPECIFICATION.md) (the Blender-facing asset contract).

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
| Modular wardrobe sheet | Tops and outerwear (T-shirt, dress shirt, cardigan, blazer, executive jacket), bottoms (chinos, trousers, pencil skirt), footwear (sneakers, loafers, dress shoes, low heels), accessories (eyeglasses, smartwatch, briefcase, lanyard badge, ties). Items carry "Locked", "Unlocked" and "Promotion" badges. | Modular clothing on a shared skeleton (specification §9). **The lock and promotion badges have no backend support** (§10). Some labels are AI artefacts ("Proc…skirt", "BUINGI…AZER PROF.") and are not used as item names. |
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
- **Conclusion:** draw calls, not triangles, are the cost of today's characters. One `Avatar` costs 15–20 draws because each animated limb is its own mesh. A skinned character with 1–4 materials costs 1–4 draws, so a well-built GLB character should be **cheaper per person** than today's model even at 2–3× the triangles.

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

1. **Pedestrians and the Games Zone crowd are instanced inside their own components.** The placement logic (`pointOnLoop`, `makePedestrians`, crowd spots) can be reused unchanged, but the instanced render inside `Ambient.tsx` and `GameCrowd.tsx` must be replaced. That is a rendering change, not a movement change. `GameCrowd` belongs to the Games Zone from G06/G06.1, so changing it should be explicitly approved.
2. **Asynchronous loading.**
   - Interiors hide people for 3 frames for the contact-shadow bake, and report `SceneReady` after the first frame.
   - A GLB that arrives later must appear in place of the fallback without unmounting the rig or delaying `SceneReady`.
   - So: no React `Suspense` boundary around the rig; the fallback renders until the model is ready.
3. **The highlight ring** lives inside `Avatar` today. Keep it in the wrapper, outside the model.
4. **Seated and typing poses** rely on furniture heights: seat about 0.48 m, desk top 0.75 m, seated staff placed 0.1 m behind the chair centre. Sit and type clips must match (specification §6).
5. **`StaticBatch`** cannot merge skinned meshes. The new renderer does not use it.
6. **Reduced motion**: `still` must freeze the mixer in a neutral pose.
7. **Presence moves in 1 Hz steps.** Interpolating it is needed to show walking. That is a small presentation change in `Presence.tsx`.

## 14. Proposed character-rendering architecture (proposal, not implemented)

```
city/src/scene/characters/            (proposed)
  Character.tsx        drop-in for <Avatar>: same props, plus `lod` and `distanceHint`
  CharacterModel.tsx   skinned GLB assembly: body + parts from the manifest, tinted materials
  appearance.ts        AvatarConfig → part ids + tints (pure; unit-tested; the single mapping table)
  catalog.ts           loads /city/characters/v1/manifest.json; validates with zod (already a dependency)
  loaders.ts           one GLTFLoader with self-hosted Meshopt and KTX2; no Draco unless decided
  animation.ts         shared clip library (one GLB), per-character AnimationMixer, speed→timeScale,
                       pose/activity → clip mapping, reduced-motion freeze
  lod.ts               on-screen-height LOD choice + animation update throttling
  crowd/               instanced low-poly or baked-animation crowd for pedestrians and the Games Zone
```

| Capability | Status | Proposed approach |
|---|---|---|
| Player avatars | Existing (procedural) | `Character` with an LOD0 skinned model in interiors and LOD1 on the street |
| Street NPCs (presence) | Existing (procedural, mock only) | `Character` LOD1, or LOD2 beyond a distance; interpolate positions |
| Street pedestrians (crowd) | Existing (instanced boxes) | Phase 2: instanced low-poly crowd mesh (≤ 800 triangles) in a few poses. Optional later: vertex-animation texture. Keep the box figures as the low-tier fallback. |
| Office and interior NPCs | Existing (procedural) | `Character` LOD1; the shared clips `sit_type`, `sit_talk`, `sit_idle`, `stand_talk`, `stand_type`, `walk` |
| Shared animations | Not existing | One animation GLB on one canonical skeleton; clips bound by bone name; loaded once |
| Appearance variation | Existing (7 indices, colour tints) | Same seven indices, mapped to modular parts; palette tints on neutral textures. **No new API fields** (outfits are presets of parts). |
| Distance-based optimisation | Not existing | LOD by on-screen height; animation update rate halved for LOD1, a quarter for LOD2; mixers paused off-screen; shadows only on LOD0/LOD1 |
| Graceful fallback | Existing procedural `Avatar` | The fallback renders until the GLB is ready and stays on load error, on a low tier (option), with reduced data, and when the feature flag is off. Non-WebGL already falls back to the 2D directory. |
| Facial expressions and visemes | Not existing | Future, optional. Shape keys defined in the specification; no runtime use until a feature needs them. |
| Wardrobe unlocks, rewards, persistent customisation beyond `AvatarConfig` | **Not supported by the backend** | Out of scope until the product and backend teams define contracts |

Expected draw-call effect, as an estimate to verify once built:
- An HQ at high quality would go from 338 character draws to about 22 × 3 ≈ 66.
- The street player from 20 to about 3.
- Pedestrians stay instanced (7 draws or fewer).

## 15. Risks and open decisions

| # | Topic | Owner |
|---|---|---|
| 1 | **Index mapping.** Existing saved avatars use indices into today's lists. New parts must be appended and the mapping of old indices agreed (specification §10). | Product + frontend |
| 2 | **New appearance fields** (separate top/bottom/shoes, expressions, smartwatch, briefcase as their own choices) would change `AvatarConfig`, which needs a backend contract change. The recommendation is to express them as outfit presets. | Backend team |
| 3 | **Lock and promotion items** on the wardrobe sheet: no backend support; not to be shown. | Product + backend |
| 4 | **Hairstyles in the code with no reference art:** Braids, Locs, Buzz, Bald, plus the Cap and Headphones accessories. Assets are needed, or the frontend keeps procedural fallbacks for them. | Owner (assets) |
| 5 | **Asset licensing and provenance** of AI-generated and auto-rigged models, and of any animation library (for example Mixamo terms). | Owner |
| 6 | **Hosting and caching** for `/city/characters/…` (immutable headers), and a Content-Security-Policy if one is introduced | Frontend + deployment |
| 7 | **GPU budget on low-end devices.** The low tier should keep the procedural or instanced figures unless measurements show the GLB path is cheaper. | Frontend (measure) |
| 8 | **Changes to the Games Zone crowd** (`GameCrowd.tsx`) touch G06/G06.1 territory | Owner approval |

## 16. Suggested next steps (not started)

1. The owner produces one **pilot character** to the specification (body, a hairstyle, one outfit preset, the animation library), plus its LOD1.
2. A frontend milestone builds `scene/characters/` behind a flag, with the procedural `Avatar` as fallback:
   - player and interior staff first;
   - measured against this baseline (draw calls, triangles, load size, first-render time);
   - with tests for the appearance mapping and the fallback.
3. Then the remaining parts, presence interpolation and the instanced crowd.

Each step needs its own brief and owner approval. Nothing in this document has been implemented.
