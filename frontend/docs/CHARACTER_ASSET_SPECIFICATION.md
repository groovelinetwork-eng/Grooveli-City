# Grooveli City: 3D Character Asset Specification (v1)

Date: 2026-12-11 · Assignment G06.3A · Status: **proposed specification for owner review**. Nothing here is implemented yet.

This is the contract between the people making characters in Blender (with AI-assisted modelling and auto-rigging tools) and the city app's planned character renderer. A file that follows it should load with no hand-fixing.

The measured facts behind each number are in [CHARACTER_ARCHITECTURE_ASSESSMENT.md](CHARACTER_ARCHITECTURE_ASSESSMENT.md). Words in **MUST** are hard requirements: the importer will reject or mis-render files that break them. **SHOULD** marks a strong recommendation.

## 1. Summary card

| Topic | Rule |
|---|---|
| Units | 1 Blender unit = 1 metre; Unit Scale 1.0; model at real human size |
| Up / forward | Blender: Z up, the character **faces −Y** (toward the Front-view camera). After export to glTF: Y up, faces **+Z**. |
| Origin | World origin (0,0,0), on the ground, centred between the feet. Soles at Z = 0. |
| Height | 1.80 m to the top of the skull (hair excluded), tolerance ±0.03 m. Hair volume may add up to 0.12 m. |
| Rest pose | A-pose: upper arms 40° (±5°) below horizontal, palms facing the thighs, legs straight, feet 0.19 m apart (centre to centre), facing forward |
| Skeleton | The canonical humanoid in §5: exact names, ≤ 65 bones, ≤ 4 weights per vertex |
| Animation | In-place clips only (no root motion), 30 fps, quaternion tracks, exact clip names from §6 |
| Triangles | Player/interior LOD0 ≤ 20,000 · LOD1 ≤ 8,000 · LOD2 ≤ 2,500 · crowd ≤ 800 |
| Materials | glTF metallic-roughness; ≤ 5 materials at LOD0, ≤ 3 at LOD1 and LOD2, 1 for the crowd |
| Textures | ≤ 1024² (hair ≤ 512²); KTX2 preferred, WebP accepted |
| Files | `.glb`, Meshopt-compressed; versioned names (`-v1`); sizes in §8 |

## 2. Units, axes and scene setup

1. **Scene Properties → Units:** Metric, Unit Scale **1.0**, Length in metres.
2. Model at **real scale**. The city multiplies by 1.45 at runtime; interiors use 1.0. **Do not** pre-scale for the city.
3. **Orientation in Blender:** the character's face, toes and chest point toward **−Y**. Pressing Numpad 1 (Front view) shows the face.
4. **Before export, apply all transforms** (Ctrl+A → All Transforms) on the armature and every mesh. Location (0,0,0), rotation (0,0,0), scale (1,1,1) everywhere.
5. Export with **+Y Up** (the glTF default). Blender (x, y, z) becomes glTF (x, z, −y), so a −Y-facing character faces **+Z** in three.js. That is the forward axis every controller in the city already uses (heading 0 = +Z).
6. **No parent offsets.** The armature object sits at the origin; meshes are parented to it with an Armature modifier, not to a bone.

## 3. Origin, ground and size

### 3.1 Origin and ground

- The origin is the point on the floor midway between the feet in the rest pose.
- The lowest point of the shoe soles is at **Z = 0.000 m** (tolerance +0.005, never negative).
- Heeled shoes keep the sole tip and heel at Z = 0. The heel may raise the heel of the foot by at most 0.04 m, with no change to the skeleton.

### 3.2 Body landmarks

These keep the new models compatible with existing furniture, seat and desk heights, collision radii and camera framing. Values are for the **regular** body, in the Blender Z height, ±0.02 m unless noted.

| Landmark | Height (Z) | Lateral (X) | Notes |
|---|---|---|---|
| Top of skull | 1.80 | 0 | Hair excluded |
| Eye line | 1.66 | ±0.050 (pupils) | |
| Chin | 1.49 | 0 | Head (chin to skull top) ≈ 0.31 m, about 5.8 heads tall, as in the reference turnarounds |
| `neck` joint | 1.50 | 0 | |
| `leftUpperArm` / `rightUpperArm` joints | 1.42 | ±0.20 | Shoulder width between joints 0.40 m |
| `hips` joint | 0.92 | 0 | |
| `leftUpperLeg` / `rightUpperLeg` joints | 0.88 | ±0.095 | Must match today's hip pivots |
| `leftLowerLeg` (knee) | 0.48 | ±0.095 | |
| `leftFoot` (ankle) | 0.08 | ±0.095 | |
| Wrist in rest pose | ≈ 1.03 | ≈ ±0.58 | Follows from the 40° A-pose and a 0.50 m shoulder-to-wrist length |

### 3.3 Silhouette limits

| Measurement | Limit |
|---|---|
| Body width at the elbows, with arms hanging naturally | ≤ 0.56 m (regular); interior collision radius 0.28 m |
| Front-to-back depth at the chest, including outerwear | ≤ 0.34 m |
| Afro, puffs and other big hair | ≤ 0.46 m wide, ≤ 0.12 m above the skull |

### 3.4 Body types (`AvatarConfig.body` 0/1/2: slim, regular, broad)

- The regular body is the base mesh.
- Provide two **shape keys** on the body and on **every garment**, named exactly `Body_Slim` and `Body_Broad`. Each key is applied at value 1 for its type.
  - `Body_Slim`: torso and limb girth × about 0.88.
  - `Body_Broad`: torso and limb girth × about 1.15.
  - Height and joint positions stay the same.
- If a tool cannot produce them, leave them out. The runtime will then scale the `spine`, `chest` and `upperChest` bones sideways (0.88 / 1.15), which is a coarser look.

### 3.5 Seated and typing compatibility (interiors)

- Seat top height is **0.48 m**; desk top is **0.75 m**.
- In `sit_*` clips, with the origin still on the floor:
  - the buttocks rest at Z = 0.48 m;
  - the pelvis stays **directly above the origin**. The app already places a seated character's origin 0.10 m behind the chair centre, so do not add another offset;
  - thighs point forward (−Y in Blender) and are roughly horizontal, with the feet flat on the floor.
- In `*_type` clips, the hands rest at Z ≈ 0.76–0.78 m, about 0.30–0.35 m in front of the chest.

## 4. Mesh rules

1. Use triangles or quads; the exporter triangulates.
2. Normals:
   - no n-gons with holes, no zero-area faces, no loose vertices;
   - normals consistent and outward, with **Auto Smooth or custom split normals** applied;
   - export normals.
3. **One UV map** named `UVMap`, in 0–1 space, with no overlapping islands on any baked texture.
4. **Body split for modular clothing.** The body is cut into separate mesh objects so garments can hide what they cover. Name them exactly:
   - `body_head`
   - `body_torso`
   - `body_arms_upper`, `body_arms_lower`
   - `body_hands`
   - `body_legs_upper`, `body_legs_lower`
   - `body_feet`

   Cut along clothing seams (neckline, mid-upper-arm, elbow, wrist, waist, mid-thigh, knee, ankle) and keep the borders welded visually (matching normals).
5. **Eyes, teeth, tongue:** part of `body_head`, or `body_eyes` if they need a separate material. No transparent cornea.
6. **No hidden geometry inside garments.** Delete body faces a garment always covers in the same part file, or rely on the body split above.
7. **Garment offset from skin:** 3–6 mm. Test for poke-through in every required clip in §6.

## 5. Skeleton (canonical humanoid)

### 5.1 General rules

- One armature named `Armature`.
- **The bone names below are mandatory.** They are case-sensitive and must not contain `:`, `.`, `/` or spaces; three.js strips those characters and clip binding would break.
- Tools that produce other names (Mixamo `mixamorig:Hips`, AccuRIG/Character Creator `CC_Base_Hip`, Rigify `DEF-spine`) must be **renamed** before export. A rename table for Mixamo is given.
- **Rest pose = bind pose = the A-pose** in §1. Bone roll: the local Y axis runs along the bone (Blender default).
- **Weights:**
  - at most **4 influences** per vertex, normalised to 1.0 ("Limit Total" 4, then "Normalize All");
  - no vertex weighted to `root`.
- **Optional bones:**
  - fingers;
  - `jaw` and the eye bones (only needed with facial expressions, §7);
  - the prop sockets `propRight` (child of `rightHand`) and `propLeft` (child of `leftHand`), at the palm centre, Y along the fingers. These hold a briefcase, phone or tablet. Mark them **Deform on with no vertex weights**, so "Export Deformation Bones Only" keeps them.
- **No extra deforming bones** (no twist, cloth or IK helpers in the exported file). Disable "deform" on helper bones and export **deformation bones only**.
- **Limit:** ≤ 65 exported bones.

### 5.2 Bone list

| Bone | Parent | Mixamo source name | Required |
|---|---|---|---|
| `root` | — (at the origin, pointing +Z) | (add manually) | **Yes** |
| `hips` | `root` | `mixamorig:Hips` | Yes |
| `spine` | `hips` | `mixamorig:Spine` | Yes |
| `chest` | `spine` | `mixamorig:Spine1` | Yes |
| `upperChest` | `chest` | `mixamorig:Spine2` | Yes |
| `neck` | `upperChest` | `mixamorig:Neck` | Yes |
| `head` | `neck` | `mixamorig:Head` | Yes |
| `leftShoulder` / `rightShoulder` | `upperChest` | `mixamorig:LeftShoulder` / `RightShoulder` | Yes |
| `leftUpperArm` / `rightUpperArm` | shoulder | `…LeftArm` / `…RightArm` | Yes |
| `leftLowerArm` / `rightLowerArm` | upper arm | `…LeftForeArm` / `…RightForeArm` | Yes |
| `leftHand` / `rightHand` | lower arm | `…LeftHand` / `…RightHand` | Yes |
| `leftUpperLeg` / `rightUpperLeg` | `hips` | `…LeftUpLeg` / `…RightUpLeg` | Yes |
| `leftLowerLeg` / `rightLowerLeg` | upper leg | `…LeftLeg` / `…RightLeg` | Yes |
| `leftFoot` / `rightFoot` | lower leg | `…LeftFoot` / `…RightFoot` | Yes |
| `leftToes` / `rightToes` | foot | `…LeftToeBase` / `…RightToeBase` | Yes |
| `left{Thumb,Index,Middle,Ring,Little}{Proximal,Intermediate,Distal}` (and `right…`) | hand / previous finger bone | `…LeftHandThumb1–3`, `…Index1–3`, `…Middle1–3`, `…Ring1–3`, `…Pinky1–3` | Recommended for LOD0 and LOD1 (typing and holding poses). LOD2 may weight fingers to the hand. |
| `jaw`, `leftEye`, `rightEye` | `head` | — | Optional (§7) |
| `propLeft`, `propRight` | hands | — | Optional sockets (Deform on, zero weights; see §5.1) |

### 5.3 One skeleton for everyone

**All characters, all LODs and the animation library use this exact hierarchy and rest pose.** Proportion differences between characters must stay small: ±3% bone length. Clips store rotations, so they carry across characters, but large proportion changes cause foot sliding and hands passing through the desk.

## 6. Animation

### 6.1 General rules

- **In-place only. No root motion.**
  - The game moves the character itself (collision, navigation and seat placement already live in code).
  - The `root` bone has **no keys**.
  - `hips` may move up and down and sway sideways (±0.03 m) but must not drift forward or back over a cycle. Net horizontal displacement per loop is < 0.01 m.
- **30 fps.** Loop clips start and end on the same pose: the last frame equals the first, and the exporter must not duplicate it in a way that hitches.
- **Rotation tracks only**, except `hips` (rotation and translation). No scale keys. "Always Sample Animations" on.
- **Foot timing for blending:** in `walk` and `run`, the **left heel contacts the ground at 0%** and the right heel at 50% of the clip.
- The runtime scales playback to the character's speed: `timeScale = speed ÷ reference speed`. Keep strides natural at the reference speed below.

### 6.2 Required clips (names are exact)

| Clip | Loop | Length | Reference / use |
|---|---|---|---|
| `idle` | yes | 3–4 s | Standing, relaxed breathing; arms near the A-pose, not stiff. All standing NPCs and the player at rest. |
| `walk` | yes | 1.0–1.2 s (one stride, 2 steps) | Reference speed **1.4 m/s**. Pedestrians, staff routes, presence. |
| `run` | yes | 0.6–0.7 s | Reference speed **4.8 m/s**. The city player moves at 7 world units/s, which is 4.8 m/s at the 1.45 city scale. Blended with `walk` by speed. |
| `sit_idle` | yes | 4 s | Seated per §3.5; hands on the thighs |
| `sit_type` | yes | 2 s | Seated; forearms forward to the desk; small alternating finger and hand motion |
| `sit_talk` | yes | 4 s | Seated conversation gestures (interviewer, meetings) |
| `stand_talk` | yes | 4 s | Standing conversation and presenting gestures |
| `stand_type` | yes | 2 s | Standing at a kiosk or console (AI Center "core visitor") |

These map one-to-one to what the code asks for today:
- `pose`: `stand` or `sit`;
- `activity`: `idle`, `type` or `talk`;
- `motion` (walking).

### 6.3 Optional clips (future; the code does not request them)

These are not required for v1: `wave`, `sit_down`, `stand_up`, `turn_left_90`, `turn_right_90`, `idle_phone`, `carry_briefcase` (uses `propRight`).

### 6.4 Delivery

- All clips go in **one** file, `anim/humanoid-anim-v1.glb`: the armature plus a tiny placeholder mesh or none, and every clip as a separate Action. Name each Action exactly as above, and push it to the NLA or mark it Fake User so it exports.
- **Reduced motion** is handled by the app (the mixer freezes on the `idle` first frame). Make sure frame 0 of `idle` is a good neutral pose.

## 7. Faces (optional, future)

Facial expressions are **not used by the app today**: a face is 3–6 px tall in the city. If you add them for interiors or a future profile viewer:

- **Shape keys on `body_head` only.** Names are exact:
  - `exp_smile`
  - `exp_focused`
  - `exp_surprised`
  - `exp_concerned`
  - `viseme_aa`, `viseme_oh`, `viseme_ee`
  - `blink_L`, `blink_R`
- **Limit:** ≤ 12 shape keys. LOD1 and LOD2 carry none.
- Eyes may be rotated by the `leftEye` and `rightEye` bones instead of textures.

## 8. Budgets

### 8.1 Triangles (after triangulation; the whole character as assembled from its parts)

| LOD | Used for (proposed) | Total | Guideline split |
|---|---|---|---|
| LOD0 | Interior player; future close-ups | ≤ **20,000** | Body (visible parts) 7k · head 4k · hair 3k · outfit 4k · shoes 1k · accessories 1k |
| LOD1 | Interior staff; street player; presence near the player | ≤ **8,000** | About 40% of LOD0 everywhere |
| LOD2 | Street figures beyond the LOD1 distance | ≤ **2,500** | Fingers merged; simplified hair |
| Crowd | Instanced pedestrians and Games Zone visitors (phase 2) | ≤ **800** | One merged mesh per pose, one material |

Context:
- Today's procedural avatar has 5,900–8,500 triangles but costs 15–20 draw calls.
- Today's pedestrian has 492 triangles.
- At high quality an HQ shows 22 people: one LOD0 and 21 LOD1 at these budgets ≈ 188k triangles (today 130k), at a fraction of today's draw calls.

### 8.2 Materials and draw calls

| LOD | Max materials | Required material names |
|---|---|---|
| LOD0 | 5 | `M_Skin`, `M_Hair`, `M_Outfit_Tint`, `M_Outfit_Fixed`, `M_Eyes` (or eyes inside `M_Skin`) |
| LOD1 | 3 | `M_Skin`, `M_Hair`, `M_Outfit` |
| LOD2 | 2 | `M_Skin`, `M_Outfit` |
| Crowd | 1 | `M_Crowd` |

- Everything is glTF **metallic-roughness** (Principled BSDF): base colour, metallic, roughness, optional normal map, optional occlusion.
- **Not allowed:** transmission, clearcoat, sheen, emission (except tiny details), or alpha-blended materials.
- Hair and eyelashes are solid geometry, as in the reference art. If cards are unavoidable, use **Alpha Clip (MASK), cutoff 0.5**, never Blend.

### 8.3 Runtime colour tinting (keeps the existing `AvatarConfig` colours working)

- **`M_Skin`:** the base-colour texture is authored **near-white**: luminance 0.85–1.0, carrying only shading detail such as blush, lips and nail tint. The app multiplies it by the chosen skin tone (6 tones). Lips and brows may be slightly darker.
- **`M_Hair`:** near-white with strand shading. The app multiplies it by the hair colour (7 colours, including grey `#8c8c8c` for the silver executive look).
- **`M_Outfit_Tint`:** the garment pieces that take the outfit colour (jacket, cardigan, hoodie, scrub top), near-white. The app multiplies by the outfit colour (8 colours).
- **`M_Outfit_Fixed`:** everything that never recolours: shirt, trousers, buttons, shoes, lanyard, watch, tie and briefcase. Coloured as designed.

### 8.4 Textures

| Map | LOD0 | LOD1 / LOD2 | Colour space |
|---|---|---|---|
| Base colour (skin, body + head) | 1024² | shares the LOD0 texture | sRGB |
| Base colour (outfit atlas, all garments of one outfit preset) | 1024² | shared | sRGB |
| Base colour (hair) | 512² | shared | sRGB |
| Normal (optional) | 1024² (skin, outfit), 512² (hair) | none | Linear, OpenGL (+Y) convention |
| ORM packed: R occlusion, G roughness, B metallic (optional) | 512² | none | Linear |
| Crowd palette atlas | — | 256² (crowd) | sRGB |

Other texture rules:
- Power-of-two sizes only.
- No 4K textures.
- At most 24 texture images per complete LOD0 character.

### 8.5 File sizes (Meshopt-compressed geometry; KTX2 or WebP textures)

| File | Budget |
|---|---|
| `body/body-base-v1.glb` (all LODs, shape keys) | ≤ 600 KB |
| One hairstyle (all LODs) | ≤ 200 KB |
| One outfit preset (all garments and LODs, its atlas) | ≤ 500 KB |
| One accessory | ≤ 80 KB |
| `anim/humanoid-anim-v1.glb` (all required clips) | ≤ 600 KB |
| `crowd/crowd-v1.glb` | ≤ 300 KB |
| **First street visit, all character downloads together** | ≤ **2.5 MB** |

## 9. Modular parts

### 9.1 Slots

Each part file is a GLB containing:
- the **same armature** (identical names and rest pose);
- only the meshes of that part, skinned to it.

| Slot | Examples from the reference sheets | Hides body parts |
|---|---|---|
| `hair` | Neat Side-Part, Afro Puffs, Sleek Bob, Textured Fade, Low Bun, Silver Executive Cut, Long | — |
| `top` | Casual T-shirt, Button-down shirt | `body_torso`, `body_arms_upper` (and `body_arms_lower` for long sleeves) |
| `outerwear` | Tailored blazer, Executive suit jacket, Cardigan | Same as a long-sleeve top |
| `bottom` | Chinos, Tailored trousers, Pencil skirt | `body_legs_upper` (trousers also `body_legs_lower`) |
| `shoes` | Clean white sneakers, Leather loafers, Classic dress shoes, Low heels | `body_feet` |
| `neck` | Silk tie, Lanyard badge | — |
| `eyewear` | Eyeglasses | — |
| `wrist` | Smartwatch | — |
| `held` | Leather briefcase (on `propRight`) | — |

Rules for parts:
- Each part's meshes are named `<slot>_<id>_LOD0`, `_LOD1`, `_LOD2` (for example `outerwear_tailored_blazer_LOD1`).
- **Weight transfer:** copy weights from the body (Data Transfer, nearest face interpolated), then clean up. Every garment must deform cleanly in every required clip, `sit_*` included.
- **Layering order** (inner to outer): body, top, bottom, shoes, outerwear, neck, eyewear, wrist, held. An outerwear garment must fit over **every** top it can be combined with.
- **Skirts** follow the legs (no physics). Check `walk`, `run` and the `sit_*` clips for leg poke-through, and shorten or flare the hem if needed.

### 9.2 Outfit presets

**Combinations are presets, not free choices** (see §10). Each preset in the manifest lists one top, optional outerwear, one bottom and one pair of shoes. Tie and lanyard are optional.

## 10. Mapping to the existing appearance data (no backend change)

The saved avatar is still `AvatarConfig`: seven indices that the backend accepts from 0 to 63 with no extra fields. To avoid a contract change:

- **Existing indices keep their meaning.** New styles are **appended** to the lists.
- Separate top, bottom and shoe choices, expressions, and separately chosen watches or briefcases would need **new fields and backend approval**. Until then, they are bundled into **outfit presets** and accessories.

### 10.1 Proposed mapping (for owner approval)

| `AvatarConfig` field | Index → asset |
|---|---|
| `hair` 0 Short crop | Neat Side-Part |
| `hair` 1 Afro | Afro (rounded; the navy blazer sheet) |
| `hair` 2 Braids | **No reference: asset needed** (procedural fallback until then) |
| `hair` 3 Bun | Low Bun |
| `hair` 4 Long | Long straight (the emerald suit sheet) |
| `hair` 5 Buzz | Textured Fade |
| `hair` 6 Locs | **No reference: asset needed** |
| `hair` 7 Bald | No hair mesh |
| `hair` 8+ (appended) | Afro Puffs, Sleek Bob, Silver Executive Cut (a style; grey comes from `hairColor` 5) |
| `outfit` 0 Business suit | Executive suit preset: dress shirt, suit jacket (tinted), tailored trousers, dress shoes, tie |
| `outfit` 1 Smart casual | Burgundy blazer preset: T-shirt, tailored blazer (tinted), chinos, white sneakers |
| `outfit` 2 Hoodie | **No reference: asset needed** (hoodie, chinos, sneakers) |
| `outfit` 3 Creative jacket | Cardigan preset: T-shirt, cardigan (tinted), chinos, loafers |
| `outfit` 4 Scrubs | **No reference: asset needed** |
| `outfit` 5 Kaftan | **No reference: asset needed** |
| `outfit` 6+ (appended) | For example "Professional skirt suit": blouse, jacket, pencil skirt, low heels |
| `accessory` 0–4 | None · Eyeglasses · Headphones (**asset needed**) · Cap (**asset needed**) · Lanyard badge |
| `body` 0/1/2 | Shape keys `Body_Slim` / none / `Body_Broad` |
| `skin`, `hairColor`, `outfitColor` | Runtime tints (§8.3), using the palettes already in `domain/src/avatar.ts` |

The smartwatch and briefcase can only appear as part of an outfit preset, or on NPCs, until the backend adds a field.

**Locked, unlocked and promotion badges are not supported.** Every item is available to everyone; do not author lock variants.

## 11. Directory structure and naming

### 11.1 Source files (not shipped)

Recommendation: keep them outside the production bundle, either outside the repository or in `frontend/city/assets-src/characters/` if the owner wants them versioned. Git LFS is advisable for `.blend` files.

```
assets-src/characters/
  body/body-base.blend
  hair/<id>.blend
  outfits/<preset-id>.blend
  accessories/<id>.blend
  anim/humanoid-anim.blend
```

### 11.2 Runtime files (proposed)

Location: `frontend/city/public/characters/v1/`. Vite copies `public/` into `dist/`, and `prepare-city` copies it into the web app, so the files are served at `/city/characters/v1/…`.

```
characters/v1/
  manifest.json                  part list, slots, hides[], presets, LOD names, file sizes
  body/body-base-v1.glb
  hair/hair-side-part-v1.glb  hair-afro-v1.glb  hair-afro-puffs-v1.glb  hair-sleek-bob-v1.glb
       hair-textured-fade-v1.glb  hair-low-bun-v1.glb  hair-long-v1.glb  hair-silver-executive-v1.glb
  outfits/outfit-executive-suit-v1.glb  outfit-smart-blazer-v1.glb  outfit-cardigan-v1.glb  …
  accessories/acc-eyeglasses-v1.glb  acc-lanyard-v1.glb  acc-smartwatch-v1.glb  acc-briefcase-v1.glb
  anim/humanoid-anim-v1.glb
  crowd/crowd-v1.glb
  decoders/basis/…               self-hosted KTX2 transcoder (copied from three/examples/jsm/libs/basis)
```

Naming rules:
- **File names:** lowercase, hyphens, ending `-vN`.
- **Never overwrite a published version.** Publish `-v2` instead, so the files can be cached as immutable.
- **Object names inside files:** lowercase snake_case as defined above. Material names exactly as in §8.2. Clip names exactly as in §6.

## 12. Loading, caching and fallback (proposed runtime behaviour)

1. **Lazy.** Character files are requested only after the street's first complete frame. They never delay the city's first render or `SceneReady`.
2. **Fallback first.** The existing procedural avatar (or the instanced crowd figure) renders until the model is ready. It stays in these cases:
   - the files fail to load;
   - the feature flag is off;
   - the quality tier is configured to keep it.

   With no WebGL, the 2D directory is used as today.
3. **Decoders.**
   - Meshopt uses `three/examples/jsm/libs/meshopt_decoder.module.js`, which is bundled.
   - KTX2 uses `KTX2Loader` with the **self-hosted** Basis transcoder.
   - **Draco is not used.** If it is ever needed, its decoder must be self-hosted too: drei's default downloads it from Google's CDN, which is not acceptable.
4. **Cache.**
   - Each GLB is parsed once per session.
   - Characters are instanced with `SkeletonUtils.clone`, sharing geometry and textures.
   - Tinted materials are cached by colour key.
   - Everything is disposed when the city unmounts.
   - The web host should serve `/city/characters/*` with `Cache-Control: public, max-age=31536000, immutable`.
5. **Animation cost.**
   - One `AnimationMixer` per visible character; paused when off-screen or when the scene is hidden.
   - Updated every frame at LOD0, every second frame at LOD1, every fourth at LOD2.
6. **LOD selection** by on-screen height (proposed thresholds, to be tuned):
   - more than 90 px: LOD0;
   - 40–90 px: LOD1;
   - less than 40 px: LOD2.

   The city default zoom shows people at 35 px (LOD2/LOD1 boundary) and maximum zoom at 71 px (LOD1). Interiors show people at 120–130 px (LOD0 or LOD1 depending on the tier).
7. **Shadows.** Real-time shadows only for LOD0 and LOD1 on medium and high tiers. Blob shadows otherwise, as today.

## 13. Export settings (Blender glTF 2.0 exporter)

**Format and include:**
- Format: **glTF Binary (.glb)**.
- Include: Selected Objects (the armature and that part's meshes only); Custom Properties off; Cameras and Lights off.

**Transform:** +Y Up **on**.

**Data → Mesh:**
- Apply Modifiers **on** (but **not** the Armature modifier: keep skinning);
- UVs on, Normals on;
- Tangents **only** if a normal map is used;
- Vertex Colors off;
- Loose Edges and Loose Points off.

**Data → Material:** Export. Images: **WebP**, or "Keep original" if compressing to KTX2 later.

**Data → Shape Keys:** on only for the body and garments (`Body_Slim`, `Body_Broad`) and optional face keys; Shape Key Normals on.

**Data → Armature:**
- Use Rest Position;
- **Export Deformation Bones Only on**. The `prop*` sockets survive because they are marked Deform with zero weights (§5.1).

**Data → Skinning:** Include All Bone Influences **off**, so at most 4 per vertex.

**Data → Compression:** **off** in Blender. Compress afterwards with your glTF pipeline tool, for example `gltf-transform meshopt` for Meshopt and `gltf-transform etc1s/uastc` for KTX2. That tool belongs to the asset maker's workstation, not to the app's dependencies.

**Animation** (animation file only):
- Mode **Actions**;
- Always Sample Animations **on**;
- Sampling Rate 1 (30 fps scene);
- Optimize Animation Size on;
- Force keeping channels for bones **off**;
- No shape-key animation unless face clips are delivered.

**Part files** contain **no** animations.

## 14. Acceptance checklist for each delivered file

- [ ] Opens in the Khronos glTF Validator with **0 errors**. Warnings reviewed.
- [ ] Dimensions:
  - top of skull 1.80 ± 0.03 m;
  - soles at 0;
  - origin between the feet;
  - faces +Z in a glTF viewer. In the three.js editor, whose default camera looks from +Z, the **face** must be visible; seeing the back means the axes are wrong.
- [ ] The bone hierarchy and names match §5 exactly. Rest pose is the A-pose. ≤ 65 bones. ≤ 4 weights per vertex.
- [ ] Clip names and lengths match §6:
  - loops are seamless;
  - no root keys;
  - no forward drift;
  - left heel contact at 0% in `walk` and `run`.
- [ ] Triangle counts per LOD are within §8.1. Material count and names match §8.2. Textures are within §8.4. File size is within §8.5.
- [ ] Tint test: tintable base colours are near-white (luminance ≥ 0.85).
- [ ] Deformation test: every part combined with the body plays every required clip without visible poke-through (the sit clips especially).
- [ ] Silhouette within the §3.3 limits. Seat and typing contact match §3.5.
- [ ] Licence and provenance recorded for every source: AI tool terms, auto-rigger terms, animation source.

## 15. What this specification does not cover

These need separate decisions and are not implied by this document:
- wardrobe unlocks, rewards or promotion-gated items;
- new saved appearance fields;
- live multiplayer presence;
- lip-sync or voice;
- physics-driven cloth or hair;
- user-uploaded avatars.
