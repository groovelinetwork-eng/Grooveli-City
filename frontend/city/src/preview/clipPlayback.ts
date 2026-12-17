import { AnimationMixer, Box3, LoopOnce, LoopRepeat, Vector3, type AnimationAction, type AnimationClip, type Object3D } from 'three';

/**
 * G06.3B character preview: clip resolution, exclusive playback and pose
 * measurement. Preview-only; the live city avatar system does not use this.
 */

export type PreviewClipId = 'idle' | 'startWalking' | 'walking' | 'stopWalking';

export interface PreviewClipSpec {
  id: PreviewClipId;
  label: string;
  /** Loop (Idle, Walking) or play once and hold the last frame (transitions). */
  loop: boolean;
  /** Accepted clip names after normalisation (lowercase, letters and digits only). Exact match only. */
  accepts: readonly string[];
}

export const PREVIEW_CLIPS: readonly PreviewClipSpec[] = [
  { id: 'idle', label: 'Idle', loop: true, accepts: ['idle'] },
  { id: 'startWalking', label: 'Start Walking', loop: false, accepts: ['startwalking', 'startwalk', 'walkstart'] },
  { id: 'walking', label: 'Walking', loop: true, accepts: ['walking', 'walk'] },
  { id: 'stopWalking', label: 'Stop Walking', loop: false, accepts: ['stopwalking', 'stopwalk', 'walkstop'] },
];

export const normaliseClipName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface ResolvedPreviewClip extends PreviewClipSpec {
  clip: AnimationClip;
}

export interface ClipResolution {
  resolved: Partial<Record<PreviewClipId, ResolvedPreviewClip>>;
  /** Preview slots with no matching clip in the file. */
  missing: PreviewClipId[];
  /** Clips in the file that no preview slot uses. */
  unused: string[];
}

/** Maps the file's clips onto the four preview slots by exact normalised name. */
export function resolvePreviewClips(clips: readonly AnimationClip[]): ClipResolution {
  const resolved: ClipResolution['resolved'] = {};
  const used = new Set<AnimationClip>();
  for (const spec of PREVIEW_CLIPS) {
    const clip = clips.find((c) => !used.has(c) && spec.accepts.includes(normaliseClipName(c.name)));
    if (clip) {
      resolved[spec.id] = { ...spec, clip };
      used.add(clip);
    }
  }
  return {
    resolved,
    missing: PREVIEW_CLIPS.filter((s) => !resolved[s.id]).map((s) => s.id),
    unused: clips.filter((c) => !used.has(c)).map((c) => c.name),
  };
}

export interface ClipPlayer {
  readonly mixer: AnimationMixer;
  readonly resolution: ClipResolution;
  /** Stops every running clip, then plays `id` from its first frame. Returns false if the slot has no clip. */
  play(id: PreviewClipId): boolean;
  current(): PreviewClipId | null;
  /** The action of the current clip, if any. */
  currentAction(): AnimationAction | null;
  setPaused(paused: boolean): void;
  update(delta: number): void;
  /** Called when a play-once clip reaches its last frame (it then holds that frame). */
  onFinished(listener: (id: PreviewClipId) => void): () => void;
  dispose(): void;
}

/**
 * One mixer for one model. Only one clip runs at a time: switching stops and
 * resets every action first, so no previous clip keeps blending in.
 */
export function createClipPlayer(root: Object3D, clips: readonly AnimationClip[]): ClipPlayer {
  const mixer = new AnimationMixer(root);
  const resolution = resolvePreviewClips(clips);
  const listeners = new Set<(id: PreviewClipId) => void>();
  let currentId: PreviewClipId | null = null;
  let action: AnimationAction | null = null;

  const handleFinished = (e: { action: AnimationAction }) => {
    if (e.action === action && currentId) for (const l of listeners) l(currentId);
  };
  mixer.addEventListener('finished', handleFinished);

  return {
    mixer,
    resolution,
    play(id) {
      const entry = resolution.resolved[id];
      if (!entry) return false;
      mixer.stopAllAction();
      const next = mixer.clipAction(entry.clip);
      next.reset();
      next.setLoop(entry.loop ? LoopRepeat : LoopOnce, Infinity);
      next.clampWhenFinished = !entry.loop;
      next.setEffectiveTimeScale(1);
      next.setEffectiveWeight(1);
      next.play();
      action = next;
      currentId = id;
      return true;
    },
    current: () => currentId,
    currentAction: () => action,
    setPaused(paused) {
      mixer.timeScale = paused ? 0 : 1;
    },
    update(delta) {
      mixer.update(delta);
    },
    onFinished(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      mixer.removeEventListener('finished', handleFinished);
      mixer.stopAllAction();
      for (const c of clips) mixer.uncacheClip(c);
      mixer.uncacheRoot(root);
      listeners.clear();
      action = null;
      currentId = null;
    },
  };
}

export interface ModelStats {
  meshes: number;
  skinnedMeshes: number;
  /** One draw per mesh × material (main pass, no shadows). */
  primitives: number;
  triangles: number;
  materials: number;
  bones: number;
  /** Largest texture edge in pixels (0 when untextured). */
  maxTextureSize: number;
  textures: number;
}

type MaterialLike = { [key: string]: unknown };
const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'] as const;

/** Counts what the model costs to draw, for comparison with the asset specification §9. */
export function modelStats(root: Object3D): ModelStats {
  const materials = new Set<object>();
  const textures = new Set<{ image?: { width?: number; height?: number } }>();
  const bones = new Set<object>();
  let meshes = 0, skinnedMeshes = 0, primitives = 0, triangles = 0;
  root.traverse((o) => {
    const m = o as Object3D & { isMesh?: boolean; isSkinnedMesh?: boolean; isBone?: boolean; geometry?: { index: { count: number } | null; getAttribute(n: string): { count: number } | undefined; groups: unknown[] }; material?: MaterialLike | MaterialLike[] };
    if (m.isBone) bones.add(m);
    if (!m.isMesh || !m.geometry) return;
    meshes++;
    if (m.isSkinnedMesh) skinnedMeshes++;
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    primitives += Math.max(1, Array.isArray(m.material) ? m.geometry.groups.length : 1);
    const count = m.geometry.index ? m.geometry.index.count : (m.geometry.getAttribute('position')?.count ?? 0);
    triangles += Math.floor(count / 3);
    for (const mat of mats) {
      materials.add(mat);
      for (const slot of TEXTURE_SLOTS) {
        const t = mat[slot] as { image?: { width?: number; height?: number } } | null | undefined;
        if (t) textures.add(t);
      }
    }
  });
  let maxTextureSize = 0;
  for (const t of textures) maxTextureSize = Math.max(maxTextureSize, t.image?.width ?? 0, t.image?.height ?? 0);
  return { meshes, skinnedMeshes, primitives, triangles, materials: materials.size, bones: bones.size, maxTextureSize, textures: textures.size };
}

export type ForwardAxis ='+X' | '-X' | '+Z' | '-Z' | 'unknown';

export interface PoseMeasurement {
  /** Overall height of the rendered mesh, hair included (metres). */
  height: number;
  /** Lowest rendered point (soles); 0 means the feet are on the ground origin. */
  minY: number;
  maxY: number;
  width: number;
  depth: number;
  centre: { x: number; z: number };
  /** Which world axis the toes point along (from the left ankle and toe joints). */
  forward: ForwardAxis;
}

function findNode(root: Object3D, suffixes: readonly string[]): Object3D | null {
  let found: Object3D | null = null;
  root.traverse((o) => {
    if (found) return;
    const n = o.name.toLowerCase();
    if (suffixes.some((s) => n.endsWith(s))) found = o;
  });
  return found;
}

/** Facing from the left foot: toe minus ankle, horizontal component. */
export function forwardAxis(root: Object3D): ForwardAxis {
  const toe = findNode(root, ['lefttoebase', 'lefttoes']);
  const ankle = findNode(root, ['leftfoot']);
  if (!toe || !ankle) return 'unknown';
  root.updateMatrixWorld(true);
  const d = new Vector3().setFromMatrixPosition(toe.matrixWorld).sub(new Vector3().setFromMatrixPosition(ankle.matrixWorld));
  if (Math.hypot(d.x, d.z) < 1e-4) return 'unknown';
  if (Math.abs(d.z) >= Math.abs(d.x)) return d.z > 0 ? '+Z' : '-Z';
  return d.x > 0 ? '+X' : '-X';
}

export interface ClipTravel {
  id: PreviewClipId;
  clipName: string;
  duration: number;
  /** Horizontal hips travel from the first to the last frame (metres). 0 for an in-place clip. */
  travel: number;
}

/**
 * Root-motion check: horizontal hips displacement between each clip's first and
 * last frame. Leaves the player stopped; the caller chooses what plays next.
 */
export function measureClipTravel(player: ClipPlayer, root: Object3D): ClipTravel[] {
  const hips = findNode(root, ['hips']);
  const out: ClipTravel[] = [];
  if (!hips) return out;
  const pos = () => {
    root.updateMatrixWorld(true);
    return new Vector3().setFromMatrixPosition(hips.matrixWorld);
  };
  for (const spec of PREVIEW_CLIPS) {
    const entry = player.resolution.resolved[spec.id];
    if (!entry || !player.play(spec.id)) continue;
    player.mixer.update(0);
    const start = pos();
    const action = player.currentAction()!;
    action.time = Math.max(0, entry.clip.duration - 1e-4);
    player.mixer.update(0);
    const end = pos();
    out.push({ id: spec.id, clipName: entry.clip.name, duration: entry.clip.duration, travel: Math.hypot(end.x - start.x, end.z - start.z) });
  }
  player.mixer.stopAllAction();
  return out;
}

type MeshLike = Object3D & { isMesh?: boolean; isSkinnedMesh?: boolean };

/**
 * Meshes that are not skinned in a file that has a skinned character: they do
 * not follow the animation (for example a leftover static copy of the model
 * left in the Blender scene at export).
 */
export function findStrayMeshes(root: Object3D): Object3D[] {
  const meshes: MeshLike[] = [];
  root.traverse((o) => {
    if ((o as MeshLike).isMesh) meshes.push(o as MeshLike);
  });
  return meshes.some((m) => m.isSkinnedMesh) ? meshes.filter((m) => !m.isSkinnedMesh) : [];
}

/** Clip names that look like Blender's automatic duplicates (`name.001`). */
export const isDuplicateClipName = (name: string) => /\.\d{3}$/.test(name);

/**
 * Measures the pose as rendered: skinned vertices in world space (three's
 * precise Box3 applies the bone transforms). Only the animated (skinned) meshes
 * count when the file has any, so a stray static copy cannot skew the result.
 * Costs one pass over the vertices, so call it on demand, not every frame.
 */
export function measurePose(root: Object3D): PoseMeasurement {
  root.updateMatrixWorld(true);
  const stray = new Set(findStrayMeshes(root));
  const box = new Box3();
  root.traverse((o) => {
    if ((o as MeshLike).isMesh && !stray.has(o)) box.expandByObject(o, true);
  });
  if (box.isEmpty()) box.setFromObject(root, true);
  const size = box.getSize(new Vector3());
  return {
    height: size.y,
    minY: box.min.y,
    maxY: box.max.y,
    width: size.x,
    depth: size.z,
    centre: { x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2 },
    forward: forwardAxis(root),
  };
}
