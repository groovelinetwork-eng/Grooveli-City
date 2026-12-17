# Grooveli City: 3D Character Asset Specification (v1.3)

Date: 2026-12-11 · Assignment G06.3A (revised) · Status: **specification for production; budgets provisionally accepted, subject to runtime performance verification** (§10). **v1.2 (2026-12-16):** the pilot file GRC-001 is integrated as the live player (assessment §17); its compliance with this specification is in §19. **v1.3 (2026-12-16, G06.3D):** the provenance record (§20), the NPC LOD2 workflow (§21), the second file GRC-002 evaluated (§22), and an automatic checker for delivered files (`city/scripts/check-character.mjs`). Everything else here is not implemented yet.

This is the contract between the people making characters in Blender (with AI-assisted modelling and auto-rigging tools) and the city app's planned character renderer. A file that follows it should load with no hand-fixing.

The measured facts behind each number are in [CHARACTER_ARCHITECTURE_ASSESSMENT.md](CHARACTER_ARCHITECTURE_ASSESSMENT.md). **MUST** marks a hard requirement: the importer will reject or mis-render files that break it. **SHOULD** marks a strong recommendation.

## Revision 1.1: owner decisions applied

| # | Decision | Where |
|---|---|---|
| 1 | **Two quality levels only.** LOD0 is removed. **LOD1** (≤ 8,000 triangles) is the player avatar everywhere. **LOD2** (≤ 2,500) is every NPC: pedestrians, simulated presence, receptionists, office staff, interviewers, AI Career Center staff and Games Zone visitors. | §1, §9.1 |
| 2 | All characters, NPCs included, follow the premium stylised direction of the six approved reference sheets. **NPCs never use block figures in normal operation.** | §2, §12 |
| 3 | Draw-call budgets count assembled skinned primitives, not materials | §9.2 |
| 4 | Identical canonical skeleton: hierarchy, bind matrices, joint orientations and rest transforms for every compatible part and the animation file. **Verified** with a comparison tool. | §5.3 |
| 5 | Fixed garment colours and runtime tinting work identically at LOD1 and LOD2 | §9.3 |
| 6 | Blender export settings **verified in Blender 5.3.1**: skinning, shape keys, sockets and clips | §13 |
| 7 | Crowds stay **instanced**, using a shared baked animation. No skeletal mixer per pedestrian. | §6.5 |
| 8 | **Short crop and Buzz stay distinct.** Neat Side-Part and Textured Fade are appended as new choices. | §11 |
| 9 | Games Zone visitors' visual upgrade approved. Game mechanics and the Games Arena are untouched. | §6.5, §12 |
| 10 | Procedural characters remain **only** as loading, error and compatibility fallbacks | §12 |
| 11 | Staged pilot: the burgundy blazer character in LOD1 + LOD2 with `idle` and `walk` first, then full architecture validation, then production acceptance | §14 |
| 12 | The pilot is tested without overwriting any saved appearance | §15 |

## Revision 1.2: GRC-001 pilot integration (G06.3C)

| # | Change | Where |
|---|---|---|
| 1 | The pilot file **GRC-001** (one skinned mesh, 7,991 triangles, clips `idle`, `start-walk`, `walking`, `stop-walking`) is the live player for guests. Its deviations from this specification are accepted **for the pilot only**. | §19 |
| 2 | **`run` requirements** made explicit, with the walk/run speed blend the runtime will use | §6.6 |
| 3 | Optional **start/stop transition clips** are supported; how the runtime enters them (phase matching) and why | §6.7 |
| 4 | **Foot contact:** soles must sit on the origin plane; the runtime also lifts the model if a cross-fade pushes a sole below ground, never lowers it | §6.7 |
| 5 | **Saved look wins:** while a model cannot show a saved `AvatarConfig`, players with a saved look keep the procedural avatar | §11.4 |
| 6 | `VITE_CHARACTER_MODELS` is now `off` or unset (on); the pilot is on by default under rule 5 | §15 |

## Revision 1.3: G06.3D preparation (no change to the live city)

| # | Change | Where |
|---|---|---|
| 1 | **Every delivered GLB has a provenance record** (`<asset>.provenance.json`) with a fixed set of required fields | §20 |
| 2 | **Automatic check:** `node scripts/check-character.mjs <file> --role player\|npc` (in `frontend/city`) runs the measurable rules of this specification and fails on hard errors | §16 |
| 3 | **NPC LOD2 workflow**: steps, with the ones verified in Blender 5.3.1 on GRC-002 | §21 |
| 4 | **Tint masks for AI-generated textures must be authored, not colour-keyed** (measured), and pass a round-trip test | §9.3 |
| 5 | **Verified export facts:** the scene must be 30 fps before import (24 fps resamples clips); Blender's Meshopt export works; its KTX2 option did not produce KTX2 | §13 |
| 6 | One-shot transition clips: a small final weight shift is allowed; root motion is not | §6.7 |
| 7 | GRC-002 (emerald suit, Meshy image-to-3D) evaluated: not compliant as delivered; recommended as NPC and modular reference | §22 |

## 1. Summary card

| Topic | Rule |
|---|---|
| Visual direction | One style for everyone: the six approved reference sheets (§2) |
| Units | 1 Blender unit = 1 metre; Unit Scale 1.0; real human size |
| Up / forward | Blender: Z up, the character **faces −Y**. After export to glTF: Y up, faces **+Z**. |
| Origin | (0,0,0) on the ground, centred between the feet; soles at Z = 0 |
| Height | 1.80 m to the top of the skull (hair excluded), ±0.03 m |
| Rest pose | A-pose: upper arms 40° (±5°) below horizontal |
| Skeleton | One master rig (§5): exact names, ≤ 65 bones, ≤ 4 weights per vertex, identical bind data in every file |
| Quality levels | **LOD1 ≤ 8,000 triangles** (the player) · **LOD2 ≤ 2,500** (every NPC). Every part ships both. |
| Materials | Four roles shared by both levels: `M_Skin`, `M_Hair`, `M_Outfit_Tint`, `M_Outfit_Fixed`, plus `M_Accessory` |
| Draw calls | Assembled character: ≤ 8 primitives as delivered; ≤ 5 after runtime merge. Crowds: ≤ 4 instanced draws per archetype. |
| Animation | 8 required in-place clips, 30 fps, exact names and frame counts (§6) |
| Textures | Shared by LOD1 and LOD2: skin 1024², outfit atlas 1024², hair 512², accessories 256². KTX2 for production. |
| Files | `.glb`, Meshopt-compressed, versioned names (`-v1`); sizes in §9.5 |

## 2. Visual direction (applies to every character)

- Every character, the player and every NPC, follows the six owner-approved sheets: the burgundy blazer, emerald suit and navy blazer turnarounds, the six-character line-up, the modular wardrobe sheet and the hairstyle/expression sheet. That means:
  - stylised adult proportions about 5.8 heads tall;
  - soft, clean "premium toy" forms;
  - solid sculpted hair;
  - tailored clothing with clear colour blocking;
  - matte fabric materials.
- **LOD2 is a reduction of the same design, not a different style.** It keeps:
  - the silhouette;
  - the hair shape;
  - the garment layering (for example a shirt visible under a blazer);
  - the colour blocking of LOD1.

  Detail lost at LOD2 is limited to small features such as buttons, pocket flaps, finger separation and fine hair strands.
- **Acceptance:** LOD1 and LOD2 are shown side by side at the in-game sizes (35 px and 71 px tall on the street, about 125 px in interiors) and must read as the same person (§16).
- Labels on the AI-generated sheets that are garbled ("BUINGI…AZER PROF.", "Proc…skirt") are not item names. Use the names in §11.

## 3. Units, axes and scene setup

1. **Scene Properties → Units:** Metric, Unit Scale **1.0**. Scene frame rate **30 fps**.
2. Model at **real scale**. The city multiplies by 1.45 at runtime; interiors use 1.0. Do not pre-scale.
3. **Orientation:** face, toes and chest point toward **−Y**. Numpad 1 (Front view) shows the face.
4. **Apply all transforms** (Ctrl+A → All Transforms) on the armature and every mesh: location 0, rotation 0, scale 1.
5. Export with **+Y Up**. Blender (x, y, z) becomes glTF (x, z, −y), so the character faces **+Z** in three.js. That is the forward axis every controller in the city uses.
6. Meshes are parented to the armature object and deformed by an **Armature modifier**, not parented to a bone.

## 4. Origin, ground, size and fit

### 4.1 Landmarks

Origin and ground as in §1. Heeled shoes keep the sole tip and heel at Z = 0 and may raise the heel of the foot by at most 0.04 m, with no skeleton change.

Landmarks (regular body, Blender Z, ±0.02 m):

| Landmark | Z | X | Notes |
|---|---|---|---|
| Top of skull | 1.80 | 0 | Hair excluded; hair may add up to 0.12 m |
| Eye line | 1.66 | ±0.050 | |
| Chin | 1.49 | 0 | Head about 0.31 m |
| `neck` joint | 1.50 | 0 | |
| `leftUpperArm` / `rightUpperArm` | 1.42 | ±0.20 | |
| `hips` | 0.92 | 0 | |
| `leftUpperLeg` / `rightUpperLeg` | 0.88 | ±0.095 | Same as today's hip pivots |
| `leftLowerLeg` (knee) | 0.48 | ±0.095 | |
| `leftFoot` (ankle) | 0.08 | ±0.095 | |

### 4.2 Silhouette limits

| Measurement | Limit |
|---|---|
| Width at the elbows, arms hanging (regular) | ≤ 0.56 m (interior collision radius 0.28 m) |
| Chest depth including outerwear | ≤ 0.34 m |
| Big hair | ≤ 0.46 m wide |

### 4.3 Body types (`AvatarConfig.body` 0/1/2)

- Shape keys `Body_Slim` and `Body_Broad`, on the body **and every garment**, at both LODs. They change girth only (about × 0.88 and × 1.15); they must not move joints.
- If a tool cannot make them, leave them out. The runtime then scales the spine bones sideways instead, which is coarser.

### 4.4 Height variety

Every character uses the **same skeleton** (§5.3). Height and proportion differences, such as the senior characters on the line-up sheet, are made:
- in the **mesh** (within the landmark tolerances above); and
- optionally by a **uniform runtime scale of 0.96–1.04** (proposed). Uniform scale keeps clips and ground contact correct.

### 4.5 Seated and typing fit

- Seat top is 0.48 m; desk top is 0.75 m.
- In `sit_*` clips, with the origin on the floor:
  - the buttocks rest at Z = 0.48;
  - the pelvis stays **directly above the origin**. The app already places a seated character 0.10 m behind the chair centre, so add no offset;
  - thighs point forward (−Y) and are roughly horizontal, with the feet flat.
- In `*_type` clips, the hands rest at Z ≈ 0.76–0.78, about 0.30–0.35 m in front of the chest.

## 5. Skeleton

### 5.1 Rules

- **One armature named `Armature`**, with the bone names in §5.2.
- Names are case-sensitive and must not contain `:`, `.`, `/` or spaces; three.js strips those and clip binding breaks.
- Rename tool output before export: Mixamo `mixamorig:*`, Character Creator/AccuRIG `CC_Base_*`, Rigify `DEF-*`.
- **Rest pose = bind pose = the A-pose.** Bone roll: Blender default (local Y along the bone), and **identical in every file** (§5.3).
- **Weights:** at most **4 influences** per vertex, normalised to 1.0. No vertex weighted to `root`.
- **Helper bones** (IK, twist, cloth): mark **Deform off**. The exporter then drops them (verified, §13).
- **Prop sockets** `propRight` and `propLeft` (children of the hands, at the palm centre): mark **Deform on with no vertex weights**. The exporter then keeps them (verified, §13).
- **Limit:** ≤ 65 exported bones.

### 5.2 Bone list

| Bone | Parent | Mixamo source | Required |
|---|---|---|---|
| `root` | — (at the origin) | (add manually) | **Yes** |
| `hips` | `root` | `mixamorig:Hips` | Yes |
| `spine` → `chest` → `upperChest` | `hips` (chain) | `Spine` → `Spine1` → `Spine2` | Yes |
| `neck` → `head` | `upperChest` | `Neck` → `Head` | Yes |
| `leftShoulder` / `rightShoulder` | `upperChest` | `LeftShoulder` / `RightShoulder` | Yes |
| `leftUpperArm` → `leftLowerArm` → `leftHand` (and right) | shoulder | `LeftArm` → `LeftForeArm` → `LeftHand` | Yes |
| `leftUpperLeg` → `leftLowerLeg` → `leftFoot` → `leftToes` (and right) | `hips` | `LeftUpLeg` → `LeftLeg` → `LeftFoot` → `LeftToeBase` | Yes |
| `left{Thumb,Index,Middle,Ring,Little}{Proximal,Intermediate,Distal}` (and right) | hand / previous finger bone | `LeftHandThumb1–3`, `Index1–3`, `Middle1–3`, `Ring1–3`, `Pinky1–3` | **Present in the skeleton** (needed by the typing and holding clips). LOD2 meshes may weight fingers to the hand. |
| `jaw`, `leftEye`, `rightEye` | `head` | — | Optional (§8) |
| `propLeft`, `propRight` | hands | — | Optional sockets |

### 5.3 Skeleton identity: one master rig, identical in every file

Every body, hair, garment, accessory and crowd file, **and** the animation file, MUST contain an armature that is **identical** to the master rig in all of the following:

1. **Hierarchy:** the same bones with the same parents. The order in the file does not matter; the runtime binds by name.
2. **Rest transforms:** each joint node's translation, rotation and scale in the exported glTF.
3. **Joint orientations:** bone roll and head/tail directions.
4. **Inverse bind matrices:** one per joint in the glTF `skin`.

Tolerance for items 2 and 4: **≤ 1 × 10⁻⁴** on every component.

How to guarantee it:
- **The master rig is one file:** `assets-src/characters/rig/grooveli-humanoid-rig-v1.blend`. If an auto-rigger produced the body rig, its armature becomes the master once renamed to §5.2. After that it is never re-rigged.
- **Every part is bound to an appended copy of the master armature**, by weight transfer from the body (Data Transfer). **Never auto-rig a garment, hair or accessory on its own:** that creates a different skeleton.
- **Do not enter Edit Mode on the armature in a part file.** Any change to the master rig means a new rig version (`-v2`) and re-exporting every part and the animation file.
- Armature object transform is identity. Export with **Use Rest Position Armature** on (§13).

**Verification (tested):** `tools/blender-check/compare-rig.mjs` in `frontend/e2e/visual/out/g063a-characters/` compares any GLB with the body reference file. In the Blender 5.3.1 test:
- two parts exported from the same rig were **identical** (difference 0);
- a part whose shoulder rest pose had been moved by 3 cm was **rejected** (difference 0.11).

Running it on every delivered file is part of acceptance (§16).

## 6. Animation

### 6.1 Rules

- **In-place only; no root motion.** The game owns movement.
  - `root` has **no keys**.
  - `hips` may bob and sway (±0.03 m) with no net horizontal drift (< 0.01 m per loop).
- **30 fps**, **quaternion rotation tracks only**, except `hips` (rotation and translation). No scale keys.
- **Exact loop lengths** (below), so clips can be baked for crowds and blended in phase:
  - the last key equals the first pose;
  - clip duration = frames ÷ 30.
- **Foot timing:** in `walk` and `run`, the left heel contacts the ground at frame 0, the right heel at 50%.
- Runtime playback rate = speed ÷ reference speed.
- `idle` frame 0 is the neutral pose; it is used when reduced motion freezes animation.

### 6.2 Required clips (names exact)

| Clip | Frames | Reference / use |
|---|---|---|
| `idle` | 96 (3.2 s) | Standing at rest: player, standing NPCs, standing crowd |
| `walk` | 32 (1.07 s) | Reference speed **1.4 m/s**: pedestrians, staff routes, presence |
| `run` | 20 (0.67 s) | Reference speed **4.8 m/s**: the city player (7 world units/s at the 1.45 city scale). Blended with `walk`. |
| `sit_idle` | 120 (4.0 s) | Seated (§4.5): waiting candidates, meetings, Games Zone table visitors |
| `sit_type` | 60 (2.0 s) | Seated typing: reception, desks, AI Center |
| `sit_talk` | 120 (4.0 s) | Seated conversation: interviewer, meetings |
| `stand_talk` | 120 (4.0 s) | Standing conversation and presenting |
| `stand_type` | 60 (2.0 s) | Standing at a console (AI Center "core visitor") |

These map to what the code requests today: `pose` (`stand`/`sit`), `activity` (`idle`/`type`/`talk`) and walking `motion`.

Optional, future: `wave`, `sit_down`, `stand_up`, `turn_left_90`, `turn_right_90`, `carry_briefcase`.

### 6.3 Delivery

- One file, `anim/humanoid-anim-v1.glb`: the master armature and every clip as a separate Action named exactly as above (Fake User on).
- It contains **no** meshes except an optional tiny placeholder.

### 6.4 Who animates how (runtime, proposed)

| Characters | Technique | Limit |
|---|---|---|
| Player (LOD1) | One `SkinnedMesh` + one `AnimationMixer`, every frame | 1 |
| Named NPCs (LOD2): interior staff, simulated presence | Individual `SkinnedMesh` + mixer, updated every second frame, paused off-screen. They may switch to §6.5 if measurements favour it. | ≤ 32 mixers per scene (today at most 21 staff, or 8 presence) |
| Ambient crowds (LOD2): street pedestrians, Games Zone visitors | **Instanced, shared baked animation (§6.5). No mixer per person.** | Up to 170 + 33 |

### 6.5 Crowd animation (investigation for the pilot's stage 2; not implemented)

**The constraint:** crowds stay instanced. The investigation must not create a skeletal mixer per pedestrian.

| Option | How | Memory | Verdict |
|---|---|---|---|
| **A. Baked skeleton animation texture, instanced GPU skinning** | At load time, sample every crowd clip of the shared skeleton at 30 fps into one float texture of bone matrices. Each instance carries attributes for clip, time offset and speed. A vertex-shader patch on `MeshStandardMaterial` (`onBeforeCompile`, no new dependency) skins each vertex from the texture. | ~65 bones × 4 texels × ~600 frames ≈ 2.5 MB (RGBA32F); **one texture for every archetype**, because all share the skeleton | **Recommended:** variety does not multiply memory |
| B. Vertex animation texture (VAT) per archetype | Bake vertex positions per frame per archetype mesh | Vertices × frames per archetype (~1,500 × 600 × 8 B ≈ 7 MB each) | Fallback if A fails; memory grows with variety |
| C. Pose flipbook | Swap a few pre-posed static meshes | Small | Compatibility fallback only (visibly choppy) |

Supporting techniques:
- **Archetypes:** the crowd uses a small set of pre-assembled LOD2 characters (body + outfit preset + hair). Each is merged per material at load. Variety comes from per-instance tints (§9.3), time offsets and the optional height scale.
- **Per-frame culling without extra draw calls:** each frame, test instances against the camera on the CPU (≤ 203 sphere tests), pack the visible ones to the front of the instance buffers and set `count`. Today's crowd meshes draw every instance, on-screen or not.
- **Seated crowd (Games Zone):** the same instanced meshes with the `sit_idle` (or `stand_talk`) clip. Only the visuals change; table positions, game stations and Games Arena behaviour are untouched.

Requirements this places on assets (already covered above):
- every crowd part on the master skeleton;
- exact clip frame counts;
- LOD2 ≤ 2,500 triangles. Crowd archetypes SHOULD aim for 1,800–2,200, because they are multiplied by up to 203.

### 6.6 Run clip and walk/run blending (required for the city player)

**Why:** the street player moves at 7 world units/s, which is **4.83 m/s** at model scale (person scale 1.45). A walk loop (GRC-001: 1.371 m/s) must play at ×3.5 to keep the feet planted, which looks hurried. Interiors move at 2.8 m/s.

**Asset requirements (`run`):**
- Same skeleton as the character it animates: identical bone names, hierarchy and rest pose (for GRC-001: its 33 joints, `Hips` … `RightHandIndex4`). Delivered either as an extra Action in the character's GLB or in the shared animation file (§6.3).
- **In place:** no root motion; `Hips` horizontal drift < 0.01 m per loop (vertical bob allowed). For Mixamo, tick **In Place**.
- A seamless loop of one full stride (two steps), 30 fps, last key = first pose. 20 frames (0.67 s) recommended; another whole length is fine if stated.
- **Reference speed about 4.8 m/s** at real scale (the frontend measures it from the planted foot on delivery). A run between 4 and 5.5 m/s is acceptable; a sprint is not.
- Record the frames where each foot contacts the ground (left at frame 0 preferred, §6.1).
- Exported with the §13 settings (Actions mode, Force Keeping Channels **off**, no scale keys).
- Provenance and licence recorded (for example the Mixamo terms) before it ships. **The frontend does not download or buy animation assets without owner approval.**

**Runtime blend (frontend, proposed):**
- Weight `w = clamp((v − v_walk) / (v_run − v_walk), 0, 1)` from the measured speed `v`.
- `walk` and `run` share a normalised phase; the phase advances at the rate that matches the blended stride, so the planted foot keeps pace.
- Street: about pure `run` at ×1; interiors (2.8 m/s): about 40 % `run`, a natural jog.
- Start and stop transitions enter the blend with phase matching (§6.7).
- Without a `run` clip the runtime keeps the walk-only behaviour. **No synthetic or time-stretched "run" is substituted.**

**Production workflow (`run`; each source needs owner approval first):**
1. Choose the source: an animation library (record its terms: Meshy "Service Assets" are licensed only as part of the output, §20), Mixamo (record its terms), or hand-keyed.
2. Apply it to the **character's own armature** in its Blender file. Do not re-rig.
3. Scene at 30 fps (§13). Trim one stride, make the last key equal the first, and remove root motion.
4. Name the Action `run` and re-export every clip with the character's existing export settings.
5. Check: `node scripts/check-character.mjs <file>`. `run-speed` (4–5.5 m/s, measured from the planted ankle), `in-place:run` and `loop:run` must pass.
6. Owner review in the preview page, then a separately approved frontend blend.

### 6.7 Start/stop transition clips and foot contact (as implemented for GRC-001)

- Optional transition clips (GRC-001: `start-walk`, `stop-walking`) must also be **in place**. The game starts and stops the body at once, so the runtime:
  - enters the start clip after its weight-shift lead-in and plays it at the speed that matches the distance actually moved;
  - enters the stop clip late (only the settling steps), at the time whose foot positions best match the pose on screen;
  - enters the walk loop at the matching stride (phase matching on the ankles and toe bases relative to the hips).
- Cross-fades cover a fixed span of clip time (0.18 s ÷ playback rate), at most two clips at once; the outgoing pose is held when the body has stopped.
- "In place" for a one-shot clip means no root motion. A small weight shift between the first and last frame is allowed: the checker warns above 0.01 m and fails above 0.25 m. GRC-001's `stop-walking` ends 0.061 m forward (warn); GRC-002's `stopwalk` travels 1.685 m (fail).
- **Soles MUST sit on the origin plane** in the rest pose and on contact frames (§4.1). The runtime additionally samples the underside of the shoes each frame and lifts the model only by the amount a sole is below ground (it never lowers it). This is a safety net for blends, not a substitute for correct soles.

## 7. Mesh rules

1. Triangles or quads (the exporter triangulates). No n-gons with holes, zero-area faces or loose geometry. Outward normals; custom split normals applied.
2. **One UV map** named `UVMap`. LOD1 and LOD2 of a part **use the same texture atlas** (§9.3), so LOD2's UVs map into the same image.
3. **Body split** for modular hiding. Separate objects named exactly:
   - `body_head`
   - `body_torso`
   - `body_arms_upper`, `body_arms_lower`
   - `body_hands`
   - `body_legs_upper`, `body_legs_lower`
   - `body_feet`

   Each exists at both levels (`body_head_LOD1`, `body_head_LOD2`, and so on).
4. **One mesh object per part per LOD,** using at most two material slots for garments (`M_Outfit_Tint`, `M_Outfit_Fixed`) and one for hair, skin or accessory. Join same-material pieces (Ctrl+J). Each material slot becomes one glTF primitive, which is one draw call (§9.2).
5. **Apply all non-armature modifiers (Mirror, Subdivision, Solidify and similar) before creating shape keys.** Shape keys on a mesh with remaining non-armature modifiers are lost or block export (verified, §13). The only modifier left at export is the **Armature** modifier.
6. Garment offset from the skin: 3–6 mm. No poke-through in any required clip.

## 8. Faces (optional, future)

- The app does not use facial expressions today.
- If added, they go on `body_head_LOD1` only (the player) as shape keys, at most 12, named exactly:
  - `exp_smile`, `exp_focused`, `exp_surprised`, `exp_concerned`
  - `viseme_aa`, `viseme_oh`, `viseme_ee`
  - `blink_L`, `blink_R`
- LOD2 carries none.

## 9. Budgets (provisionally accepted; verified in the pilot, §10)

### 9.1 Triangles (after triangulation; the assembled character)

| Level | Used for | Max | Guideline split |
|---|---|---|---|
| **LOD1** | The player avatar in every city and interior scene | **8,000** | Visible body 2,800 · head 1,600 · hair 1,200 · outfit 1,800 · shoes 300 · accessory 300 |
| **LOD2** | Every NPC, crowds included | **2,500** | Visible body 900 · head 500 · hair 400 · outfit 550 · shoes 100 · accessory 50 |

Every part delivers **both** levels, because the player may wear any item.

### 9.2 Draw calls (assembled, skinned, modular)

**How draws are counted.** One draw call per **primitive** (a mesh × one material slot) in the main pass. Each shadow pass adds one more per primitive that casts shadows, when the quality tier enables shadows. Materials do not equal draws: two modular parts using equal-looking materials are still two primitives unless the runtime merges them. Runtime merging is possible **only** because every part shares identical skeleton data (§5.3).

**Primitives per assembled character as delivered** (no merging):

| Component | Primitives |
|---|---|
| Visible body pieces | ≤ 4 (typically head + hands; a skirt adds lower legs; short sleeves add lower arms) |
| Hair | 1 (0 for bald) |
| Outfit preset | ≤ 2 (tint, fixed) |
| Accessory | ≤ 1 |
| **Total** | **≤ 8** |

**After runtime merge** (visible body pieces merged into one `M_Skin` primitive; garments of one preset already share its atlas): **≤ 5**: skin, hair, outfit tint, outfit fixed, accessory.

| Budget (main pass) | Pilot stage 1 | Production |
|---|---|---|
| Player (LOD1) | ≤ 8 | **≤ 5** |
| Each named NPC (LOD2) | ≤ 8 | **≤ 5** (typically 4) |
| Crowd: per archetype, all instances together | — | **≤ 4** instanced draws (skin, hair, tint, fixed; archetypes carry no separate accessory primitive) |
| Crowd: all pedestrians and Games Zone visitors together | — | **≤ 32** (≤ 8 archetypes) + 1 instanced blob-shadow draw |
| Shadow passes | +1 per shadow-casting primitive | Player and named NPCs: medium and high tiers. Crowds: **high tier only** (blob shadows otherwise). |

**Frame-level character targets** (main pass, measured the same way as the baseline):

| Scene (high tier) | Baseline today | Target |
|---|---|---|
| Street | 72 draws | ≤ 80 (player 5 + visible presence ≤ 8 × 5 + crowd ≤ 33) |
| HQ | 338 | ≤ 110 (5 + 21 × 5) |
| AI Center | 229 | ≤ 75 (5 + 13 × 5) |
| Apartment | 19 | ≤ 5 |

### 9.3 Materials, fixed colours and runtime tinting (identical at LOD1 and LOD2)

| Role | Texture | Material colour at runtime | Individual characters | Instanced crowd |
|---|---|---|---|---|
| `M_Skin` | Skin atlas, **near-white** (luminance 0.85–1.0) with shading, lips and brows | Skin tone (6 tones) | `material.color` | `instanceColor` |
| `M_Hair` | Hair texture, near-white with strand shading | Hair colour (7, including grey) | `material.color` | `instanceColor` |
| `M_Outfit_Tint` | The outfit preset atlas: the tintable regions (blazer, jacket, cardigan, hoodie, scrub top) are **near-white** in the atlas | Outfit colour (8) | `material.color` | `instanceColor` |
| `M_Outfit_Fixed` | **The same atlas image**: fixed regions (shirt, trousers, skirt, shoes, buttons, tie, lanyard, watch) painted in their **final colours** | White (no tint) | `material.color` = white | **No** `instanceColor` |
| `M_Accessory` | Accessory atlas (256²), final colours | White | White | (not used by crowd archetypes) |

How this keeps fixed colours at both levels while tinting the rest:
- **LOD1 and LOD2 of a part use the same two material slots and the same atlas image.** The tint/fixed split is decided per face, in both meshes, in the same places. A white shirt under a burgundy blazer is a fixed face at LOD1 and at LOD2.
- LOD2 may drop small fixed details (buttons, pocket flaps) but must not move a region between tint and fixed.
- One atlas image serves both outfit materials, so tinting costs no extra texture.
- Everything is glTF metallic-roughness.
- **Not allowed:** transmission, clearcoat, sheen, alpha blending. Hair is solid geometry; cards, if unavoidable, use Alpha Clip 0.5.

Palette note: the existing outfit colours are navy, teal, violet, amber, rose `#be123c`, slate, green and white. **There is no burgundy.** The pilot shows the burgundy blazer with rose (index 4). An exact burgundy needs a new appended colour index (frontend list change; the backend accepts indices up to 63). That is an owner decision (§11). **Emerald** (GRC-002's suit, about `#125a3e`) is not in the palette either; the nearest is green `#15803d`, visibly lighter.

**AI-generated textures (measured on GRC-002, G06.3D).** Tools such as Meshy bake one texture with painted shading on fragmented UV islands. They provide no role materials and no near-white tint regions. Rules:
- **Tint regions MUST be authored**: an ID mask (skin, hair, tintable garment) plus near-white "neutralised" regions that keep the shading as luminance detail. Make them in Blender from vertex groups or bones combined with colour, then hand-correct them.
- **Colour-keyed masks are not accepted.** Clustering GRC-002's texels by colour put **39 % of the cream heels into the skin cluster**, so a skin-tone change would have recoloured the shoes.
- Very dark baked regions (GRC-002's hair: brightest channel 60/255) cannot be neutralised from the bake; repaint them.
- **Round-trip acceptance:**
  - tinting each region back to its original median colour reproduces the original within **ΔE2000 ≤ 3** (median);
  - every palette entry is reviewed at 71 px and 125 px.

  A field that fails keeps the procedural fallback for that saved look (§11.4).

### 9.4 Textures (shared by both levels)

| Map | Size | Colour space |
|---|---|---|
| Skin atlas (body + head) | 1024² | sRGB |
| Outfit preset atlas (all garments of a preset; tint + fixed) | 1024² | sRGB |
| Hair | 512² | sRGB |
| Accessory atlas | 256² | sRGB |
| Normal map (optional; skin, outfit) | ≤ 512² | Linear, OpenGL +Y |
| ORM: R occlusion, G roughness, B metal (optional) | ≤ 512² | Linear |

- **Production textures are KTX2:** ETC1S for colour and ORM, UASTC for normal maps. A 1024² KTX2 texture uses about 0.7 MB of GPU memory with mips, against about 5.3 MB for WebP/PNG once decoded.
- WebP is accepted for pilot stage 1 only.
- **GPU texture memory budget** for all characters in one scene: ≤ 48 MB (KTX2).

### 9.5 File sizes (Meshopt geometry, KTX2 textures; both levels in each file)

| File | Budget |
|---|---|
| `body/body-base-v1.glb` (LOD1 + LOD2, shape keys) | ≤ 450 KB |
| One hairstyle | ≤ 150 KB |
| One outfit preset (all garments, its atlas) | ≤ 350 KB |
| One accessory | ≤ 60 KB |
| `anim/humanoid-anim-v1.glb` (8 clips) | ≤ 600 KB |
| **First street visit, all character downloads together** | ≤ **3.0 MB**: the player's parts and the first crowd archetypes. Further variety loads lazily. |

## 10. Runtime performance verification (gate for the provisional budgets)

**Reference setup:**
- the current measurement machine: Intel UHD Graphics 620, Chromium, 1600×900;
- **plus at least one mid-range phone**. Physical-device results must be stated as such.

**Step 0 (pilot start):** extend the existing probe (`tools/characters.mjs`) to record, for the street, HQ, AI Center and apartment at the low, medium and high tiers:
- **frame-time median and 95th percentile** over 10 s;
- GPU time where `EXT_disjoint_timer_query_webgl2` is available;
- draw calls (main pass, plus an estimate of the shadow pass);
- triangles.

Today's baseline does **not** yet include frame times; this step adds them before any character change.

**Acceptance** (each scene and tier, against that baseline):

| Measure | Limit |
|---|---|
| Frame-time median | ≤ +10% |
| Frame-time p95 | ≤ +15% |
| Character draw calls | Within §9.2 |
| Visible character triangles | ≤ 150k (low) · ≤ 300k (medium) · ≤ 500k (high) |
| City first render and `SceneReady` | Not delayed (models load after the first frame) |
| Character downloads | Within §9.5 |

**If a tier fails:** first reduce archetype triangles toward 1,800 and cull more precisely. **Then** the owner may lower that tier's pedestrian count (today 45 / 110 / 170). **Never** revert NPCs to block figures.

**Expected:** pedestrians go from 492 to ≤ 2,500 triangles each, so crowd triangles are the main risk, while draw calls fall sharply indoors. Estimate for the street at high quality with culling: about 70 visible pedestrians + 33 Games Zone visitors ≈ 260k crowd triangles. To be measured.

## 11. Appearance mapping (no backend change)

The saved avatar stays `AvatarConfig`: seven indices; the backend accepts each from 0 to 63 and rejects extra fields.
- **Existing indices keep their meaning; new choices are appended.**
- Separate top, bottom and shoe choices, expressions, or a separately chosen watch or briefcase would need new fields and backend approval. Until then they live inside outfit presets.
- **Locked, unlocked and promotion items are not supported**, and no lock variants are authored.

### 11.1 Hair (`hair`)

| Index | Existing name | Asset (premium style) |
|---|---|---|
| 0 | Short crop | **Short crop**: short, even length all round, no parting. Kept distinct; **asset needed**. |
| 1 | Afro | Rounded afro (navy blazer sheet) |
| 2 | Braids | **Asset needed** (no reference) |
| 3 | Bun | Bun: high at the back of the head, as today. **Asset needed**; the reference "Low Bun" is appended separately (below). |
| 4 | Long | Long straight (emerald suit sheet) |
| 5 | Buzz | **Buzz**: very short, close to the scalp. Kept distinct; **asset needed**. |
| 6 | Locs | **Asset needed** (no reference) |
| 7 | Bald | No hair mesh |
| 8 (appended) | Neat Side-Part | Burgundy blazer sheet and hairstyle sheet |
| 9 (appended) | Textured Fade | Hairstyle sheet |
| 10–13 (appended, proposed) | Afro Puffs · Sleek Bob · Low Bun · Silver Executive Cut | Hairstyle sheet. "Silver Executive Cut" is a style; its grey comes from `hairColor` 5. |

### 11.2 Outfit (`outfit`)

| Index | Existing name | Preset |
|---|---|---|
| 0 | Business suit | Dress shirt, suit jacket (tint), tailored trousers, dress shoes, tie |
| 1 | Smart casual | **Burgundy blazer preset:** white T-shirt, tailored blazer (tint), charcoal trousers, white sneakers |
| 2 | Hoodie | **Asset needed** |
| 3 | Creative jacket | Cardigan (tint), navy top, olive trousers, loafers |
| 4 | Scrubs | **Asset needed** |
| 5 | Kaftan | **Asset needed** |
| 6+ (appended, proposed) | | Professional skirt suit: blouse, jacket (tint), pencil skirt, low heels. Pantsuit (emerald sheet): blouse, jacket (tint), trousers, heels. |

### 11.3 Other fields

| Field | Mapping |
|---|---|
| `accessory` | 0 None · 1 Eyeglasses · 2 Headphones (**asset needed**) · 3 Cap (**asset needed**) · 4 Lanyard badge |
| `body` 0/1/2 | `Body_Slim` / none / `Body_Broad` |
| `skin`, `hairColor`, `outfitColor` | Runtime tints from the existing palettes |

- A burgundy outfit colour would be a new appended index (§9.3), as an owner decision.
- Until a mapped asset exists for an index, that index renders with the **procedural fallback** (§12). That is a compatibility fallback, recorded per index in the manifest.

### 11.4 Saved look wins (rule while models cannot show saved appearance)

A model is used for a player only when it can show that player's saved appearance. Today GRC-001 is a single fixed look (skin ≈ tone 0, hair colour ≈ 1, a short side-part, the smart-casual blazer in burgundy, which is not in the palette), so:
- a **saved** appearance (signed-in session, the web app's saved look, an `?avatar=` link) keeps the procedural avatar that shows it;
- **guests** and players whose sign-in could not be established see GRC-001;
- while sign-in is still resolving, the procedural default is shown.

Nothing is written or migrated. As tint masks (§9.3) and modular parts arrive, the set of saved looks a model can show grows and this rule admits them field by field. Path and investigation: assessment §17.4–17.5.

## 12. Loading, caching and fallback (proposed runtime behaviour)

1. **Normal operation means:**
   - WebGL 2 with float textures and the character files loaded;
   - the player as LOD1;
   - every NPC as LOD2 in the premium style, crowds included, **at every quality tier**.

   Tiers change counts, shadows and update rates, never the style.
2. **Procedural characters are fallbacks only.** The current `Avatar` and instanced box figures render:
   - while files load (after the first frame; the city's first render and `SceneReady` are never delayed);
   - when a file fails to load or decode;
   - where the device lacks a required feature (for example no float-texture support for the crowd technique);
   - for an appearance index that has no asset yet.

   With no WebGL at all, the 2D directory is used as today.
3. **Decoders.** Meshopt comes from `three/examples/jsm/libs/meshopt_decoder.module.js`. KTX2 uses `KTX2Loader` with a **self-hosted** Basis transcoder. **No Draco.** Drei's default Draco loader fetches from Google's CDN and must not be used.
4. **Caching.**
   - Each GLB is parsed once per session.
   - Individual characters use `SkeletonUtils.clone`, sharing geometry and textures.
   - Tinted materials are cached by colour.
   - Crowd archetypes are merged once.
   - Everything is disposed when the city unmounts.
   - The web host should serve `/city/characters/*` as `public, max-age=31536000, immutable` (names are versioned).
5. **Cost controls without changing quality level:**
   - mixers paused off-screen and while the street is hidden;
   - named NPCs updated every second frame;
   - crowds culled and compacted per frame (§6.5);
   - shadows per §9.2;
   - reduced motion freezes on `idle` frame 0.

## 13. Blender export settings (verified)

**Verified on 2026-12-11 in Blender 5.3.1** (build 2026-12-08) with a headless test rig. The rig had:
- canonical bone names;
- a Deform-off helper bone and a weightless `propRight` socket;
- `Body_Slim`/`Body_Broad` shape keys on two meshes, one of which also had a Subdivision modifier;
- `idle` and `walk` actions.

Scripts and outputs: `frontend/e2e/visual/out/g063a-characters/tools/blender-check/` (`export_test.py`, `inspect-glb.mjs`, `compare-rig.mjs`, `results.txt`, the exported GLBs).

| Setting (UI name / Python identifier) | Value | Blender 5.3 default | Why / verified result |
|---|---|---|---|
| Format / `export_format` | glTF Binary `GLB` | — | |
| Include → Selected Objects / `use_selection` | **on** (select the armature **and** the part's meshes) | off | Without the armature selected, no skin is written |
| Transform → +Y Up / `export_yup` | on | on | Character faces +Z |
| Mesh → Apply Modifiers / `export_apply` | **off** | off | **Verified:** with it on, a mesh that also had a Subdivision modifier **lost its shape keys** (0 targets); with it off, all shape keys were kept. Apply other modifiers manually before making shape keys (§7.5). |
| Mesh → UVs / Normals | on / on | on / on | |
| Mesh → Tangents / `export_tangents` | on **only** with a normal map | off | |
| Mesh → Use Vertex Color / `export_vertex_color` | **None** | Material | Avoids exporting stray colour attributes |
| Material → Materials / Images | Export / WebP (pilot) or Automatic, with KTX2 conversion afterwards | Export / Automatic | |
| Shape Keys / `export_morph` | on | on | **Verified:** `Body_Slim` and `Body_Broad` exported with their names (`extras.targetNames`) |
| Shape Key Normals / `export_morph_normal` | on | on | |
| Shape Key Tangents / `export_morph_tangent` | off (on only with normal maps) | off | |
| Shape Key Animations / `export_morph_animation` | off (on only for future face clips) | on | |
| Armature → Use Rest Position Armature / `export_rest_position_armature` | on | on | **Verified:** bind matrices taken from the rest pose; identical across part files |
| Armature → Export Deformation Bones Only / `export_def_bones` | **on** | off | **Verified:** the Deform-off `ikHelper` was dropped; the weightless Deform-on `propRight` socket and `root` were kept (18 joints, against 19 with the option off) |
| Armature → Add Leaf Bones / `export_leaf_bone` | off | off | |
| Armature → Flatten Bone Hierarchy / Remove Armature Object | off / off | off / off | Keeps the canonical hierarchy |
| Skinning / `export_skins` | on | on | **Verified:** `JOINTS_0`, `WEIGHTS_0` and inverse bind matrices present on every skinned mesh |
| Bone Influences / `export_influence_nb` | 4 | 4 | |
| Include All Bone Influences / `export_all_influences` | off | off | Caps at 4 |
| Compression → Draco / `export_draco_mesh_compression_enable` | off | off | Compress with Meshopt afterwards (asset maker's tool, for example `gltf-transform meshopt`; not an app dependency) |

**Animation file only** (part files: Animations **off**):

| Setting | Value | Default | Verified / why |
|---|---|---|---|
| Animations / `export_animations` | on | on | |
| Animation Mode / `export_animation_mode` | **Actions** | Actions | **Verified:** each Action exported as a clip with its exact name (`idle`, `walk`) |
| Always Sample Animations / `export_force_sampling` | on | on | |
| Sampling Rate / `export_frame_step` | 1 (scene at 30 fps) | 1 | |
| Optimize Animation Size | on | on | |
| Force Keeping Channels for Bones / `export_optimize_animation_keep_anim_armature` | **off** | **on** | **Verified:** with it off, only the animated channels were exported (`idle`: 1 rotation track; `walk`: hips translation + 2 rotations). No scale tracks. |
| Reset Pose Bones Between Actions | on | on | |

**Verified on 2026-12-16 (G06.3D, Blender 5.3.1, a scratch copy of GRC-002):**

| Setting or step | Result |
|---|---|
| **Scene → Format → Frame Rate = 30 fps, set before importing or retargeting** | With Blender's default 24 fps, a re-export resampled every clip (`walking` 1.300 → 1.292 s) and opened a **3.3 cm loop seam**. At 30 fps the durations and the seam (0) were preserved. |
| Compression → **Meshopt** / `export_meshopt_compression_enable` = on | Writes `EXT_meshopt_compression`. It decoded correctly with three.js's `meshopt_decoder.module.js` and in the checker. 6.5 MB → 1.6 MB together with 1024² textures. No separate tool is needed for geometry compression. |
| `export_use_ktx_compression` = on | **Did not produce KTX2** (output byte-identical to off). Encode KTX2 with a separate tool until this is understood; the tool choice is open (no app dependency). |
| Weight Paint → Limit Total (4) + Normalize All, before export | Without it, 80 vertices of a decimated mesh had more than 4 influences and the exporter **silently** kept the top 4 |
| Renaming tool-prefixed bones (`mixamorig:Hips` → `Hips`) in Blender | Vertex groups and every Action follow the rename; the clips still play correctly after export |

## 14. Staged pilot and acceptance

### Stage 1: pilot character (first)

**Deliverables** (burgundy blazer, from the turnaround sheet):
- master rig (§5.3);
- `body-base` LOD1 + LOD2 with `Body_Slim`/`Body_Broad`;
- hair **Neat Side-Part** (new index 8) LOD1 + LOD2;
- outfit preset **Smart casual / burgundy blazer** LOD1 + LOD2: white T-shirt (fixed), blazer (tint), charcoal trousers (fixed), white sneakers (fixed);
- `anim/humanoid-anim-v1.glb` with **`idle` and `walk`** only.

**Accepted when:**
- every file passes the §16 checklist (with WebP textures allowed);
- LOD1 ≤ 8,000 and LOD2 ≤ 2,500 assembled triangles, and ≤ 8 primitives each;
- the rig comparison is identical for every file;
- the tint test passes: changing `outfitColor` recolours only the blazer, at both levels;
- `idle` and `walk` loop seamlessly with no drift; the left heel contacts at frame 0;
- an owner visual review against the sheet at the in-game sizes (35 px, 71 px, about 125 px), LOD1 beside LOD2;
- pilot measurements recorded against the §10 baseline. Informational at this stage.

### Stage 2: architecture validation (before production acceptance)

**Deliverables:**
- all **8 required clips**;
- at least **two** hairstyles, including the distinct Short crop or Buzz;
- at least **two** outfit presets, one with a skirt (validates `hides` and leg poke-through in `sit_*`);
- one accessory (eyeglasses);
- the slim and broad body keys exercised;
- crowd archetypes for the §6.5 prototype.

**Accepted when:**
- every combination deforms cleanly in all 8 clips;
- runtime merge reaches ≤ 5 primitives per character;
- the crowd prototype (option A) runs 170 pedestrians + 33 Games Zone visitors at the high tier within §10, with no per-pedestrian mixers;
- staff and presence use LOD2;
- the fallback behaviour of §12 is demonstrated (loading, error, missing index, missing device feature).

### Stage 3: production acceptance

- Every appearance index that ships has assets at both levels, or a recorded fallback.
- §10 passes for every scene and tier on the reference machine and a phone.
- KTX2 textures; file sizes within §9.5.
- Licences and provenance recorded.
- Owner sign-off.

Each stage needs its own brief and owner approval; implementation starts only then.

## 15. Testing the pilot without overwriting saved appearance

1. **Frontend flag.** `VITE_CHARACTER_MODELS=off` renders every player exactly as before (procedural). Unset (the default since the owner's G06.3C approval), the pilot model is used under the *saved look wins* rule (§11.4), so a saved avatar still renders exactly as before.
2. **Read-only.** The pilot never writes appearance:
   - no requests to `PATCH`/`PUT` profile or employee endpoints;
   - no writes to the city bridge storage key or any avatar `localStorage` key.

   Automated tests assert that **no write requests** are sent, as the G06.2 landing tests do.
3. **Pilot appearance is separate from saved appearance.** Index 8 (Neat Side-Part) is not yet in the domain lists, so the frontend schema would reject it. The pilot therefore renders from a **pilot preset** (a fixture naming the parts directly), not from a saved `AvatarConfig`. Nothing new can be saved by accident.
4. **Where it runs:**
   - mock mode with synthetic personas and deterministic fixtures;
   - API-mode browser tests with `GET /city/me` mocked in the browser (`page.route`), so no real accounts, no hosted backend and no email.
5. **Existing users.** When the flag is `on` in a later stage, saved indices map **read-only** to assets (§11). Unmapped indices use the procedural fallback. Saved data is never migrated or rewritten by the frontend.
6. **Appending the new choices** (hair 8+, outfit 6+, any burgundy colour) to the domain lists is a separate, approved frontend change, made once the assets exist. Old indices keep their meaning, so existing saved configurations stay valid.

## 16. Acceptance checklist for every delivered file

- [ ] Khronos glTF Validator: **0 errors**; warnings reviewed.
- [ ] Dimensions:
  - skull top 1.80 ± 0.03 m;
  - soles at 0;
  - origin between the feet;
  - in the three.js editor (camera on +Z) the **face** is visible.
- [ ] `compare-rig.mjs` against the body reference: **identical (≤ 1e-4)**; bone names per §5.2; ≤ 65 joints; ≤ 4 weights per vertex.
- [ ] Both LODs present (`…_LOD1`, `…_LOD2`); triangles within §9.1; primitives within §9.2; material names per §9.3; LOD1 and LOD2 share the atlas and the same tint/fixed regions.
- [ ] Tint test: tintable regions near-white (luminance ≥ 0.85); fixed regions in final colours.
- [ ] Shape keys `Body_Slim`/`Body_Broad` present on the body and garments (both LODs) and not moving joints.
- [ ] Animation file:
  - clip names and frame counts per §6.2;
  - no `root` keys, no forward drift;
  - rotation tracks only (plus hips translation);
  - left heel contact at frame 0.
- [ ] Deformation: no poke-through in any delivered clip, the `sit_*` clips especially.
- [ ] Side-by-side LOD1/LOD2 visual review at the in-game sizes (§2).
- [ ] File size within §9.5. Licence and provenance recorded: AI tool, auto-rigger, animation source.
- [ ] **Automatic check passes:** `node scripts/check-character.mjs <file> --role player|npc` (run in `frontend/city`) reports **no FAIL**. Every WARN is reviewed and either fixed or accepted in writing. It checks:
  - triangles, primitives, texture size and format, Draco;
  - joints and bone names, weights;
  - grounding, height and facing;
  - clip set, 30 fps frame counts, in-place drift, loop seams, walk/run reference speed and scale tracks;
  - the provenance record.

  It does **not** check rig identity (use `compare-rig.mjs`), deformation, poke-through or appearance.
- [ ] **Provenance record** `<asset>.provenance.json` beside the file, complete per §20, with the sha256 of this exact file.

## 17. Directory structure and naming

```
assets-src/characters/            (source; outside the production bundle; Git LFS advisable)
  rig/grooveli-humanoid-rig-v1.blend      the master rig (§5.3)
  body/  hair/  outfits/  accessories/  anim/

frontend/city/public/characters/v1/       (proposed runtime location → served at /city/characters/v1/)
  manifest.json                           parts, slots, hides[], presets, archetypes, per-index fallbacks
  body/body-base-v1.glb
  hair/hair-short-crop-v1.glb  hair-buzz-v1.glb  hair-side-part-v1.glb  hair-textured-fade-v1.glb  …
  outfits/outfit-smart-blazer-v1.glb  outfit-executive-suit-v1.glb  …
  accessories/acc-eyeglasses-v1.glb  acc-lanyard-v1.glb  …
  anim/humanoid-anim-v1.glb
  decoders/basis/…                        self-hosted KTX2 transcoder
```

Naming rules:
- **File names:** lowercase, hyphens, `-vN`; never overwrite a published version.
- **Objects:** `<slot>_<id>_LOD1` / `_LOD2`.
- **Materials:** per §9.3.
- **Clips:** per §6.2.

## 18. Not covered

These need separate decisions:
- wardrobe unlocks, rewards or promotion-gated items;
- new saved appearance fields;
- live multiplayer presence;
- lip-sync or voice;
- cloth or hair physics;
- user-uploaded avatars;
- any change to game mechanics or the Games Arena.

## 19. GRC-001 pilot file: compliance with this specification

GRC-001 (`frontend/city/assets/GRC-001.glb`, fourth export, 3,112,988 bytes) was produced before the modular pipeline. It is accepted **as the pilot player only**; production characters follow the rules above.

| Rule | Spec | GRC-001 | Status |
|---|---|---|---|
| Triangles (player, LOD1) | ≤ 8,000 | 7,991 | Pass |
| Primitives | ≤ 8 delivered | 1 | Pass |
| Textures | ≤ 1024², KTX2 for production | 3 × 1024² PNG | Size pass; KTX2 pending |
| Compression | Meshopt | none | Pending |
| Materials | role materials with tint regions (§9.3) | 1 baked material, no tint masks | **Gap**: cannot show saved appearance (§11.4) |
| LOD2 | every part ships both levels | none | **Gap** (NPCs) |
| Facing / units | +Z, 1 unit = 1 m | +Z, real scale | Pass |
| Height | 1.80 m skull ±0.03 | about 1.84 m skull, 1.87 m with hair | Just outside; acceptable for the pilot |
| Soles on the origin | Z = 0 | 1.6 cm below | Corrected at runtime (+0.016 m) |
| Skeleton names | canonical rig (§5.2) | Mixamo-style plain names, 33 joints, no root | Pilot only; not the master rig |
| Clips | `idle`, `walk`, `run`, … (§6.2) | `idle`, `start-walk`, `walking`, `stop-walking`; no `run` | Mapped by name in `grc001.ts`; `run` missing (§6.6) |
| In place | no root motion | yes (hips sway ≤ 0.06 m, no drift) | Pass |
| Loops | last key = first | `idle` and `walking` seamless | Pass |
| Channels | no scale keys | scale keys present (≈ 1) | Minor |
| File hygiene | one scene | 10 scenes, 9 empty | Minor; delete in Blender |
| Transition clips | in place (§6.7) | `start-walk` ends 0.034 m and `stop-walking` 0.061 m forward | Allowed weight shift (checker: warn) |
| Provenance / licence | recorded (§20) | record started: `city/assets/GRC-001.provenance.json` (tool from the owner's brief); plan, input, rig, clip sources and licence basis unknown | **Open** |
| Automatic check (§16) | no FAIL | **1 FAIL** (soles −0.016 m, corrected at runtime) · 12 WARN (no Meshopt/KTX2/role materials, 10 scenes, scale tracks, transition weight shifts, rest pose not grounded, provenance incomplete) | Accepted for the pilot only |

## 20. Provenance and licence record (required for every delivered file)

Every GLB ships with `<asset>.provenance.json` beside it (for example `city/assets/GRC-002.provenance.json`). It is a record of evidence, **not a licence grant**: unknown values stay `null` and are listed under `open`; nothing is guessed. The checker (§16) fails a file with no record, warns while required fields are `null`, and fails a record whose `sha256` does not match the file.

| Field | Content | Required |
|---|---|---|
| `asset`, `sha256`, `bytes` | The exact file described | Yes |
| `use` | Where it is used (pilot, evaluation, live) | Yes |
| `model.tool`, `model.toolEvidence` | Generation tool, and how that is known (file metadata, owner statement) | `tool` |
| `model.method` | text-to-3D, image-to-3D, hand-modelled… | Yes |
| `model.generatedOn` | Date, with evidence | Yes |
| `model.accountPlan` | The tool account plan on that date. **For Meshy this decides the licence basis** (below). | Yes |
| `model.input.description`, `.source`, `.rights` | The prompt or input image, who made it, and the right to use it as input | `source`, `rights` |
| `rig.tool`, `rig.evidence` | Auto-rigger or hand rig | `tool` |
| `animations[]` | Per clip: `clip`, `source`, `licence`, `modifications` (trimmed, made in place, retimed…) | `source` for every clip |
| `export.tool`, `.exportedOn`, `.sourceFile`, `.settings` | Exporter version (from `asset.generator`), the `.blend` file, settings used | `tool` |
| `history[]` | Every re-export and what changed | — |
| `licence.basis`, `.commercialUse`, `.attribution`, `.restrictions`, `.evidence` | Which terms apply, what they allow, the credit required, and where that is documented | Yes |
| `licence.termsReviewed[]` | Terms read, with URL, "last updated" date, date read and a short factual summary; `whichApplies` stays `null` until the owner confirms | — |
| `recordedBy` | Who filled the record, and when | Yes |
| `open[]` | What is still missing | — |

**Terms read on 2026-12-16** (evidence only; the owner confirms which applies):
- **Meshy Terms of Use, last updated 4 December 2026** (<https://www.meshy.ai/terms-of-use>):
  - **§3.2:** free-plan output is licensed under **CC BY 4.0 with credit to Meshy**; paid-plan customers **own** their output, to the extent the law allows.
  - **§2.3 and §3.1:** animations, rigs and precomputed textures ("Service Assets") are licensed **only as part of the output**.
  - **§2.4:** do not remove AI identifiers.
  - **§7.2:** the output may not be protectable and is not guaranteed unique.
- **Mixamo (Adobe): not verified.** The FAQ page could not be read from the development environment.

Consequences for the pipeline:
- **keep each original export unmodified** in `assets-src/` (renaming meshes and bones could count as altering identifiers);
- if any asset is CC BY, **plan an attribution** in the product (a frontend task needing an owner decision).

## 21. NPC LOD2 production workflow

The requirements are §2, §5, §6.2–6.5, §9 and §12, unchanged. NPCs are the **premium LOD2 design, never cheaper-looking crowd figures**: ≤ 2,500 assembled triangles (crowd archetypes 1,800–2,200), textures shared with LOD1, the master skeleton, and in-place clips at 30 fps.

| # | Step | Output | Gate | Verified on GRC-002 (G06.3D)? |
|---|---|---|---|---|
| 1 | Brief and approval: role, look, source tool and plan, input image rights | Started provenance record (§20) | Owner approval | Process |
| 2 | Generate (AI tool) or model. **Keep the original export unmodified** in `assets-src/characters/source/` | Original GLB or FBX | Record `model.*` | — |
| 3 | Blender: Units 1.0, **30 fps set before importing** (§3, §13) | Working `.blend` | — | **Yes**: 24 fps caused a 3.3 cm loop seam |
| 4 | Rig: bind to the **master rig** (§5.3), renaming tool prefixes (`mixamorig:*`). Never auto-rig parts separately. | Skinned mesh on the master armature | `compare-rig.mjs` identical (≤ 1e-4) | Rename **yes**; master rig not yet chosen |
| 5 | Reduce: Decimate (Collapse, triangulate), placed **before** the Armature modifier, to ≤ 2,500 (archetypes 1,800–2,200). Retopology plus a texture bake for featured NPCs. | LOD2 mesh | Visual review at 35, 71 and about 125 px next to LOD1 | **Yes**: 57,660 → 2,400 and 2,200; the same character at every in-game size; the face slightly softer at 125 px |
| 6 | Weights: Limit Total 4, Normalize All | — | Checker `weights`, no exporter warning | **Yes** (80 vertices needed it) |
| 7 | Materials: role materials or an authored ID mask plus neutralised regions (§9.3); atlases 1024² or smaller | Textures | Round-trip ΔE test; tint review | 1024² scaling **yes**; masks not made |
| 8 | Animations: every clip the role needs (§6.2), in place, on the master rig, exact names and frame counts | Actions | Checker `in-place:*`, `loop:*`, `clip-fps:*` | GRC-002 `startwalk`/`stopwalk` **fail** (root motion) |
| 9 | Export: §13 settings, **Meshopt on**; KTX2 with a separate encoder | `…-v1.glb` | Checker `compression`, `texture-format` | Meshopt **yes** (6.5 → 1.6 MB with 1024² textures); KTX2 **not verified** |
| 10 | Validate: `node scripts/check-character.mjs <file> --role npc` with no FAIL; `compare-rig.mjs`; the §16 checklist | Check output kept with the record | Owner sign-off | Checker **implemented** |
| 11 | Integrate (separate approval): manifest entry, LOD2 mount, mixers every second frame for named NPCs, the baked crowd texture for pedestrians and Games Zone visitors (§6.5) | — | §10 performance gate | **Not started** (no NPC replacement in G06.3D) |

**Role coverage today.** Of the 34 HQ and AI Center staff, **24 sit** (`sit_type` or `sit_talk`), **5 stand talking or typing** (`stand_talk`, `stand_type`) and **5 stand idle or walk a route** (`idle`, `walk`). Only those 5, plus presence and pedestrians, can be served by a file with only `idle` and `walk`.

## 22. GRC-002 evaluation file: compliance with this specification

GRC-002 (`frontend/city/assets/GRC-002.glb`, 6,532,524 bytes; Meshy image-to-3D, 2026-12-16; the emerald suit design) is **for evaluation only** and is not used by the city. The full evaluation is in `CHARACTER_CUSTOMISATION_AND_ASSET_PREPARATION_REPORT.md` §3.

| Rule | Spec | GRC-002 | Status |
|---|---|---|---|
| Triangles | LOD1 ≤ 8,000 / LOD2 ≤ 2,500 | 57,660 | **Fail**; a reduction to 2,200–2,400 was verified feasible (§21) |
| Primitives / materials | ≤ 8 / role materials | 1 / 1 baked, double-sided | Pass / **gap** (no tinting) |
| Textures | ≤ 1024², KTX2 | 3 × 2048² (JPEG + 2 PNG), about 64 MB of GPU memory uncompressed | **Fail** |
| Skeleton | canonical names, master rig | 41 joints `mixamorig:*` (GRC-001's 33 plus 8 thumb joints); 0 of 33 rest transforms identical to GRC-001 | **Fail**; retarget or refit needed |
| Proportions | landmarks ±0.02 m (§4.1) | hip joints 1.127 m (spec 0.88), knees 0.620 m (0.48), neck 1.514 m (1.50) | **Outside**: legs about 25 cm long |
| Height / ground / facing | 1.80 skull + ≤ 0.12 hair / 0 / +Z | 1.860 m with hair, in heels / −0.003 m / +Z | Pass |
| Heels (§4.1) | heel lift ≤ 0.04 m, soles at 0 | soles at 0 in `idle` | Pass (lift not measured separately) |
| Clips | §6.2 names, in place, 30 fps | `idle` 172 frames, `walking` 39 frames (1.493 m/s), both in place; `startwalk` and `stopwalk` with **1.43 m and 1.69 m root motion**; scale tracks | **Fail** (start and stop) |
| Provenance | §20 | record started: tool, method and date known; plan, input rights, rig and clip sources, licence unknown | **Open** |
| Checker | no FAIL | 5 FAIL (triangles, textures, bone names, two root-motion clips) | Not compliant as delivered |
