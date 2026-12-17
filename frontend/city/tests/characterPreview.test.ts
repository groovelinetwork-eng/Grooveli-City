import { describe, expect, it, vi } from 'vitest';
import {
  AnimationClip,
  Bone,
  BoxGeometry,
  Float32BufferAttribute,
  Group,
  LoopOnce,
  LoopRepeat,
  Mesh,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Texture,
  Uint16BufferAttribute,
  VectorKeyframeTrack,
} from 'three';
import {
  createClipPlayer,
  findStrayMeshes,
  forwardAxis,
  isDuplicateClipName,
  measureClipTravel,
  measurePose,
  modelStats,
  normaliseClipName,
  resolvePreviewClips,
} from '@/preview/clipPlayback';

/** A tiny skeleton named like GRC-001's (three strips ':' from glTF node names). */
function rig() {
  const root = new Group();
  const hips = new Bone();
  hips.name = 'mixamorigHips';
  hips.position.set(0, 1, 0);
  const foot = new Bone();
  foot.name = 'mixamorigLeftFoot';
  foot.position.set(0.1, -0.9, 0);
  const toe = new Bone();
  toe.name = 'mixamorigLeftToeBase';
  toe.position.set(0, -0.08, 0.15);
  root.add(hips);
  hips.add(foot);
  foot.add(toe);
  return { root, hips };
}

const hipsClip = (name: string, duration: number, endZ: number) =>
  new AnimationClip(name, duration, [new VectorKeyframeTrack('mixamorigHips.position', [0, duration], [0, 1, 0, 0, 1, endZ])]);

/** The clips in the re-exported GRC-001.glb (file order, lengths and hips travel), duplicates included. */
const grcClips = () => [
  hipsClip('idle', 6.4, 0),
  hipsClip('idle.001', 6.4, 0),
  hipsClip('start-walk', 2.9667, 2),
  hipsClip('start-walk.001', 2.9667, 2),
  hipsClip('stop-walking', 3.0333, 1.2),
  hipsClip('stop-walking.001', 1.0333, 0),
  hipsClip('walking', 1.0667, 0),
  hipsClip('walking.001', 3.0333, 1.2),
];
const clip = (clips: AnimationClip[], name: string) => clips.find((c) => c.name === name)!;

describe('character preview: clip resolution', () => {
  it('maps the GRC-001 clip names onto the four preview slots with the right loop modes', () => {
    const r = resolvePreviewClips(grcClips());
    expect(r.missing).toEqual([]);
    expect(r.resolved.idle?.clip.name).toBe('idle');
    expect(r.resolved.startWalking?.clip.name).toBe('start-walk');
    expect(r.resolved.walking?.clip.name).toBe('walking');
    expect(r.resolved.stopWalking?.clip.name).toBe('stop-walking');
    expect(r.resolved.walking?.clip.duration).toBeCloseTo(1.0667, 4); // the walk cycle, not the 3 s stop
    expect([r.resolved.idle?.loop, r.resolved.walking?.loop]).toEqual([true, true]);
    expect([r.resolved.startWalking?.loop, r.resolved.stopWalking?.loop]).toEqual([false, false]);
    expect(r.unused).toEqual(['idle.001', 'start-walk.001', 'stop-walking.001', 'walking.001']);
    expect(r.unused.every(isDuplicateClipName)).toBe(true);
    expect(isDuplicateClipName('walking')).toBe(false);
  });

  it('matches exact normalised names only and reports missing slots', () => {
    expect(normaliseClipName('Start Walking')).toBe('startwalking');
    const r = resolvePreviewClips([hipsClip('Idle', 1, 0), hipsClip('walk-cycle-final', 1, 0)]);
    expect(r.resolved.idle?.clip.name).toBe('Idle');
    expect(r.missing).toEqual(['startWalking', 'walking', 'stopWalking']);
    expect(r.unused).toEqual(['walk-cycle-final']);
  });
});

describe('character preview: exclusive playback', () => {
  it('runs only one clip at a time and restarts the new clip from its first frame', () => {
    const { root } = rig();
    const clips = grcClips();
    const player = createClipPlayer(root, clips);
    expect(player.play('idle')).toBe(true);
    player.update(0.5);
    expect(player.play('walking')).toBe(true);
    const running = clips.filter((c) => player.mixer.existingAction(c)?.isRunning());
    expect(running.map((c) => c.name)).toEqual(['walking']);
    expect(player.currentAction()?.time).toBe(0);
    expect(player.mixer.existingAction(clip(clips, 'idle'))?.isScheduled()).toBe(false); // idle no longer blends in
    player.dispose();
  });

  it('loops Idle and Walking but plays the transitions once and holds their last frame', () => {
    const { root, hips } = rig();
    const clips = grcClips();
    const player = createClipPlayer(root, clips);
    const finished = vi.fn();
    player.onFinished(finished);

    player.play('walking');
    expect(player.currentAction()?.loop).toBe(LoopRepeat);
    player.update(3.5); // more than three 1.07 s cycles
    expect(player.currentAction()?.isRunning()).toBe(true);

    player.play('startWalking');
    expect(player.currentAction()?.loop).toBe(LoopOnce);
    player.update(1);
    player.update(2.5);
    expect(player.currentAction()?.isRunning()).toBe(false);
    expect(player.currentAction()?.time).toBeCloseTo(2.9667, 3);
    expect(hips.position.z).toBeCloseTo(2, 3); // clamped on the last frame, not reset
    expect(finished).toHaveBeenCalledWith('startWalking');
    expect(finished).toHaveBeenCalledTimes(1);
    player.dispose();
  });

  it('does not report a stopped clip as finished after switching away', () => {
    const { root } = rig();
    const player = createClipPlayer(root, grcClips());
    const finished = vi.fn();
    player.onFinished(finished);
    player.play('stopWalking');
    player.update(0.5);
    player.play('idle');
    player.update(2);
    expect(finished).not.toHaveBeenCalled();
    expect(player.current()).toBe('idle');
    player.dispose();
  });

  it('pauses and resumes without changing the clip', () => {
    const { root } = rig();
    const player = createClipPlayer(root, grcClips());
    player.play('idle');
    player.setPaused(true);
    player.update(1);
    expect(player.currentAction()?.time).toBe(0);
    player.setPaused(false);
    player.update(1);
    expect(player.currentAction()?.time).toBeCloseTo(1, 5);
    player.dispose();
  });

  it('returns false for a slot with no clip and leaves the current clip playing', () => {
    const { root } = rig();
    const player = createClipPlayer(root, [hipsClip('idle', 1, 0)]);
    player.play('idle');
    expect(player.play('walking')).toBe(false);
    expect(player.current()).toBe('idle');
    expect(player.currentAction()?.isRunning()).toBe(true);
    player.dispose();
  });
});

describe('character preview: measurements', () => {
  it('reports root motion per clip and leaves every clip stopped', () => {
    const { root } = rig();
    const clips = grcClips();
    const player = createClipPlayer(root, clips);
    const travel = Object.fromEntries(measureClipTravel(player, root).map((t) => [t.clipName, t.travel]));
    expect(travel['walking']).toBeCloseTo(0, 5);
    expect(travel['start-walk']).toBeCloseTo(2, 2);
    expect(travel['idle']).toBeCloseTo(0, 5);
    expect(travel['stop-walking']).toBeCloseTo(1.2, 2);
    expect(Object.keys(travel)).toHaveLength(4); // duplicates are not measured
    expect(clips.some((c) => player.mixer.existingAction(c)?.isRunning())).toBe(false);
    player.dispose();
  });

  it('measures height, ground contact and facing without moving the model', () => {
    const { root } = rig();
    const body = new Mesh(new BoxGeometry(0.5, 1.8, 0.3), new MeshStandardMaterial());
    body.position.y = 0.9;
    root.add(body);
    const p = measurePose(root);
    expect(p.height).toBeCloseTo(1.8, 5);
    expect(p.minY).toBeCloseTo(0, 5);
    expect(p.forward).toBe('+Z');
    expect(root.position.toArray()).toEqual([0, 0, 0]);
    root.rotation.y = Math.PI;
    expect(forwardAxis(root)).toBe('-Z');
  });

  it('finds a static copy left beside a skinned character and leaves it out of the measurement', () => {
    const { root, hips } = rig();
    const geometry = new BoxGeometry(0.5, 1.8, 0.3);
    geometry.translate(0, 0.9, 0);
    const n = geometry.getAttribute('position').count;
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(n * 4), 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const character = new SkinnedMesh(geometry, new MeshStandardMaterial());
    root.add(character);
    root.updateMatrixWorld(true);
    character.bind(new Skeleton([hips]));
    const copy = new Mesh(new BoxGeometry(0.5, 3, 0.3), new MeshStandardMaterial());
    copy.name = 'Mesh_0';
    copy.position.set(-3.09, 0.08, 0);
    root.add(copy);

    expect(findStrayMeshes(root)).toEqual([copy]);
    const p = measurePose(root);
    expect(p.height).toBeCloseTo(1.8, 5);
    expect(p.minY).toBeCloseTo(0, 5);
    expect(findStrayMeshes(copy)).toEqual([]); // no skinned mesh, nothing is "stray"
  });

  it('counts triangles, primitives, materials, textures and bones', () => {
    const { root } = rig();
    const map = new Texture();
    map.image = { width: 2048, height: 2048 };
    root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map })));
    expect(modelStats(root)).toEqual({ meshes: 1, skinnedMeshes: 0, primitives: 1, triangles: 12, materials: 1, bones: 3, maxTextureSize: 2048, textures: 1 });
  });
});
