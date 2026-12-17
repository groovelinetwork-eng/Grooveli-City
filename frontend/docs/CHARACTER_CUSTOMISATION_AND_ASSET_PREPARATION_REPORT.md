# G06.3D: Modular Character Customisation and Second Character Preparation

Date: 2026-12-16 · Scope: `frontend/` only · Status: **investigation and preparation complete; awaiting owner approval.** Nothing was committed or pushed.

Companion documents:
- [CHARACTER_ASSET_SPECIFICATION.md](CHARACTER_ASSET_SPECIFICATION.md), now **v1.3**: the provenance record (§20), the NPC LOD2 workflow (§21) and GRC-002's compliance (§22).
- [CHARACTER_ARCHITECTURE_ASSESSMENT.md](CHARACTER_ARCHITECTURE_ASSESSMENT.md): §18 and risks 19–25.

Each section is labelled:
- **Implemented:** code or files changed in this stage.
- **Verified:** measured on the files or in the browser.
- **Proposed:** a design that is not built.
- **Decision:** needs the owner.

## 1. Summary

| Topic | Outcome |
|---|---|
| Live city | **Unchanged.** GRC-001 is still the guest player; saved looks still use the procedural avatar; NPCs, staff, presence, pedestrians and the Games Zone crowd are untouched. |
| Second character (GRC-002) | A good-looking stylised model of the emerald suit design. It is **not production-ready**: 57,660 triangles (7× the player budget, 23× the NPC budget), 2048² textures, a skeleton that differs from GRC-001's, and start/stop clips with root motion. |
| Recommended role | **NPC (pilot for the LOD2 pipeline) and modular reference** (Long hair, a pantsuit outfit preset, heels). **Not** a player appearance yet: saved appearance has no field that could select it (§3). |
| Modular customisation | Architecture proposed in four stages, with no backend change. The first stage is tint masks for skin tone, hair colour and outfit colour. Colour masks **cannot** be generated automatically from AI-made textures (measured, §4.3). |
| NPC LOD2 pipeline | Requirements confirmed. A repeatable workflow is written (specification §21). Reducing GRC-002 to 2,200–2,400 triangles in Blender **kept the design recognisable at in-game sizes** (verified, §5.3). |
| Provenance | A record format is defined (specification §20), with a record file for each GLB. **Licence basis unknown for both files**: it depends on the Meshy plan used, the input images and the animation sources (§6). |
| Run animation | Requirements and workflow prepared. No asset was downloaded, bought or generated (§7). |
| New tooling | `city/scripts/check-character.mjs`: a read-only check of any character GLB against the specification, with tests. The dev preview page can also show GRC-002. |

## 2. What was implemented (no change to the live city)

| File | Change | Why |
|---|---|---|
| `city/scripts/check-character.mjs` (+ `check-character.d.mts`) | **New.** A read-only checker that turns the specification's acceptance rules into repeatable checks. It covers triangles per role, primitives, texture size and format, joint count and names, weights, grounding, height, facing, clip set, frame rate, in-place drift, loop seams, walk and run reference speed, and the provenance record. It handles Meshopt-compressed files and uses only `three`, which is already a dependency. | The "asset validation" step of the pipeline (§5.4). Usage: `node scripts/check-character.mjs <file.glb> [--role player\|npc] [--json]`; the exit code is 1 when any check fails. |
| `city/tests/characterCheck.test.ts` | **New.** Six tests: the checker on the real GRC-001 (it must agree with the live profile, 1.371 m/s and −0.016 m) and GRC-002, a provenance hash mismatch, bone-name normalisation, and a non-GLB input. | Locks the checker's behaviour. |
| `city/assets/GRC-001.provenance.json`, `GRC-002.provenance.json` | **New.** Provenance records (specification §20). They hold only facts taken from the files, the owner's messages and the Meshy terms. Every unknown is `null` and listed under `open`. | Provenance record (§6) |
| `city/src/preview/CharacterPreview.tsx`, `city/character-preview.html` | **Changed.** `?asset=GRC-002` makes the dev-only preview page show the second file. The default is still GRC-001, only the chosen file is downloaded, and the page title is now generic. | Evaluating GRC-002 rendered, without touching the city. The page is not part of the production build. |
| `docs/CHARACTER_ASSET_SPECIFICATION.md` → v1.3; `docs/CHARACTER_ARCHITECTURE_ASSESSMENT.md` | **Updated** | §8 below |

Not changed: anything under `city/src/scene` (the player, the controller, NPCs, staff, crowds, the camera, collision, navigation), the domain lists, the backend, the shared package and `package.json`. No dependency was added.

Evidence, not tracked by git: renders, screenshots and the measurement scripts are in `frontend/e2e/visual/out/g063d-characters/` (`images/`, `tools/`), next to the G06.3A tools.

## 3. GRC-002 evaluation (verified)

### 3.1 Measurements

Measurements were taken on the file `city/assets/GRC-002.glb` (6,532,524 bytes, sha256 `2c61ef32…`), by skinning it on the CPU, in the preview page and with the checker.

| Check | Specification | GRC-002 | GRC-001 (for comparison) | Result |
|---|---|---|---|---|
| Source | — | Meshy AI image-to-3D, 2026-12-16. Both are recorded in the mesh name. | not recorded in the file | — |
| Triangles | LOD1 ≤ 8,000 · LOD2 ≤ 2,500 | **57,660** (33,804 vertices). The Meshy "faces" figure is the real triangle count. | 7,991 | **Fail** for both roles |
| Meshes / primitives | ≤ 8 | 1 / 1 | 1 / 1 | Pass |
| Materials | role materials with tint regions (§9.3) | 1 baked material, double-sided | same | Gap: no tinting |
| Textures | ≤ 1024², KTX2 | 3 × **2048²**: base colour JPEG, normal PNG, metal-roughness PNG. About **64 MB** of GPU memory uncompressed. | 3 × 1024² PNG (about 16 MB) | **Fail** (size) |
| Skeleton | canonical names, ≤ 65 bones | 41 joints named `mixamorig:*`: GRC-001's 33 joints plus 8 thumb joints. Three.js strips the `:`. | 33, plain names | **Fail** (names) |
| Skeleton match with GRC-001 | identical rest data (§5.3) | Same hierarchy and parents, but **0 of 33** joints have the same rest transform. The hips are 0.159 m apart, the feet 0.148 m, and the hand rotations differ by up to 35° (76° for one finger). | — | **Not compatible** without retargeting |
| Proportions | hips 0.92 m, hip joints 0.88 m, knee 0.48 m, neck 1.50 m | hips 1.167 m, hip joints **1.127 m**, knee **0.620 m**, neck 1.514 m | hips 1.007, hip joints 0.952, knee 0.498, neck 1.475 | Legs about 25 cm longer than the specification; a fashion-illustration build |
| Height | skull 1.80 ± 0.03 m, plus up to 0.12 m of hair | top 1.860 m with hair, in heels | 1.854 m | Within the hair allowance |
| Ground | soles at 0 | −0.003 m in `idle` frame 0. The rest pose is centred on the origin (−0.951 m), as in GRC-001. | −0.016 m | Pass |
| Facing | +Z | +Z | +Z | Pass |
| Clips | in place, 30 fps, exact names | `idle` 5.733 s (172 frames); `startwalk` 3.133 s; `walking` 1.300 s (39 frames, seamless, in place, **1.493 m/s**); `stopwalk` 3.000 s | `idle`, `start-walk`, `walking` 1.371 m/s, `stop-walking` | `startwalk` and `stopwalk` have **root motion**: the hips travel 1.430 m and 1.685 m. The names differ from GRC-001's. |
| Scale tracks | none | on all 41 bones (all about 1) | same | Minor |
| Weights | ≤ 4 per vertex, normalised | normalised on all vertices | same | Pass |
| File | §9.5 | 6.53 MB, one scene | 3.11 MB, 10 scenes | Too large for a first street visit (≤ 3.0 MB for all characters) |
| Provenance | recorded | partly (tool, method, date) | partly (tool, from the brief) | **Open** (§6) |

### 3.2 Appearance against the saved-appearance options

| Field | GRC-002 depicts (median texel per body region) | Nearest existing option |
|---|---|---|
| `skin` | `#af7159` | tone 3 `#a76b43` (distance 24) |
| `hairColor` | `#3c140b` (very dark) | colour 1 `#3d2817` (distance 23) |
| `hair` | long, straight, solid | **4 "Long"**. Specification §11.1 already maps index 4 to "long straight (emerald suit sheet)". |
| `outfit` | green pantsuit, white blouse, cream heels | none. Specification §11.2 lists "Pantsuit (emerald sheet)" as a proposed appended preset. |
| `outfitColor` | emerald `#125a3e` | colour 6 `#15803d` (distance 38: visibly lighter; emerald is **not in the palette**) |
| `accessory` | small stud earrings | 0 "None" (earrings are not an option) |
| `body` | slim | **No field** for presentation or base body; `body` is Slim / Regular / Broad girth only |

### 3.3 Visual quality (verified in the preview)

Screenshots: `e2e/visual/out/g063d-characters/images/GRC-002-idle.png`, `-closeup.png`, `-walking-side.png`.

- The model is clean and stylised, and fits the "premium toy" direction: a readable face, solid sculpted hair, crisp colour blocking between jacket, blouse and trousers, and well-formed heels.
- The walk is natural, with a long stride and an arm swing.
- The texture is a typical AI atlas: dozens of fragmented UV islands with painted shading, and the face appears twice (`images/grc002-base-768.png`). This matters for recolouring (§4.3) and for reduction (§5.3).

### 3.4 Recommended role

**Recommendation:**
1. **An NPC**: first as the pilot for the LOD2 pipeline, then as a professional standing and walking NPC archetype.
2. **A modular reference**: for hair 4 "Long", the proposed "Pantsuit" outfit preset and heels.

**Not yet a female player appearance.**

| Role | For | Against | Verdict |
|---|---|---|---|
| **Female player appearance** | Looks right as a player; good close-up quality | No saved field can select it, because `AvatarConfig` has no base-body or presentation field. Inferring it from hair or outfit would be wrong, and it would change what existing saved values mean. Under *saved look wins* it could only be shown to guests, who already get GRC-001. It also needs a reduction to LOD1, in-place start/stop clips and its own controller profile. | **Not now.** It needs a base-body decision (§4.2, decision 2). |
| **NPC** | NPCs have no saved look, so a fixed appearance causes no saved-look conflict. The business suit fits HQ and the AI Center. A reduction to 2,200–2,400 triangles **reads as the same character at 35, 71 and 125 px** (verified, §5.3). `idle` and `walking` are in place. | Only `idle` and `walking` usable. **24 of the 34 HQ and AI Center staff are seated, and 5 more stand talking or typing**, which needs §6.2 clips that do not exist. Start and stop need re-exporting in place. Its own skeleton means its own clip set and its own crowd bake. | **Recommended**: first for standing and walking roles (5 of the 34 staff, 3 of them walkers; presence; a pedestrian archetype), once NPC replacement is approved |
| **Modular reference** | It is the only asset of the emerald sheet's long hair, pantsuit and heels, and the specification already names it as their source | A fused mesh: hair, clothes and body are one surface, so its parts cannot be extracted as they are (§4.2). It is a design and proportion reference for authoring parts. | **Recommended** alongside the NPC role |

## 4. Modular customisation architecture (proposed)

### 4.1 Constraints (verified)

- **Saved appearance is `AvatarConfig`.** Seven indices; the backend accepts each from 0 to 63 and rejects extra fields. **No backend change is proposed.** New choices are only ever appended to the frontend lists, so existing saved values keep their meaning.
- **The assets are AI-generated whole characters:**
  - one fused mesh with a baked texture;
  - an auto-rig with its own rest pose (GRC-001 and GRC-002 share no identical joint);
  - no body under the clothes, no scalp under the hair, no shape keys.
- **The specification's modular model needs more than that:** a master rig, bodies split into 8 pieces, and role materials (§5.3, §7.3, §9.3). AI output does not provide any of these; they must be authored.

### 4.2 Per field

| Field | Technique | What the asset must provide | Accuracy risk (honest) | Runtime cost |
|---|---|---|---|---|
| `skin` (6 tones) | **ID mask** plus a **neutralised texture**: the skin region repainted near-white, keeping its shading as luminance detail. The shader computes tint × detail inside the mask. | A mask channel and the neutralised regions, authored in Blender per character or part | Baked lighting in AI textures survives as detail. Large shifts (tone 0 ↔ 5) can look chalky or muddy. **Must pass the round-trip test (§4.4).** | 1 extra texture sample; no extra draw |
| `hairColor` (7) | Same mask approach, using the hair channel | A near-white hair texture. GRC-002's hair is too dark to neutralise from the bake: its brightest channel is 60/255, so reaching blonde `#d9b26f` would amplify JPEG noise 3.6–10×. | High on dark baked hair; needs a repaint | as above |
| `outfitColor` (8) | Mask on the **tintable garment** (jacket or blazer); fixed garments keep their colours | A mask that separates tint from fixed garments; a near-white jacket | Low once repainted; emerald and burgundy are not in the palette (decision 6) | as above |
| `hair` (8 + appended) | **Separate hair meshes** on a bald base head | A sculpted scalp under the hair. Fused AI heads have none, so the head must be remodelled. One mesh per style at LOD1 and LOD2. | Without a scalp, swapping hair leaves holes | +1 primitive |
| `outfit` (6 + appended) | **Outfit-body presets** (recommended for AI-sourced art): each preset is the whole body from the neck down, hands included, carrying its own skin region. Head and hair are separate. | One mesh per preset per base body per LOD, on the master rig | No hidden body under clothes, so no poke-through in the sitting clips; neck seams hidden by collars | 1 primitive |
| `accessory` (5) | Rigid meshes parented to a bone (glasses, headphones and cap to `Head`) or skinned (lanyard) | Small parts at 256²; a cap needs a cap-compatible hair variant, or hides the top of the hair | Hair intersection with a cap and headphones | +0–1 primitive |
| `body` (3) | `Body_Slim` and `Body_Broad` shape keys on every outfit-body preset; interim: lateral spine-bone scale (§4.3 of the specification) | Shape keys sculpted in Blender; AI tools do not output them | The interim bone scale distorts sleeves and lapels; review needed | Morph targets on the GPU, no extra draw |
| **Base body (presentation)** | **No field exists.** Options: (a) one shared base for everyone; (b) **append body shapes to `BODY_TYPES`**, a frontend list change the backend already accepts (indices ≤ 63); (c) a new field, which needs backend approval. Never inferred from hair or outfit. | (a) 1 base; (b) and (c) N bases, each multiplying the outfit presets | Product and inclusion question | — |

### 4.3 Can tint masks be generated automatically from AI textures? **No** (verified)

The experiment clustered GRC-002's base-colour texels into five colours, then cross-checked each cluster against the body region (dominant bone) of the vertices using it. Script: `tools/mask-test.py`; image: `images/mask-auto-768.png`.

| Body region | Cluster shares |
|---|---|
| Feet (cream heels) | cream 59 %, **skin 39 %** |
| Head | hair 43 %, skin 40 %, blouse 11 % (lit skin and eye whites) |
| Hands | skin 80 %, blouse 9 % (cuffs, correctly) |
| Legs | suit 90 %, skin 5 % |

Strong colours separate cleanly: suit and hair. **But 39 % of the shoe surface falls in the skin cluster**, so a skin-tone change would recolour the heels. The measure of uncertain texels looked low (0.9 %), but it hides this confident misclassification.

Conclusion: masks must be authored per region, combining geometry (vertex groups or bones) and colour, then hand-corrected and reviewed. That is an asset step (specification §21, step 7), not something the frontend can derive.

### 4.4 Accuracy rule (proposed acceptance test; prevents inaccurate recolouring)

A model is admitted for a tint field only if both of these pass:
1. **Round trip.** Tinting each region back to its original median colour reproduces the original texture within **ΔE2000 ≤ 3** (median) per region.
2. **Visual review.** Every palette entry, at 71 px and 125 px, against the procedural avatar with the same saved look.

Fields that fail keep the procedural fallback for that saved look.

### 4.5 Materials, atlases and performance

- **One shader program for every character:** `MeshStandardMaterial` with an `onBeforeCompile` mask patch and a constant program cache key. This means:
  - no per-character shader compile;
  - tints are uniforms on materials cached by colour combination (the player and named NPCs);
  - crowds use per-instance attributes.
- **Atlases per part,** as in specification §9.4: head 512², hair 512², outfit-body 1024², accessories 256², mask at most 512². **KTX2 in production:** a 1024² texture costs about 0.7 MB of GPU memory instead of about 5.3 MB uncompressed.

| Approach | Main-pass draws per character | Triangles | GPU textures (uncompressed / KTX2) | Notes |
|---|---|---|---|---|
| Fused, no masks (GRC-001 today) | 1 | 7,991 | about 16 MB / about 2 MB | Cannot show saved looks |
| Fused **+ tint masks** (stage M1) | 1 | same | +about 1 MB mask | +1 texture sample; shows tints only |
| Modular: head + hair + outfit-body (+ accessory) (stage M2) | **3–4** (player ≤ 5 ✓, named NPC ≤ 5 ✓) | ≤ 8,000 / ≤ 2,500 assembled | per unique part, shared across characters | Merging parts with different textures needs a shared atlas; 3–4 draws without it |
| Crowd archetype (pre-assembled LOD2, one atlas) | **1 instanced draw per archetype** | 1,800–2,200 | 1 atlas per archetype | Better than the specification's ≤ 4 if masks replace the tint/fixed material split |

### 4.6 Staged path (proposed; each stage needs its own approval)

| Stage | Delivers | What saved appearance gains |
|---|---|---|
| **M1: masks on fused characters** | GRC-001: an authored mask and neutralised texture; frontend shader patch; an `AvatarConfig` → capability resolver (pure, tested); the round-trip test. *Saved look wins* becomes field by field. | `skin`, `hairColor` and `outfitColor`, but only for looks whose `hair`, `outfit` and `accessory` GRC-001 can show. Its hair is a side-part, and no existing hair index is one: Short crop is kept distinct (specification §11.1), and Neat Side-Part is the proposed appended index 8. So **M1 alone admits no existing saved look**. Even after index 8 is appended, it covers **1 of 270** hair × outfit × accessory combinations. (Assessment §17.5 listed Short crop here; that was too loose and is corrected in §18.) |
| **M2: master rig and first parts** | Rig decision (decision 3); a bald base head; hair parts **Neat Side-Part** (from GRC-001) and **Long** (from GRC-002); outfit-body presets **Smart casual** (GRC-001) and **Pantsuit** (GRC-002, appended); both levels | Hair 4 and the appended 8; outfit 1 and the appended Pantsuit |
| **M3: accessories and body** | Glasses and lanyard; `Body_Slim` and `Body_Broad` keys | `accessory` 1 and 4; `body` 0–2 |
| **M4: remaining indices** | Short crop, Afro, Braids, Bun, Buzz, Locs; Business suit, Hoodie, Creative jacket, Scrubs, Kaftan; Headphones, Cap | Every index; until then each falls back to the procedural avatar |

Throughout, nothing is written or migrated, and an index without an asset renders the procedural avatar (specification §11, §12).

## 5. NPC LOD2 asset pipeline

### 5.1 Confirmed requirements (from specification v1.2; unchanged)

- **Triangles:** **≤ 2,500** per assembled NPC. Crowd archetypes aim for 1,800–2,200 (§6.5, §9.1).
- **Style:** the same premium style as the player. LOD2 is a reduction of the same design: silhouette, hair shape, garment layering and colour blocking are kept, and only small details are lost (§2). **NPCs are never block figures** in normal operation (§12).
- **Textures:**
  - shared with LOD1, at most 1024² outfit and skin atlases;
  - KTX2 in production;
  - all characters in a scene ≤ 48 MB of GPU memory (§9.4).
- **Draw calls:**
  - ≤ 8 primitives as delivered;
  - ≤ 5 per named NPC in production;
  - crowds ≤ 4 instanced draws per archetype (§9.2).
- **Skeleton and clips:** the master skeleton, identical in every file. In-place clips at 30 fps, with the names and frame counts of §6.2. Roles need `idle` and `walk`, plus `sit_idle`, `sit_type`, `sit_talk`, `stand_talk` and `stand_type` (§5.3, §6).
- **Runtime:**
  - named NPCs: individual mixers, at most 32 per scene, updated every second frame;
  - crowds: instanced with a shared baked animation, **no mixer per pedestrian** (§6.4–6.5).
- **Acceptance:** the §16 checklist, now including the checker and provenance; LOD1 and LOD2 reviewed side by side at 35, 71 and about 125 px.

### 5.2 Workflow

The steps are summarised here; the full version is in specification §21. "Verified" means it was tried on GRC-002 in a scratch copy; nothing in the repository was changed by these trials.

| # | Step | Verified? |
|---|---|---|
| 1 | **Approve and record**: brief, source tool and plan, input image rights; provenance record started (§20) | Process |
| 2 | **Generate** (Meshy or another tool). Keep the original export unmodified in `assets-src/` (the Meshy terms forbid removing AI identifiers). | — |
| 3 | **Blender scene at 30 fps before import or retarget.** Blender's default 24 fps resampled the clips (`walking` 1.300 → 1.292 s, a **3.3 cm loop seam**); at 30 fps the seam was 0. | **Verified** |
| 4 | **Rig to the master rig.** Rename tool prefixes (`mixamorig:` → plain): renaming the 41 bones kept the vertex groups and the clips bound (walk 1.489 m/s afterwards). Match the master rest pose per §5.3. | **Rename verified**; master rig pending decision 3 |
| 5 | **Reduce** with Decimate (Collapse, triangulate), placed before the Armature modifier: 57,660 → **2,400** and **2,200** triangles; weights carried over. Retopology plus a bake is optional for featured NPCs (it improves the face at 125 px). | **Verified** (§5.3) |
| 6 | **Limit influences to 4 and normalise** (Weight Paint → Limit Total, Normalize All). Without this, 80 vertices had more than 4 influences and the exporter truncated them silently. | **Verified** |
| 7 | **Materials:** author the ID mask and neutralised texture (§4.2–4.4); textures at 1024², KTX2 | 1024² scale **verified**; masks: decision 5 |
| 8 | **Animations:** in-place versions of all required clips on the master rig. Remove root motion at the source, as GRC-001's fourth export did. | GRC-002's start and stop fail (1.43 m, 1.69 m) |
| 9 | **Export:** §13 settings plus Blender's built-in **Meshopt** (`export_meshopt_compression_enable`). It decoded correctly in three.js's decoder and in the checker (6.5 MB → **1.6 MB** with 1024² textures). Blender's KTX2 option (`export_use_ktx_compression`) produced **no KTX2** here (byte-identical output), so KTX2 needs a separate encoder. | Meshopt **verified**; KTX2 **not verified** |
| 10 | **Validate:** `node scripts/check-character.mjs <file> --role npc`, the rig comparison (`compare-rig.mjs`), and a visual review at 35, 71 and 125 px | **Implemented** |
| 11 | **Integrate** (separate approval): manifest entry, LOD2 mounting, mixer throttling and crowd baking (specification §6.5, §12) | Not started (per brief) |

### 5.3 Reduction feasibility (verified)

GRC-002 was reduced to 2,400 triangles in Blender 5.3.1 and rendered with an orthographic camera like the city's.

| Measure | Full (57,660) | LOD2 test (2,400) | LOD2 workflow test (2,200, 30 fps, renamed, 1024², Meshopt) |
|---|---|---|---|
| At 35 and 71 px | — | **Same character**: silhouette, long hair, blouse under the jacket, colour blocking | — |
| At 125 px | — | Same; the face shading is slightly softer | — |
| Soles in `idle` | −0.003 m | −0.003 m | −0.004 m |
| `walking` reference speed | 1.493 m/s | 1.480 m/s (24 fps resample) | 1.489 m/s |
| Loop seam | 0 | **3.3 cm** (24 fps) | **0** (30 fps) |
| File | 6.53 MB | 4.53 MB (2048² textures) | **1.60 MB** |

Images: `images/ingame-sizes.png` and `images/closeup-full-vs-lod2.png`.

**Limits of this test:**
- textures were scaled, not re-baked;
- the skeleton is GRC-002's own;
- start and stop still have root motion;
- no tint mask was made.

## 6. Provenance and licensing

### 6.1 What is known (verified)

| Item | GRC-001 | GRC-002 |
|---|---|---|
| Generation tool | Meshy AI, as stated in the G06.3D brief; **not recorded in the file** | **Meshy AI**: mesh name `Meshy_AI_Emerald_Suit_Character_Model_20261216_image-to-3d-texture` |
| Method / date | unknown / unknown | **image-to-3D / 2026-12-16** (from the mesh name) |
| Input | probably the burgundy blazer sheet (to confirm); rights unknown | probably the emerald suit sheet (to confirm); rights unknown. The reference sheets are not in the repository. |
| Rig | unknown tool; Mixamo-convention names | unknown tool; `mixamorig:` prefix (Mixamo convention) |
| Animations | sources unknown. Modification history from the owner's messages: clips re-ordered, re-exported, made in place (fourth export). | sources unknown; start and stop still have root motion |
| Export | Khronos glTF Blender I/O v5.3.43; settings unknown | same |
| Licence | **unknown** | **unknown** |

### 6.2 What the published terms say (evidence, not a conclusion)

**Meshy Terms of Use, "Last Updated: December 4, 2026",** read on 2026-12-16 at <https://www.meshy.ai/terms-of-use>, and the pricing page:
- **§3.2:**
  - **Free plan:** Meshy owns the output and licenses it to the customer under **CC BY 4.0, "as long as the free plan customer provides appropriate credit to Meshy"**.
  - **Paid plans:** customers "own their Customer Output" (to the extent the law allows).
  - The pricing page summarises it as: Free "CC BY 4.0 license (commercial use with attribution)"; paid "Private & Customer owned".
- **§2.3 and §3.1:** "Service Assets" ("animations, character rigs, precomputed textures") are licensed royalty-free **only as incorporated into the customer's output**. Ownership is not transferred.
- **§2.4:** do not "remove, alter, disable, or otherwise tamper with" AI identifiers (watermarks or metadata).
- **§7.2:** the output "may not qualify for intellectual property protection" and is not guaranteed to be unique.
- **§3.3 and §3.7:** items shared to the Meshy Community are CC0, and shared links are for personal, non-commercial use.

**Mixamo (Adobe):** the FAQ page refused automated access (HTTP 403). **Mixamo's terms are not verified;** if any clip came from Mixamo, the owner must record its terms.

**Implications** (for the owner to confirm, not legal advice):
- whether the project owns the models or must credit Meshy depends on **the plan used on each generation date**;
- if any asset is CC BY, the product needs an attribution (for example a credits line), which would be a frontend task;
- renaming meshes and bones in the pipeline may touch metadata that Meshy treats as an identifier, so the original export is kept unmodified in `assets-src/`, and the provenance record cites it.

### 6.3 Record format and gaps

- **Format:** specification §20 defines a `<asset>.provenance.json` record beside each GLB. The checker fails a file without one, warns while fields are `null`, and fails a record whose sha256 belongs to another file.
- **Missing for both files:**
  - the Meshy account plan at generation;
  - the input image or prompt, its source and the rights to it;
  - the rigging tool;
  - the source and terms of every animation clip;
  - the Blender source file and export settings;
  - who recorded the information.
- **Missing for GRC-001 only:** the generation method and date.

## 7. Run animation (requirements and workflow only)

Nothing was downloaded, bought or generated. **The requirements** come from specification §6.6 and are now checked automatically:
- **Skeleton:** the same skeleton as GRC-001 (33 joints `Hips` … `RightHandIndex4`, the same rest pose), as an extra Action named `run` in GRC-001's file.
- **In place:** hips drift < 0.01 m per loop.
- **Loop:** a seamless loop of one stride, 20 frames recommended, at 30 fps.
- **Reference speed:** 4–5.5 m/s (target about 4.8). The checker measures it from the planted ankle.
- **Contact frames:** recorded (left at frame 0 preferred).
- **Export:** the same export settings as the current file, scale tracks off.
- **Provenance:** recorded.

**Workflow:**
1. The owner approves a source:
   - Meshy's animation library, if the plan covers it; Service-Asset terms apply (§6.2);
   - Mixamo (terms to record);
   - hand-keyed in Blender.
2. Apply it to **GRC-001's own armature** in GRC-001's Blender file (not a re-rig).
3. Use a 30 fps scene; trim one stride; set the last key equal to the first; remove root motion.
4. Name the Action `run` and re-export all five clips with the fourth export's settings.
5. Run `node scripts/check-character.mjs assets/GRC-001.glb`: `run-speed` must pass, and `in-place:run` and `loop:run` must pass.
6. Owner visual review in the preview page (a run slot will be added there).
7. A separate approval for the frontend blend (specification §6.6).

## 8. Documentation changes

- **`CHARACTER_ASSET_SPECIFICATION.md` → v1.3:**
  - status line and a "Revision 1.3" table;
  - §6.6: run workflow and automatic checks;
  - §9.3: masks for AI-generated textures must be authored, plus the round-trip acceptance test;
  - §13: 30 fps scene and Meshopt export verified, KTX2 not verified;
  - §16: checker and provenance in the checklist;
  - new **§20** (provenance record), **§21** (NPC LOD2 workflow) and **§22** (GRC-002 compliance).
- **`CHARACTER_ARCHITECTURE_ASSESSMENT.md`:**
  - update note;
  - risks 19–25;
  - new **§18** (G06.3D summary and pointers);
  - §16 closing line.
- **This report.**

## 9. Verification

- **Checker** on GRC-001, GRC-002 and the two scratch LOD2 files. Its numbers match the independent scratch measurements: 7,991 and 57,660 triangles; walk speeds 1.371 and 1.493 m/s; soles −0.016 and −0.003 m; hips travel 1.430 and 1.685 m. The Meshopt path was exercised on Blender's Meshopt export.
- **Vitest:** `characterCheck` 6/6, `characterPreview` 11/11, `playerCharacter` 27/27 (44 total).
- **`tsc --noEmit`** on the city: OK. **ESLint** on the changed and new files: OK.
- **Preview page** in Chromium (mock mode, my own dev server on port 3021, since stopped):
  - `?asset=GRC-002` loads only GRC-002's binary and shows its four clips, measurements and specification deviations;
  - the console shows only the known test artefacts (HMR websocket on port 3001, GPU readback notices).
- **Not run** (per the brief): production build, full regression, Playwright suites, live city checks. The live city code was not changed.

## 10. Decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| 1 | **GRC-002's role** | NPC (LOD2 pipeline pilot; standing and walking roles first) plus modular reference. Not a player appearance yet. |
| 2 | **How a base body or presentation is chosen** | (a) one shared base; (b) append body shapes to `BODY_TYPES` (frontend list; backend already accepts); (c) a new field (backend approval). Not inferred from hair or outfit. Product decision. |
| 3 | **Master rig** | Adopt **GRC-001's skeleton** as master v1 (the controller and clips are already tuned to it; it is closest to the specification). GRC-002 is then refitted to it, which shortens its legs, or kept on its own rig for a few NPCs, which needs its own clip set and crowd bake. |
| 4 | **Modular body model** | **Outfit-body presets** (head + hair + outfit-body + accessory) instead of the specification's 8-piece body split, for AI-sourced art |
| 5 | **Start M1** (tint masks for GRC-001) and who authors masks and neutralised textures | Approve only together with M2, because M1 alone admits no existing saved look (§4.6) |
| 6 | **Palette:** add emerald and burgundy as appended outfit colours? | Owner choice; frontend list change only |
| 7 | **Provenance:** the Meshy plan per generation date, input images and their rights, rig and animation sources, who records them; whether CC BY attribution is needed | Fill both records before production use |
| 8 | **Run clip:** approve a source | See §7 |
| 9 | **NPC clips** `sit_idle`, `sit_type`, `sit_talk`, `stand_talk`, `stand_type`: approve a source | Needed for 29 of the 34 interior staff |
| 10 | **GRC-002 re-export:** start and stop in place, a 30 fps scene, renamed bones | Needed before any use |
| 11 | **KTX2 encoder** for the asset makers (not an app dependency) | Pick one tool and verify it |
