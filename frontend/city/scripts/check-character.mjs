// G06.3D: read-only check of a character GLB against docs/CHARACTER_ASSET_SPECIFICATION.md.
// Writes nothing. Uses only `three` (already a dependency) for the maths and the Meshopt decoder.
//
// Usage: node scripts/check-character.mjs <file.glb> [--role player|npc] [--json]
//   --role player  LOD1 budget (≤ 8,000 triangles), the default
//   --role npc     LOD2 budget (≤ 2,500 triangles)
// The provenance record is read from <file>.provenance.json beside the GLB (specification §20).
// Exit code: 1 if any check fails, otherwise 0.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Matrix4, Quaternion, Vector3 } from 'three';

/** Limits from the specification (section numbers in the messages). */
export const SPEC = {
  triangles: { player: 8000, npc: 2500 },
  crowdTriangles: [1800, 2200],
  maxPrimitives: 8,
  maxTexture: 1024,
  maxJoints: 65,
  soleTolerance: 0.01,
  heightWithHair: [1.77, 1.95],
  inPlaceDrift: 0.01,
  rootMotion: 0.05,
  transitionRootMotion: 0.25,
  loopSeam: 0.005,
  fps: 30,
  runSpeed: [4, 5.5],
};
/** §6.2 clip names. */
export const SPEC_CLIPS = ['idle', 'walk', 'run', 'sit_idle', 'sit_type', 'sit_talk', 'stand_talk', 'stand_type'];
const WALK = ['walk', 'walking'];
const LOOPS = ['idle', 'walk', 'walking', 'run'];
/** Provenance fields that must not be null or empty (§20). */
export const PROVENANCE_REQUIRED = [
  'model.tool',
  'model.method',
  'model.generatedOn',
  'model.accountPlan',
  'model.input.source',
  'model.input.rights',
  'rig.tool',
  'export.tool',
  'licence.basis',
  'licence.commercialUse',
  'licence.attribution',
  'licence.evidence',
  'recordedBy',
];

const NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/** Bone key without tool prefixes (`mixamorig:`, `CC_Base_`, `DEF-`), lower case. */
export const boneKey = (name) => String(name ?? '').replace(/^.*:/, '').replace(/^(CC_Base_|DEF-)/, '').toLowerCase();
const ALIASES = {
  hips: ['hips'],
  leftFoot: ['leftfoot'],
  rightFoot: ['rightfoot'],
  leftToes: ['lefttoebase', 'lefttoes'],
  rightToes: ['righttoebase', 'righttoes'],
};

function parseGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  let json = null;
  let bin = null;
  for (let o = 12; o < bytes.byteLength; ) {
    const len = dv.getUint32(o, true);
    const type = dv.getUint32(o + 4, true);
    const body = bytes.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === 0x004e4942) bin = body;
    o += 8 + len;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin: bin ?? new Uint8Array() };
}

function imageSize(d, mime) {
  const be32 = (o) => ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
  const le32 = (o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
  if (mime === 'image/png') return [be32(16), be32(20)];
  if (mime === 'image/ktx2') return [le32(20), le32(24)];
  if (mime === 'image/jpeg') {
    for (let o = 2; o + 9 < d.length; ) {
      const marker = d[o + 1];
      const len = (d[o + 2] << 8) | d[o + 3];
      if (marker >= 0xc0 && marker <= 0xc3) return [(d[o + 7] << 8) | d[o + 8], (d[o + 5] << 8) | d[o + 6]];
      o += 2 + len;
    }
  }
  if (mime === 'image/webp') {
    const fourcc = String.fromCharCode(d[12], d[13], d[14], d[15]);
    if (fourcc === 'VP8 ') return [((d[26] | (d[27] << 8)) & 0x3fff), ((d[28] | (d[29] << 8)) & 0x3fff)];
    if (fourcc === 'VP8L') {
      const b = le32(21);
      return [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1];
    }
    if (fourcc === 'VP8X') return [1 + (d[24] | (d[25] << 8) | (d[26] << 16)), 1 + (d[27] | (d[28] << 8) | (d[29] << 16))];
  }
  return [0, 0];
}

async function createReader({ json, bin }) {
  const views = new Map();
  let decoder = null;
  async function view(i) {
    if (views.has(i)) return views.get(i);
    const bv = json.bufferViews[i];
    const mo = bv.extensions?.EXT_meshopt_compression;
    let out;
    if (mo) {
      if (!decoder) {
        decoder = (await import('three/examples/jsm/libs/meshopt_decoder.module.js')).MeshoptDecoder;
        await decoder.ready;
      }
      out = new Uint8Array(mo.count * mo.byteStride);
      decoder.decodeGltfBuffer(out, mo.count, mo.byteStride, bin.subarray(mo.byteOffset ?? 0, (mo.byteOffset ?? 0) + mo.byteLength), mo.mode, mo.filter ?? 'NONE');
    } else out = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    views.set(i, out);
    return out;
  }
  async function accessor(i) {
    const a = json.accessors[i];
    const n = NUM[a.type];
    const size = SIZE[a.componentType];
    const out = new Float64Array(a.count * n);
    if (a.bufferView === undefined) return { data: out, n, count: a.count };
    const v = await view(a.bufferView);
    const dv = new DataView(v.buffer, v.byteOffset, v.byteLength);
    const stride = json.bufferViews[a.bufferView].byteStride ?? size * n;
    const base = a.byteOffset ?? 0;
    const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType];
    for (let k = 0; k < a.count; k++)
      for (let c = 0; c < n; c++) {
        const p = base + k * stride + c * size;
        let x;
        switch (a.componentType) {
          case 5126: x = dv.getFloat32(p, true); break;
          case 5125: x = dv.getUint32(p, true); break;
          case 5123: x = dv.getUint16(p, true); break;
          case 5122: x = dv.getInt16(p, true); break;
          case 5121: x = dv.getUint8(p); break;
          default: x = dv.getInt8(p);
        }
        out[k * n + c] = a.normalized ? Math.max(x / max, -1) : x;
      }
    return { data: out, n, count: a.count };
  }
  async function imageBytes(img) {
    return img.bufferView === undefined ? null : view(img.bufferView);
  }
  return { accessor, imageBytes };
}

/** Node world matrices for a pose (per-node TRS overrides). */
function worlds(json, parent, trs) {
  const w = new Array(json.nodes.length);
  const local = (i) => (json.nodes[i].matrix && !trs[i].animated ? new Matrix4().fromArray(json.nodes[i].matrix) : new Matrix4().compose(trs[i].t, trs[i].r, trs[i].s));
  const get = (i) => w[i] ?? (w[i] = parent[i] < 0 ? local(i) : get(parent[i]).clone().multiply(local(i)));
  json.nodes.forEach((_, i) => get(i));
  return w;
}

/**
 * Check one character GLB. Pure apart from the optional provenance object passed in.
 * @param {Uint8Array} bytes
 * @param {{ role?: 'player' | 'npc', name?: string, provenance?: unknown }} [options]
 */
export async function checkCharacter(bytes, { role = 'player', name = 'asset.glb', provenance } = {}) {
  const checks = [];
  const add = (id, status, message) => checks.push({ id, status, message });
  const { json, bin } = parseGlb(bytes);
  const read = await createReader({ json, bin });
  const nodes = json.nodes ?? [];
  const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));
  const metrics = { file: name, bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), role };

  // File structure
  const required = json.extensionsRequired ?? [];
  if (required.includes('KHR_draco_mesh_compression')) add('compression', 'fail', 'Draco is not allowed (§12.3); use Meshopt.');
  else if (required.includes('EXT_meshopt_compression')) add('compression', 'pass', 'Meshopt geometry (§9.5).');
  else add('compression', 'warn', 'No Meshopt compression (required for production, §9.5).');
  const usedScenes = (json.scenes ?? []).filter((s) => (s.nodes ?? []).length > 0).length;
  metrics.scenes = json.scenes?.length ?? 0;
  if (metrics.scenes !== 1) add('scenes', 'warn', `${metrics.scenes} scenes, ${usedScenes} with content; export one scene.`);

  // Geometry
  let triangles = 0;
  let primitives = 0;
  const strayMeshes = [];
  for (const [ni, n] of nodes.entries()) {
    if (n.mesh === undefined) continue;
    const mesh = json.meshes[n.mesh];
    for (const p of mesh.primitives) {
      const count = p.indices !== undefined ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count;
      if ((p.mode ?? 4) === 4) triangles += count / 3;
      primitives++;
      if (p.attributes.JOINTS_1 !== undefined) add('influences', 'fail', `${mesh.name ?? ni}: more than 4 joint influences per vertex (§5.1).`);
    }
    if (n.skin === undefined) strayMeshes.push(n.name ?? mesh.name ?? `node ${ni}`);
  }
  metrics.triangles = triangles;
  metrics.primitives = primitives;
  const budget = SPEC.triangles[role];
  add('triangles', triangles <= budget ? 'pass' : 'fail', `${triangles.toLocaleString('en-GB')} triangles; ${role === 'npc' ? 'LOD2' : 'LOD1'} limit ${budget.toLocaleString('en-GB')} (§9.1).`);
  if (role === 'npc' && triangles <= budget && triangles > SPEC.crowdTriangles[1]) add('crowd-triangles', 'info', `Crowd archetypes should aim for ${SPEC.crowdTriangles.join('–')} triangles (§6.5).`);
  add('primitives', primitives <= SPEC.maxPrimitives ? 'pass' : 'fail', `${primitives} primitive(s); limit ${SPEC.maxPrimitives} as delivered (§9.2).`);
  if (strayMeshes.length) add('stray-meshes', 'warn', `Unskinned meshes (do not animate): ${strayMeshes.join(', ')}.`);

  // Materials and textures
  const materials = json.materials ?? [];
  metrics.materials = materials.map((m) => m.name ?? '');
  const textures = [];
  for (const img of json.images ?? []) {
    const d = await read.imageBytes(img);
    const [w, h] = d ? imageSize(d, img.mimeType) : [0, 0];
    textures.push({ name: img.name ?? '', mime: img.mimeType ?? (img.uri ? 'external' : '?'), width: w, height: h, bytes: d?.byteLength ?? 0 });
  }
  metrics.textures = textures;
  const largest = Math.max(0, ...textures.map((t) => Math.max(t.width, t.height)));
  if (textures.length) add('texture-size', largest <= SPEC.maxTexture ? 'pass' : 'fail', `Largest texture ${largest}²; limit ${SPEC.maxTexture}² (§9.4).`);
  const notKtx = textures.filter((t) => t.mime !== 'image/ktx2').length;
  if (notKtx) add('texture-format', 'warn', `${notKtx} texture(s) not KTX2 (required for production, §9.4).`);
  // Uncompressed RGBA8 with mipmaps; KTX2 is far smaller on the GPU.
  metrics.gpuTextureMB = +(textures.reduce((s, t) => s + (t.mime === 'image/ktx2' ? 0 : t.width * t.height * 4 * 4 / 3), 0) / 1048576).toFixed(1);
  const roleNames = ['M_Skin', 'M_Hair', 'M_Outfit_Tint', 'M_Outfit_Fixed', 'M_Accessory'];
  if (!materials.some((m) => roleNames.includes(m.name))) add('material-roles', 'warn', 'No role materials (M_Skin, M_Hair, M_Outfit_Tint, …): appearance cannot be tinted (§9.3).');

  // Skeleton
  const skin = json.skins?.[0];
  if (!skin) {
    add('skin', 'fail', 'No skin: the character cannot animate (§5).');
    return finish();
  }
  if ((json.skins ?? []).length > 1) add('skin', 'warn', `${json.skins.length} skins; one master armature expected (§5.1).`);
  const jointNames = skin.joints.map((j) => nodes[j].name ?? '');
  metrics.joints = jointNames.length;
  add('joints', jointNames.length <= SPEC.maxJoints ? 'pass' : 'fail', `${jointNames.length} joints; limit ${SPEC.maxJoints} (§5.1).`);
  const badNames = jointNames.filter((n) => /[:./ ]/.test(n));
  if (badNames.length) add('bone-names', 'fail', `${badNames.length} bone names contain ':', '.', '/' or spaces (e.g. ${badNames[0]}); three.js strips them (§5.1).`);
  metrics.naming = jointNames.some((n) => n.startsWith('mixamorig')) ? 'mixamo-prefixed' : jointNames.includes('Hips') ? 'mixamo-plain' : jointNames.includes('hips') ? 'canonical' : 'other';
  if (metrics.naming !== 'canonical') add('canonical-names', 'info', `Bone naming: ${metrics.naming}; production uses the canonical names of §5.2.`);
  if (!jointNames.includes('root')) add('root-bone', 'info', 'No `root` bone (§5.2 requires one for production).');
  const find = (alias) => {
    const keys = ALIASES[alias];
    return nodes.findIndex((n, i) => skin.joints.includes(i) && keys.includes(boneKey(n.name)));
  };
  const bone = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, find(k)]));

  // Skinned vertex data
  const ibm = (await read.accessor(skin.inverseBindMatrices)).data;
  const ibms = skin.joints.map((_, k) => new Matrix4().fromArray(Array.from(ibm.subarray(k * 16, k * 16 + 16))));
  const skinned = [];
  let weightErrors = 0;
  let vertexCount = 0;
  for (const n of nodes) {
    if (n.mesh === undefined || n.skin === undefined) continue;
    for (const p of json.meshes[n.mesh].primitives) {
      if (p.attributes.JOINTS_0 === undefined) continue;
      const P = (await read.accessor(p.attributes.POSITION)).data;
      const J = (await read.accessor(p.attributes.JOINTS_0)).data;
      const W = (await read.accessor(p.attributes.WEIGHTS_0)).data;
      for (let v = 0; v < P.length / 3; v++) if (Math.abs(W[v * 4] + W[v * 4 + 1] + W[v * 4 + 2] + W[v * 4 + 3] - 1) > 0.01) weightErrors++;
      vertexCount += P.length / 3;
      skinned.push({ P, J, W });
    }
  }
  add('weights', weightErrors === 0 ? 'pass' : 'fail', weightErrors === 0 ? `Weights normalised on all ${vertexCount.toLocaleString('en-GB')} vertices.` : `${weightErrors} vertices with weights not summing to 1 (§5.1).`);

  const rest = nodes.map((n) => ({ t: new Vector3(...(n.translation ?? [0, 0, 0])), r: new Quaternion(...(n.rotation ?? [0, 0, 0, 1])), s: new Vector3(...(n.scale ?? [1, 1, 1])), animated: false }));
  const clips = [];
  for (const a of json.animations ?? []) {
    const channels = [];
    let duration = 0;
    let scaleTracks = 0;
    for (const c of a.channels) {
      const s = a.samplers[c.sampler];
      const times = (await read.accessor(s.input)).data;
      const values = (await read.accessor(s.output)).data;
      duration = Math.max(duration, times[times.length - 1] ?? 0);
      if (c.target.path === 'scale') scaleTracks++;
      if (c.target.node !== undefined && c.target.path !== 'weights') channels.push({ node: c.target.node, path: c.target.path, times, values, interp: s.interpolation ?? 'LINEAR' });
    }
    clips.push({ name: a.name ?? '', channels, duration, scaleTracks });
  }

  function pose(clip, t) {
    const trs = rest.map((x) => ({ t: x.t.clone(), r: x.r.clone(), s: x.s.clone(), animated: false }));
    if (!clip) return trs;
    for (const c of clip.channels) {
      const n = c.path === 'rotation' ? 4 : 3;
      const cubic = c.interp === 'CUBICSPLINE';
      const value = (k) => (cubic ? c.values.subarray((k * 3 + 1) * n, (k * 3 + 2) * n) : c.values.subarray(k * n, k * n + n));
      let k = 0;
      while (k < c.times.length - 2 && c.times[k + 1] <= t) k++;
      const k1 = Math.min(k + 1, c.times.length - 1);
      const span = c.times[k1] - c.times[k];
      const u = c.interp === 'STEP' || span <= 0 ? 0 : Math.min(1, Math.max(0, (t - c.times[k]) / span));
      const x = trs[c.node];
      x.animated = true;
      if (n === 4) x.r.slerpQuaternions(new Quaternion(...value(k)), new Quaternion(...value(k1)), u);
      else {
        const v = new Vector3(...value(k)).lerp(new Vector3(...value(k1)), u);
        if (c.path === 'translation') x.t.copy(v);
        else x.s.copy(v);
      }
    }
    return trs;
  }
  function measure(trs) {
    const w = worlds(json, parent, trs);
    const m = skin.joints.map((j, k) => w[j].clone().multiply(ibms[k]));
    let minY = Infinity;
    let maxY = -Infinity;
    const v = new Vector3();
    const acc = new Vector3();
    const tmp = new Vector3();
    for (const { P, J, W } of skinned)
      for (let i = 0; i < P.length / 3; i++) {
        v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
        acc.set(0, 0, 0);
        for (let c = 0; c < 4; c++) {
          const wt = W[i * 4 + c];
          if (wt) acc.add(tmp.copy(v).applyMatrix4(m[J[i * 4 + c]]).multiplyScalar(wt));
        }
        if (acc.y < minY) minY = acc.y;
        if (acc.y > maxY) maxY = acc.y;
      }
    const at = (i) => (i >= 0 ? new Vector3().setFromMatrixPosition(w[i]) : null);
    return { minY, maxY, world: w, at };
  }

  // Dimensions: rest pose, and idle frame 0 (what the runtime shows)
  const restM = measure(pose(null, 0));
  if (Math.abs(restM.minY) > SPEC.soleTolerance) add('rest-ground', 'warn', `Rest pose soles at ${restM.minY.toFixed(3)} m (§6.7 asks for 0). Hidden at runtime while a clip plays.`);
  const idle = clips.find((c) => c.name === 'idle');
  const standM = idle ? measure(pose(idle, 0)) : restM;
  const standLabel = idle ? '`idle` frame 0' : 'rest pose';
  metrics.height = +(standM.maxY - Math.min(0, standM.minY)).toFixed(3);
  metrics.soles = +standM.minY.toFixed(3);
  add('ground', Math.abs(standM.minY) <= SPEC.soleTolerance ? 'pass' : 'fail', `Soles at ${standM.minY.toFixed(3)} m in ${standLabel}; must be 0 ± ${SPEC.soleTolerance} (§4.1).`);
  const [hLo, hHi] = SPEC.heightWithHair;
  add('height', standM.maxY >= hLo && standM.maxY <= hHi ? 'pass' : 'warn', `Top of the model ${standM.maxY.toFixed(3)} m with hair (skull 1.80 ± 0.03 m plus up to 0.12 m of hair, §4.1).`);
  const ankle = standM.at(bone.leftFoot);
  const toe = standM.at(bone.leftToes);
  if (ankle && toe) add('facing', toe.z - ankle.z > 0.02 ? 'pass' : 'fail', toe.z - ankle.z > 0.02 ? 'Faces +Z (toes ahead of the ankle).' : `Toes point along ${toe.z - ankle.z < 0 ? '−Z' : 'sideways'}; must face +Z (§3).`);
  else add('facing', 'warn', 'Foot or toe bone not found; facing not measured.');

  // Clips
  metrics.clips = [];
  const names = clips.map((c) => c.name);
  if (!idle) add('clip-idle', 'fail', 'No `idle` clip (§6.2).');
  const walk = clips.find((c) => WALK.includes(c.name));
  if (!walk) add('clip-walk', 'fail', 'No `walk` clip (§6.2).');
  const missing = SPEC_CLIPS.filter((c) => !names.includes(c) && !(c === 'walk' && walk));
  if (missing.length) add('clip-set', 'info', `§6.2 clips not in this file: ${missing.join(', ')}.`);
  for (const c of clips) {
    const info = { name: c.name, duration: +c.duration.toFixed(4), frames: +(c.duration * SPEC.fps).toFixed(2) };
    if (Math.abs(info.frames - Math.round(info.frames)) > 0.05) add(`clip-fps:${c.name}`, 'warn', `\`${c.name}\` is ${info.frames} frames at 30 fps; export from a 30 fps scene (§3, §6.1).`);
    if (c.scaleTracks) add(`clip-scale:${c.name}`, 'warn', `\`${c.name}\` has ${c.scaleTracks} scale tracks (§6.1: none).`);
    if (bone.hips >= 0) {
      const a = new Vector3().setFromMatrixPosition(worlds(json, parent, pose(c, 0))[bone.hips]);
      const b = new Vector3().setFromMatrixPosition(worlds(json, parent, pose(c, c.duration))[bone.hips]);
      info.hipsTravel = +Math.hypot(b.x - a.x, b.z - a.z).toFixed(3);
      // Loops must not drift (§6.1); one-shot transitions may end with a small weight shift but no root motion (§6.7).
      const loop = LOOPS.includes(c.name);
      const failAt = loop ? SPEC.rootMotion : SPEC.transitionRootMotion;
      const status = info.hipsTravel <= SPEC.inPlaceDrift ? 'pass' : info.hipsTravel <= failAt ? 'warn' : 'fail';
      const rule = loop ? `loops: < ${SPEC.inPlaceDrift} m, §6.1` : `one-shot: in place, root motion fails above ${failAt} m, §6.7`;
      add(`in-place:${c.name}`, status, `\`${c.name}\` hips travel ${info.hipsTravel.toFixed(3)} m first → last frame (${rule}).`);
    }
    if (LOOPS.includes(c.name)) {
      const w0 = worlds(json, parent, pose(c, 0));
      const w1 = worlds(json, parent, pose(c, c.duration));
      let seam = 0;
      for (const j of skin.joints) seam = Math.max(seam, new Vector3().setFromMatrixPosition(w0[j]).distanceTo(new Vector3().setFromMatrixPosition(w1[j])));
      info.loopSeam = +seam.toFixed(4);
      add(`loop:${c.name}`, seam <= SPEC.loopSeam ? 'pass' : 'warn', `\`${c.name}\` last pose differs from the first by ${(seam * 100).toFixed(2)} cm (seamless loop, §6.1).`);
    }
    if ((WALK.includes(c.name) || c.name === 'run') && bone.leftFoot >= 0 && bone.rightFoot >= 0) {
      // Reference speed from the planted (lower) ankle, as the runtime measures it.
      const frames = Math.round(c.duration * SPEC.fps);
      let prev = null;
      let dist = 0;
      for (let f = 0; f <= frames; f++) {
        const w = worlds(json, parent, pose(c, f / SPEC.fps));
        const L = new Vector3().setFromMatrixPosition(w[bone.leftFoot]);
        const R = new Vector3().setFromMatrixPosition(w[bone.rightFoot]);
        if (prev) dist += L.y <= R.y ? prev.L.z - L.z : prev.R.z - R.z;
        prev = { L, R };
      }
      info.referenceSpeed = +(dist / c.duration).toFixed(3);
      if (c.name === 'run') {
        const ok = info.referenceSpeed >= SPEC.runSpeed[0] && info.referenceSpeed <= SPEC.runSpeed[1];
        add('run-speed', ok ? 'pass' : 'fail', `\`run\` reference speed ${info.referenceSpeed} m/s; ${SPEC.runSpeed.join('–')} m/s required (§6.6).`);
      } else add('walk-speed', 'info', `\`${c.name}\` reference speed ${info.referenceSpeed} m/s (§6.2 reference 1.4 m/s).`);
    }
    metrics.clips.push(info);
  }
  return finish();

  function finish() {
    // Provenance (§20)
    if (provenance === undefined || provenance === null) add('provenance', 'fail', 'No provenance record (<file>.provenance.json, §20).');
    else {
      const get = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), provenance);
      const missingFields = PROVENANCE_REQUIRED.filter((p) => get(p) === undefined || get(p) === null || get(p) === '');
      const clipsWithoutSource = (provenance.animations ?? []).filter((a) => !a.source).map((a) => a.clip);
      if (provenance.sha256 && provenance.sha256 !== metrics.sha256) add('provenance-hash', 'fail', 'Provenance record describes a different file (sha256 mismatch).');
      if (missingFields.length || clipsWithoutSource.length)
        add('provenance', 'warn', `Provenance incomplete: ${[...missingFields, ...clipsWithoutSource.map((c) => `animations[${c}].source`)].join(', ')}.`);
      else add('provenance', 'pass', 'Provenance record complete.');
    }
    const summary = { pass: 0, warn: 0, fail: 0, info: 0 };
    for (const c of checks) summary[c.status]++;
    return { metrics, checks, summary };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const roleArg = args.includes('--role') ? args[args.indexOf('--role') + 1] : 'player';
  if (!file || !['player', 'npc'].includes(roleArg)) {
    console.error('Usage: node scripts/check-character.mjs <file.glb> [--role player|npc] [--json]');
    process.exit(2);
  }
  const sidecar = file.replace(/\.glb$/i, '') + '.provenance.json';
  const provenance = existsSync(sidecar) ? JSON.parse(readFileSync(sidecar, 'utf8')) : null;
  const result = await checkCharacter(new Uint8Array(readFileSync(file)), { role: roleArg, name: basename(file), provenance });
  if (args.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    const m = result.metrics;
    console.log(`${m.file} · ${(m.bytes / 1048576).toFixed(2)} MB · role ${m.role} · sha256 ${m.sha256.slice(0, 12)}…`);
    console.log(`${m.triangles} triangles · ${m.primitives} primitive(s) · ${m.joints ?? 0} joints (${m.naming ?? '-'}) · textures ${m.textures.map((t) => `${t.width}² ${t.mime.replace('image/', '')}`).join(', ') || 'none'} (≈ ${m.gpuTextureMB} MB GPU uncompressed)`);
    if (m.clips) console.log(`clips: ${m.clips.map((c) => `${c.name} ${c.duration}s`).join(' · ')}`);
    const mark = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', info: 'info' };
    for (const c of result.checks) console.log(`  ${mark[c.status].padEnd(4)}  ${c.message}`);
    const s = result.summary;
    console.log(`${s.fail} fail · ${s.warn} warn · ${s.pass} pass · ${s.info} info`);
  }
  process.exit(result.summary.fail ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
