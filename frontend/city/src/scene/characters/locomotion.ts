import { AnimationMixer, LoopOnce, LoopRepeat, Matrix4, Vector3, type AnimationAction, type AnimationClip, type Object3D, type SkinnedMesh } from 'three';

/**
 * Player locomotion animation: four in-place clips driven by the existing
 * movement controllers. The controllers own position and heading; this module
 * only chooses which clip plays and how fast.
 *
 *   idle ──move──▶ start ──clip done──▶ walk ──stopped──▶ stop ──clip done──▶ idle
 *
 * - The game starts and stops the player instantly, so the transition clips are
 *   played where their footwork matches that: `start` from `start.from` at a rate
 *   matched to the real speed, `stop` from `stop.from`, where only the settling
 *   steps remain.
 * - `walk` playback rate = real speed ÷ the clip's reference ground speed, so the
 *   planted foot keeps pace with the ground (no foot sliding).
 * - At most two actions are active at once (during a cross-fade).
 */
export type LocomotionState = 'idle' | 'start' | 'walk' | 'stop';

export interface LocomotionProfile {
  /** Exact clip name for each state. */
  clips: Record<LocomotionState, string>;
  /** Ground speed of the walk loop at playback rate 1 (m/s, model space). */
  walkRefSpeed: number;
  /** Start clip: play from `from` seconds; mean ground speed of the remainder at rate 1 (m/s). */
  start: { from: number; refSpeed: number };
  /** Stop clip: play from `from` seconds (where little stepping remains) at `timeScale`. */
  stop: { from: number; timeScale: number };
  /** Cross-fade between clips (s). */
  fade: number;
  /** Movement must be absent this long before the walk ends (s); absorbs one-frame blips. */
  stopGrace: number;
  /** Stopping before this fraction of `start` has played returns straight to idle. */
  startAbort: number;
  /** Clamp for speed-matched playback rates. */
  minTimeScale: number;
  maxTimeScale: number;
  /**
   * Phase-matched transitions. When `walk` or `stop` is entered from a moving pose, it starts at the time
   * inside its window whose foot positions (relative to `reference`) best match the pose on screen, instead
   * of a fixed time. Cross-fading a left-foot-forward pose into a right-foot-forward one folds the legs and
   * pushes the feet into the ground; matching the phase avoids that.
   */
  match?: { reference: string; bones: readonly string[]; windows: Partial<Record<LocomotionState, readonly [number, number]>> };
}

export interface LocomotionMemory {
  state: LocomotionState;
  /** Seconds without movement. */
  stillFor: number;
}

export interface LocomotionInput {
  moving: boolean;
  dt: number;
  /** The current one-shot clip (start / stop) has played to its end. */
  finished: boolean;
  /** 0..1 through the current one-shot clip's playable range. */
  progress: number;
}

export const INITIAL_LOCOMOTION: LocomotionMemory = { state: 'idle', stillFor: 0 };

/** Pure transition function (unit-tested). */
export function stepLocomotion(mem: LocomotionMemory, input: LocomotionInput, profile: Pick<LocomotionProfile, 'stopGrace' | 'startAbort'>): LocomotionMemory {
  const stillFor = input.moving ? 0 : mem.stillFor + input.dt;
  const stopped = !input.moving && stillFor >= profile.stopGrace;
  let state = mem.state;
  switch (mem.state) {
    case 'idle':
      if (input.moving) state = 'start';
      break;
    case 'start':
      if (stopped) state = input.progress < profile.startAbort ? 'idle' : 'stop';
      else if (input.finished) state = 'walk';
      break;
    case 'walk':
      if (stopped) state = 'stop';
      break;
    case 'stop':
      // Moving again: walk straight on mid-stop; once mostly standing, start again.
      if (input.moving) state = input.progress < 0.5 ? 'walk' : 'start';
      else if (input.finished) state = 'idle';
      break;
  }
  return { state, stillFor };
}

/** Playback rate for a state at a given real speed (m/s, model space). */
export function locomotionTimeScale(state: LocomotionState, speed: number, profile: LocomotionProfile): number {
  const clamp = (v: number) => Math.min(profile.maxTimeScale, Math.max(profile.minTimeScale, v));
  switch (state) {
    case 'walk':
      return clamp(speed / profile.walkRefSpeed);
    case 'start':
      return clamp(speed / profile.start.refSpeed);
    case 'stop':
      return profile.stop.timeScale;
    default:
      return 1;
  }
}

export interface ClipResolution {
  clips: Partial<Record<LocomotionState, AnimationClip>>;
  missing: string[];
}

export function resolveLocomotionClips(available: readonly AnimationClip[], profile: Pick<LocomotionProfile, 'clips'>): ClipResolution {
  const clips: Partial<Record<LocomotionState, AnimationClip>> = {};
  const missing: string[] = [];
  for (const state of Object.keys(profile.clips) as LocomotionState[]) {
    const clip = available.find((c) => c.name === profile.clips[state]);
    if (clip) clips[state] = clip;
    else missing.push(profile.clips[state]);
  }
  return { clips, missing };
}

export interface LocomotionAnimator {
  readonly mixer: AnimationMixer;
  state(): LocomotionState;
  /** The action currently fading in or playing for the state. */
  action(state: LocomotionState): AnimationAction;
  /** Advance one frame. `speed` is the real horizontal speed in model metres per second. */
  update(dt: number, moving: boolean, speed: number): void;
  /** Reduced motion: hold idle frame 0 (the neutral pose). */
  freeze(): void;
  dispose(): void;
}

export interface SoleContact {
  /** Foot bones: a vertex belongs to the sole when one of these is its strongest influence. */
  joints: readonly string[];
  /** Sole vertices: within this distance (m) of the lowest foot vertex in the bind pose. */
  band: number;
}

/**
 * Sole sampler for the foot-contact clamp. Picks the vertices on the underside of
 * the shoes once (heels and toes), then each call skins just those (about 200 on
 * GRC-001) and returns the lowest one's height in the root's local space, which
 * excludes the root's own position, so placement and the scene scale don't matter.
 * Call after the mixer update; it refreshes the root's world matrices. Returns
 * null when the model has no skinned mesh or no matching foot bones.
 *
 * Cross-fades blend two poses and can push a heel or toe into the ground for a
 * few frames; the caller lifts the model only by the amount a sole is below the
 * ground and never lowers it.
 */
export function createSoleContact(root: Object3D, spec: SoleContact): () => number | null {
  let mesh: SkinnedMesh | null = null;
  root.traverse((o) => {
    if (!mesh && (o as SkinnedMesh).isSkinnedMesh) mesh = o as SkinnedMesh;
  });
  const m = mesh as SkinnedMesh | null;
  if (!m) return () => null;
  const wanted = new Set(spec.joints.map((n) => m.skeleton.bones.findIndex((b) => b.name === n)).filter((i) => i >= 0));
  const pos = m.geometry.getAttribute('position');
  const skinIndex = m.geometry.getAttribute('skinIndex');
  const skinWeight = m.geometry.getAttribute('skinWeight');
  if (!wanted.size || !pos || !skinIndex || !skinWeight) return () => null;
  const foot: number[] = [];
  let lowest = Infinity;
  for (let i = 0; i < pos.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
    if (!wanted.has(skinIndex.getComponent(i, best))) continue;
    foot.push(i);
    lowest = Math.min(lowest, pos.getY(i));
  }
  const soles = foot.filter((i) => pos.getY(i) <= lowest + spec.band);
  if (!soles.length) return () => null;
  const v = new Vector3();
  const toRoot = new Matrix4();
  return () => {
    root.updateMatrixWorld(true);
    toRoot.copy(root.matrixWorld).invert().multiply(m.matrixWorld);
    let y = Infinity;
    for (const i of soles) y = Math.min(y, m.getVertexPosition(i, v).applyMatrix4(toRoot).y);
    return y;
  };
}

/** Lift needed so the lowest sole (root-space height `sole`, model placed `offset` up) is not below the ground. */
export function groundLift(sole: number | null, offset: number): number {
  return sole === null ? 0 : Math.max(0, -(sole + offset));
}

const ONE_SHOT: Record<LocomotionState, boolean> = { idle: false, start: true, walk: false, stop: true };

/**
 * Samples each matched clip once (30 per second, inside its window) and records the foot positions
 * relative to the reference bone. Returns a lookup: the time in a state's window whose recorded pose is
 * closest to the current one, or null when that state has no window. Null when the bones are missing.
 */
function createPhaseMatcher(
  root: Object3D,
  mixer: AnimationMixer,
  actions: Record<LocomotionState, AnimationAction>,
  match: LocomotionProfile['match'],
): ((state: LocomotionState) => number | null) | null {
  if (!match) return null;
  const reference = root.getObjectByName(match.reference);
  const bones = match.bones.map((n) => root.getObjectByName(n)).filter((o): o is Object3D => !!o);
  if (!reference || !bones.length) return null;
  const v = new Vector3();
  const r = new Vector3();
  const feature = (out: number[]) => {
    root.updateMatrixWorld(true);
    root.worldToLocal(r.setFromMatrixPosition(reference.matrixWorld));
    out.length = 0;
    for (const b of bones) {
      root.worldToLocal(v.setFromMatrixPosition(b.matrixWorld)).sub(r);
      out.push(v.x, v.y, v.z);
    }
    return out;
  };
  const tables: Partial<Record<LocomotionState, { times: number[]; poses: number[][] }>> = {};
  for (const state of Object.keys(match.windows) as LocomotionState[]) {
    const window = match.windows[state];
    const action = actions[state];
    if (!window || !action) continue;
    const duration = action.getClip().duration;
    // A loop's last frame equals its first; stop before it.
    const hi = Math.min(window[1], ONE_SHOT[state] ? duration : duration - 1e-3);
    const table = { times: [] as number[], poses: [] as number[][] };
    action.reset().play();
    for (let t = Math.max(0, window[0]); t <= hi + 1e-6; t += 1 / 30) {
      action.time = t;
      mixer.update(0);
      table.times.push(t);
      table.poses.push(feature([]).slice());
    }
    action.stop();
    if (table.times.length) tables[state] = table;
  }
  const now: number[] = [];
  return (state) => {
    const table = tables[state];
    if (!table) return null;
    feature(now);
    let best = 0;
    let bestD = Infinity;
    table.poses.forEach((p, i) => {
      let d = 0;
      for (let k = 0; k < p.length; k++) d += (p[k]! - now[k]!) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return table.times[best]!;
  };
}

/** Builds the mixer and actions; throws if a clip is missing (call resolveLocomotionClips first). */
export function createLocomotionAnimator(root: Object3D, available: readonly AnimationClip[], profile: LocomotionProfile): LocomotionAnimator {
  const { clips, missing } = resolveLocomotionClips(available, profile);
  if (missing.length) throw new Error(`Missing locomotion clips: ${missing.join(', ')}`);
  const mixer = new AnimationMixer(root);
  const actions = {} as Record<LocomotionState, AnimationAction>;
  for (const state of Object.keys(profile.clips) as LocomotionState[]) {
    const a = mixer.clipAction(clips[state]!);
    const once = ONE_SHOT[state];
    a.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
    a.clampWhenFinished = once;
    actions[state] = a;
  }
  const from: Record<LocomotionState, number> = { idle: 0, start: profile.start.from, walk: 0, stop: profile.stop.from };
  const matcher = createPhaseMatcher(root, mixer, actions, profile.match);

  let mem: LocomotionMemory = { ...INITIAL_LOCOMOTION };
  let finished = false;
  let frozen = false;
  const onFinished = (e: { action: AnimationAction }) => {
    if (e.action === actions[mem.state]) finished = true;
  };
  mixer.addEventListener('finished', onFinished);

  const progressOf = (state: LocomotionState) => {
    const a = actions[state];
    const span = a.getClip().duration - from[state];
    return span > 0 ? Math.min(1, Math.max(0, (a.time - from[state]) / span)) : 1;
  };

  const enter = (next: LocomotionState, previous: LocomotionState | null, fade: number) => {
    const incoming = actions[next];
    const outgoing = previous ? actions[previous] : null;
    // Only the outgoing and incoming clips may contribute: stop anything older still fading.
    for (const s of Object.keys(actions) as LocomotionState[]) {
      if (s !== next && s !== previous) actions[s].stop();
    }
    // From a moving pose, enter at the matching phase (the pose on screen is the last mixer update).
    const matched = previous && previous !== 'idle' ? matcher?.(next) : null;
    incoming.reset();
    incoming.time = matched ?? from[next];
    incoming.setEffectiveWeight(1);
    incoming.play();
    // The body has stopped: hold the outgoing pose while it fades instead of letting it keep stepping.
    if (outgoing && (next === 'stop' || next === 'idle')) outgoing.timeScale = 0;
    if (outgoing && outgoing !== incoming && fade > 0) incoming.crossFadeFrom(outgoing, fade, false);
    else if (outgoing && outgoing !== incoming) outgoing.stop();
    finished = false;
  };

  enter('idle', null, 0);
  mixer.update(0);

  return {
    mixer,
    state: () => mem.state,
    action: (state) => actions[state],
    update(dt, moving, speed) {
      if (frozen) {
        frozen = false;
        enter('idle', null, 0);
      }
      const state = mem.state;
      const next = stepLocomotion(mem, { moving, dt, finished, progress: ONE_SHOT[state] ? progressOf(state) : 0 }, profile);
      // Fade over a fixed span of clip time: at the street's ×3.5 walk a 0.18 s fade would blend across half
      // a stride and fold the legs into the ground.
      if (next.state !== state) enter(next.state, state, profile.fade / Math.max(1, locomotionTimeScale(next.state, speed, profile)));
      mem = next;
      actions[mem.state].timeScale = locomotionTimeScale(mem.state, speed, profile);
      mixer.update(dt);
    },
    freeze() {
      mem = { ...INITIAL_LOCOMOTION };
      mixer.stopAllAction();
      enter('idle', null, 0);
      mixer.update(0);
      frozen = true;
    },
    dispose() {
      mixer.removeEventListener('finished', onFinished);
      mixer.stopAllAction();
      for (const a of Object.values(actions)) mixer.uncacheAction(a.getClip(), root);
      mixer.uncacheRoot(root);
    },
  };
}
