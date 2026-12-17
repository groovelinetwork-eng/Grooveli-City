import { describe, expect, it } from 'vitest';
import {
  AnimationClip,
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshBasicMaterial,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  type AnimationAction,
} from 'three';
import {
  INITIAL_LOCOMOTION,
  createSoleContact,
  createLocomotionAnimator,
  groundLift,
  locomotionTimeScale,
  resolveLocomotionClips,
  stepLocomotion,
  type LocomotionMemory,
  type LocomotionState,
} from '@/scene/characters/locomotion';
import { GRC001_GROUND_OFFSET, GRC001_PROFILE, GRC001_SOLES } from '@/scene/characters/grc001';
import { parseCharacterModels, playerUsesModel } from '@/scene/characters/flags';

const P = GRC001_PROFILE;
/** Model-space speeds the controllers produce: city 7 world units/s at person scale 1.45; interiors 2.8 m/s. */
const CITY = 7 / 1.45;
const INTERIOR = 2.8;

/** A minimal skeleton named like GRC-001's (plain bone names). */
function rig() {
  const root = new Group();
  const hips = new Bone();
  hips.name = 'Hips';
  root.add(hips);
  return root;
}

const clip = (name: string, duration: number) =>
  new AnimationClip(name, duration, [new QuaternionKeyframeTrack('Hips.quaternion', [0, duration], [0, 0, 0, 1, 0, 0, 0, 1])]);

/** The four clips in the delivered GRC-001.glb, with their real lengths. */
const grcClips = () => [clip('idle', 6.4), clip('start-walk', 2.9667), clip('stop-walking', 3.0333), clip('walking', 1.0667)];

const step = (mem: LocomotionMemory, moving: boolean, extra: Partial<{ dt: number; finished: boolean; progress: number }> = {}) =>
  stepLocomotion(mem, { moving, dt: extra.dt ?? 1 / 60, finished: extra.finished ?? false, progress: extra.progress ?? 0 }, P);
const at = (state: LocomotionState): LocomotionMemory => ({ state, stillFor: 0 });

describe('player locomotion: state transitions', () => {
  it('idle → start when movement begins, start → walk when the start clip ends', () => {
    expect(step(INITIAL_LOCOMOTION, false).state).toBe('idle');
    expect(step(INITIAL_LOCOMOTION, true).state).toBe('start');
    expect(step(at('start'), true).state).toBe('start');
    expect(step(at('start'), true, { finished: true }).state).toBe('walk');
  });

  it('walk → stop only after the grace period, so a one-frame gap does not stop the walk', () => {
    let m = step(at('walk'), false, { dt: 1 / 60 });
    expect(m.state).toBe('walk');
    m = step(m, true);
    expect(m).toEqual({ state: 'walk', stillFor: 0 });
    m = step(at('walk'), false, { dt: P.stopGrace });
    expect(m.state).toBe('stop');
  });

  it('stop → idle when the stop clip ends; moving again resumes walking, or starts again once standing', () => {
    expect(step(at('stop'), false, { finished: true }).state).toBe('idle');
    expect(step(at('stop'), true, { progress: 0.2 }).state).toBe('walk');
    expect(step(at('stop'), true, { progress: 0.8 }).state).toBe('start');
  });

  it('a tap that ends early in the start clip returns straight to idle; later it plays the stop', () => {
    expect(step(at('start'), false, { dt: 0.1, progress: 0.1 }).state).toBe('idle');
    expect(step(at('start'), false, { dt: 0.1, progress: 0.6 }).state).toBe('stop');
  });
});

describe('player locomotion: playback rate matches the real speed', () => {
  it('walk and start rates follow speed ÷ the clip’s measured ground speed', () => {
    expect(locomotionTimeScale('walk', CITY, P)).toBeCloseTo(CITY / 1.371, 3); // ≈ 3.52
    expect(locomotionTimeScale('walk', INTERIOR, P)).toBeCloseTo(INTERIOR / 1.371, 3); // ≈ 2.04
    expect(locomotionTimeScale('start', CITY, P)).toBeCloseTo(CITY / 0.72, 3); // ≈ 6.7
    expect(locomotionTimeScale('stop', CITY, P)).toBe(1);
    expect(locomotionTimeScale('idle', CITY, P)).toBe(1);
  });

  it('clamps implausible speeds', () => {
    expect(locomotionTimeScale('walk', 0, P)).toBe(P.minTimeScale);
    expect(locomotionTimeScale('start', 1000, P)).toBe(P.maxTimeScale);
  });
});

describe('player locomotion: GRC-001 profile', () => {
  it('names exactly the four clips in the file and plays the transitions from inside each clip', () => {
    const r = resolveLocomotionClips(grcClips(), P);
    expect(r.missing).toEqual([]);
    expect(Object.values(P.clips).sort()).toEqual(['idle', 'start-walk', 'stop-walking', 'walking']);
    expect(P.start.from).toBeGreaterThanOrEqual(0);
    expect(P.start.from).toBeLessThan(2.9667);
    expect(P.stop.from).toBeLessThan(3.0333);
    expect(GRC001_GROUND_OFFSET).toBeGreaterThan(0);
    expect(GRC001_GROUND_OFFSET).toBeLessThan(0.03);
  });

  it('reports a missing clip, and the animator refuses to build without it', () => {
    const clips = grcClips().filter((c) => c.name !== 'stop-walking');
    expect(resolveLocomotionClips(clips, P).missing).toEqual(['stop-walking']);
    expect(() => createLocomotionAnimator(rig(), clips, P)).toThrow(/stop-walking/);
  });
});

/** Actions currently contributing to the pose. */
const contributing = (actions: AnimationAction[]) => actions.filter((a) => a.isRunning() && a.getEffectiveWeight() > 0);

describe('player locomotion: animator', () => {
  const setup = () => {
    const root = rig();
    const a = createLocomotionAnimator(root, grcClips(), P);
    const all = (['idle', 'start', 'walk', 'stop'] as const).map((s) => a.action(s));
    return { a, all };
  };
  const run = (a: ReturnType<typeof setup>['a'], seconds: number, moving: boolean, speed: number, onFrame?: () => void) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      a.update(1 / 60, moving, speed);
      onFrame?.();
    }
  };

  it('starts on idle, looping, with nothing else playing', () => {
    const { a, all } = setup();
    expect(a.state()).toBe('idle');
    expect(contributing(all)).toEqual([a.action('idle')]);
  });

  it('city walk: start plays once (rate-matched, ≈ 0.4 s) then walking loops at ≈ ×3.5, never more than two clips at once', () => {
    const { a, all } = setup();
    const seen: LocomotionState[] = [];
    let maxActive = 0;
    run(a, 3, true, CITY, () => {
      if (seen.at(-1) !== a.state()) seen.push(a.state());
      maxActive = Math.max(maxActive, contributing(all).length);
    });
    expect(seen).toEqual(['start', 'walk']);
    expect(maxActive).toBeLessThanOrEqual(2);
    expect(a.action('walk').timeScale).toBeCloseTo(CITY / 1.371, 2);
    // Settled: only the walk loop remains, and it keeps looping instead of restarting.
    expect(contributing(all)).toEqual([a.action('walk')]);
  });

  it('the start clip begins after its weight-shift lead-in', () => {
    const { a } = setup();
    a.update(1 / 60, true, CITY);
    expect(a.state()).toBe('start');
    expect(a.action('start').time).toBeGreaterThanOrEqual(P.start.from);
  });

  it('ending movement plays the stop clip from its settling steps, then returns to idle', () => {
    const { a, all } = setup();
    run(a, 2, true, CITY);
    a.update(1 / 60, false, 0);
    expect(a.state()).toBe('walk'); // grace period
    run(a, P.stopGrace + 0.05, false, 0);
    expect(a.state()).toBe('stop');
    expect(a.action('stop').time).toBeGreaterThanOrEqual(P.stop.from);
    run(a, 3.0333 - P.stop.from + 0.1, false, 0);
    expect(a.state()).toBe('idle');
    run(a, 0.5, false, 0);
    expect(contributing(all)).toEqual([a.action('idle')]);
  });

  it('standing still never restarts idle', () => {
    const { a } = setup();
    let restarts = 0;
    let lastTime = 0;
    run(a, 10, false, 0, () => {
      const t = a.action('idle').time;
      if (t < lastTime - 1e-6 && lastTime < 6.3) restarts++;
      lastTime = t;
    });
    expect(a.state()).toBe('idle');
    expect(restarts).toBe(0);
  });

  it('reduced motion holds idle frame 0, and resumes when allowed', () => {
    const { a, all } = setup();
    run(a, 1.5, true, CITY);
    a.freeze();
    expect(a.state()).toBe('idle');
    expect(a.action('idle').time).toBe(0);
    expect(contributing(all)).toEqual([a.action('idle')]);
    a.update(1 / 60, true, CITY);
    expect(a.state()).toBe('start');
  });

  it('dispose stops everything', () => {
    const { a, all } = setup();
    run(a, 1, true, CITY);
    a.dispose();
    expect(all.some((x) => x.isRunning())).toBe(false);
  });
});

describe('player locomotion: phase-matched transitions', () => {
  /** Hips + LeftFoot; the foot's forward position (z) stands in for the stride phase. */
  const legRig = () => {
    const root = new Group();
    const hips = new Bone();
    hips.name = 'Hips';
    const foot = new Bone();
    foot.name = 'LeftFoot';
    root.add(hips);
    hips.add(foot);
    return root;
  };
  const footClip = (name: string, duration: number, z0: number, z1: number) =>
    new AnimationClip(name, duration, [new VectorKeyframeTrack('LeftFoot.position', [0, duration], [0, 0, z0, 0, 0, z1])]);
  const profile = {
    ...P,
    match: { reference: 'Hips', bones: ['LeftFoot'], windows: { walk: [0, 1] as const, stop: [1.5, 2.1] as const } },
  };
  // start-walk ends with the foot at z 0.5; walking moves it 0 → 1 over its 1 s loop; stop-walking 1 → 0 over 3 s.
  const clips = () => [clip('idle', 6.4), footClip('start-walk', 2.9667, 0, 0.5), footClip('walking', 1, 0, 1), footClip('stop-walking', 3.0333, 1, 0)];

  it('enters walking at the stride that matches the end of start-walk, not at 0', () => {
    const a = createLocomotionAnimator(legRig(), clips(), profile);
    let entered = -1;
    for (let i = 0; i < 120 && entered < 0; i++) {
      a.update(1 / 60, true, CITY);
      if (a.state() === 'walk') entered = a.action('walk').time;
    }
    // Matched at 0.5, then advanced by one frame at the walk rate.
    expect(entered).toBeGreaterThan(0.45);
    expect(entered).toBeLessThan(0.5 + (CITY / 1.371) / 60 + 0.04);
  });

  it('enters stop-walking at the matching foot position inside its window', () => {
    const a = createLocomotionAnimator(legRig(), clips(), profile);
    for (let i = 0; i < 120; i++) a.update(1 / 60, true, CITY);
    expect(a.state()).toBe('walk');
    a.action('walk').time = 0.35;
    let before = 0;
    for (let i = 0; i < 30 && a.state() === 'walk'; i++) {
      before = a.action('walk').time;
      a.update(1 / 60, false, 0);
    }
    expect(a.state()).toBe('stop');
    // Pose on screen: foot at z = before → stop-walking has z = 1 − t/3.0333 there.
    const expected = 3.0333 * (1 - before);
    expect(a.action('stop').time).toBeGreaterThanOrEqual(1.5);
    expect(a.action('stop').time).toBeLessThan(2.1 + 0.05);
    expect(Math.abs(a.action('stop').time - expected)).toBeLessThan(0.06);
  });

  it('falls back to the fixed entry times when the bones are missing', () => {
    const a = createLocomotionAnimator(rig(), grcClips(), profile);
    for (let i = 0; i < 120; i++) a.update(1 / 60, true, CITY);
    a.update(1 / 60, false, 0);
    for (let i = 0; i < 10; i++) a.update(1 / 60, false, 0);
    expect(a.state()).toBe('stop');
    expect(a.action('stop').time).toBeGreaterThanOrEqual(P.stop.from);
  });
});

describe('player locomotion: foot contact (soles)', () => {
  /**
   * A small skinned figure: root → hips → LeftFoot. Two sole vertices (heel on the ground, toe 5 mm up)
   * follow the foot; a hip vertex follows the hips and sits lower than the soles to prove it is ignored.
   */
  const skinnedRig = () => {
    const root = new Group();
    const hips = new Bone();
    hips.name = 'Hips';
    hips.position.set(0, 1, 0);
    const foot = new Bone();
    foot.name = 'LeftFoot';
    foot.position.set(0.1, -0.9, 0);
    hips.add(foot);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([0.1, 0, -0.05, 0.1, 0.005, 0.15, 0, -0.3, 0], 3));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
    const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
    mesh.add(hips);
    root.add(mesh);
    root.updateMatrixWorld(true);
    mesh.bind(new Skeleton([hips, foot]));
    return { root, hips };
  };

  it('reports the lowest sole, ignoring vertices that do not follow a foot bone', () => {
    const { root } = skinnedRig();
    const sole = createSoleContact(root, GRC001_SOLES);
    expect(sole()).toBeCloseTo(0, 6); // the hip vertex at −0.3 is not a sole
  });

  it('lifts exactly by the penetration when a blend pushes a sole into the ground, and never lowers', () => {
    const { root, hips } = skinnedRig();
    const sole = createSoleContact(root, GRC001_SOLES);
    hips.position.y = 0.95; // 5 cm too low
    expect(sole()).toBeCloseTo(-0.05, 6);
    expect(groundLift(sole(), 0)).toBeCloseTo(0.05, 6);
    expect(groundLift(sole(), GRC001_GROUND_OFFSET)).toBeCloseTo(0.05 - GRC001_GROUND_OFFSET, 6);
    hips.position.y = 1.2; // feet in the air: no correction
    expect(groundLift(sole(), GRC001_GROUND_OFFSET)).toBe(0);
  });

  it('is unaffected by where the model is placed or how it is scaled in the scene', () => {
    const { root, hips } = skinnedRig();
    const wrapper = new Group();
    wrapper.position.set(10, 0.35, -4);
    wrapper.scale.setScalar(1.45);
    wrapper.add(root);
    root.position.y = 0.3;
    const sole = createSoleContact(root, GRC001_SOLES);
    hips.position.y = 0.97;
    expect(sole()).toBeCloseTo(-0.03, 6);
  });

  it('does nothing without a skinned mesh or foot bones', () => {
    expect(createSoleContact(rig(), GRC001_SOLES)()).toBeNull();
    expect(groundLift(null, GRC001_GROUND_OFFSET)).toBe(0);
  });
});

describe('character model flag', () => {
  it('only "off" turns the GRC-001 player off', () => {
    expect(parseCharacterModels('off')).toBe('off');
    expect(parseCharacterModels(' OFF ')).toBe('off');
    expect(parseCharacterModels(undefined)).toBe('player');
    expect(parseCharacterModels('')).toBe('player');
    expect(parseCharacterModels('pilot')).toBe('player');
  });
});

describe('saved look wins', () => {
  it('keeps the procedural avatar showing the saved appearance whenever one exists', () => {
    expect(playerUsesModel('session', 'player')).toBe(false); // signed in (API mode)
    expect(playerUsesModel('bridge', 'player')).toBe(false); // the web app's saved look (mock mode)
    expect(playerUsesModel('url', 'player')).toBe(false); // ?avatar= link
  });

  it('shows GRC-001 only where no saved look can be shown', () => {
    expect(playerUsesModel('guest', 'player')).toBe(true);
    expect(playerUsesModel('unavailable', 'player')).toBe(true);
  });

  it('never flashes GRC-001 while sign-in is still resolving', () => {
    expect(playerUsesModel('checking', 'player')).toBe(false);
  });

  it('VITE_CHARACTER_MODELS=off turns GRC-001 off for everyone', () => {
    for (const source of ['session', 'bridge', 'url', 'guest', 'checking', 'unavailable'] as const) expect(playerUsesModel(source, 'off')).toBe(false);
  });
});
