import { Component, Suspense, forwardRef, useEffect, useMemo, useRef, type MutableRefObject, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import { Vector3, type Group, type Mesh, type Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AvatarConfig } from '@grooveli/frontend-domain/public';
import { Avatar } from '../Avatar';
import { useActiveFrame } from '../sceneActive';
import { createLocomotionAnimator, createSoleContact, groundLift, resolveLocomotionClips, type LocomotionAnimator } from './locomotion';
import { GRC001_GROUND_OFFSET, GRC001_PROFILE, GRC001_SOLES, GRC001_URL } from './grc001';

/**
 * The visitor's own character (street and interiors). Drop-in for
 * `<Avatar>` with the same props: the controller still moves and turns the
 * forwarded group, and passes `motion` (0/1 walking) and `still` (reduced motion).
 *
 * `model` (from playerUsesModel in ./flags) chooses GRC-001 with its four
 * in-place clips; otherwise the procedural Avatar shows the saved AvatarConfig
 * (saved look wins: GRC-001 is a fixed look and cannot show it yet). The
 * procedural Avatar is also the fallback while the file loads, if it fails to
 * load or if a clip is missing. Nothing is ever written.
 */
export interface PlayerCharacterProps {
  avatar: AvatarConfig;
  /** Render GRC-001. Default false: the saved appearance is shown. */
  model?: boolean;
  highlight?: boolean;
  scale?: number;
  motion?: MutableRefObject<number>;
  still?: boolean;
  castShadows?: boolean;
}

export const PlayerCharacter = forwardRef<Group, PlayerCharacterProps>(function PlayerCharacter(
  { avatar, model = false, highlight, scale = 1, motion, still, castShadows = true },
  ref,
) {
  const fallback = <Avatar avatar={avatar} motion={motion} still={still} castShadows={castShadows} />;
  return (
    <group ref={ref} scale={scale}>
      {highlight ? (
        <mesh rotation-x={-Math.PI / 2} position-y={0.02}>
          <ringGeometry args={[0.4, 0.5, 40]} />
          <meshBasicMaterial color="#22d3ee" transparent opacity={0.85} toneMapped={false} />
        </mesh>
      ) : null}
      {!model ? (
        fallback
      ) : (
        <ModelBoundary fallback={fallback}>
          {/* Suspends only this subtree: the controller's group, ring and the city never wait for the file. */}
          <Suspense fallback={fallback}>
            <Grc001 motion={motion} still={still} castShadows={castShadows} fallback={fallback} />
          </Suspense>
        </ModelBoundary>
      )}
    </group>
  );
});

/** Load failures (network, decode) show the procedural fallback instead of breaking the scene. */
class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.warn('[city] GRC-001 player model unavailable; using the procedural avatar.', error.message);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Keeps the playback rate steady through one-frame gaps; teleports (spawn, exits) are ignored. */
const MAX_PLAUSIBLE_SPEED = 12;

function Grc001({ motion, still, castShadows, fallback }: { motion?: MutableRefObject<number>; still?: boolean; castShadows: boolean; fallback: ReactNode }) {
  // No Draco and no Meshopt: the file needs neither, and drei's Draco default would fetch a decoder from a CDN.
  // useGLTF parses once per session and caches by URL; each mount clones the skeleton and shares geometry,
  // materials and textures with that cache.
  const gltf = useGLTF(GRC001_URL, false, false);
  const missing = useMemo(() => resolveLocomotionClips(gltf.animations, GRC001_PROFILE).missing, [gltf.animations]);

  const model = useMemo(() => {
    const root = cloneSkinned(gltf.scene);
    root.position.y = GRC001_GROUND_OFFSET;
    // Hidden until the animator has posed it: the bind pose is centred on the origin, half below ground.
    root.visible = false;
    root.traverse((o: Object3D) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.castShadow = castShadows;
      // Bounds from the bind pose do not follow the clips; the player is always in view anyway.
      m.frustumCulled = false;
    });
    return root;
  }, [gltf.scene, castShadows]);

  const soleHeight = useMemo(() => createSoleContact(model, GRC001_SOLES), [model]);
  const animator = useRef<LocomotionAnimator | null>(null);
  const holder = useRef<Group>(null);
  const last = useRef<Vector3 | null>(null);
  const speed = useRef(0);
  const travel = useRef({ dist: 0, dt: 1 / 60 });
  const frozen = useRef(false);

  useEffect(() => {
    if (missing.length) {
      console.warn(`[city] GRC-001 is missing clips (${missing.join(', ')}); using the procedural avatar.`);
      return;
    }
    const a = createLocomotionAnimator(model, gltf.animations, GRC001_PROFILE);
    animator.current = a;
    frozen.current = false;
    model.visible = true;
    return () => {
      a.dispose();
      animator.current = null;
      model.visible = false;
    };
  }, [model, gltf.animations, missing]);

  const world = useMemo(() => ({ pos: new Vector3(), scale: new Vector3() }), []);
  useActiveFrame((_, delta) => {
    const a = animator.current;
    const g = holder.current;
    if (!a || !g) return;
    if (still) {
      if (!frozen.current) {
        a.freeze();
        model.position.y = GRC001_GROUND_OFFSET;
      }
      frozen.current = true;
      return;
    }
    frozen.current = false;
    const dt = Math.min(delta, 0.1);
    // Real horizontal speed in model metres per second (world distance ÷ the scene's person scale).
    g.getWorldPosition(world.pos);
    g.getWorldScale(world.scale);
    // Smoothed distance ÷ smoothed time (both with the controllers' 0.1 s step clamp). This frame
    // callback may run before or after the controller's, so a single frame's distance can belong to the
    // previous frame's step; the ratio of the two running averages is immune to that ordering.
    if (last.current && dt > 0) {
      const dist = Math.hypot(world.pos.x - last.current.x, world.pos.z - last.current.z) / Math.max(1e-6, world.scale.x);
      if (dist / dt <= MAX_PLAUSIBLE_SPEED) {
        const k = Math.min(1, dt * 8);
        travel.current.dist += (dist - travel.current.dist) * k;
        travel.current.dt += (dt - travel.current.dt) * k;
        speed.current = travel.current.dist / Math.max(1e-6, travel.current.dt);
      }
    }
    (last.current ??= new Vector3()).copy(world.pos);
    a.update(dt, (motion?.current ?? 0) > 0.5, speed.current);
    // Keep the feet on the ground through cross-fades (never lowers the model).
    model.position.y = GRC001_GROUND_OFFSET + groundLift(soleHeight(), GRC001_GROUND_OFFSET);
    if (import.meta.env.DEV) {
      // Development-only readout for checks, like window.__grooveliRender (stripped from production builds).
      const s = a.state();
      const act = a.action(s);
      (window as unknown as { __grooveliPlayerAnim?: unknown }).__grooveliPlayerAnim = {
        state: s,
        clip: act.getClip().name,
        time: act.time,
        timeScale: act.timeScale,
        speed: speed.current,
        y: g.getWorldPosition(world.pos).y,
      };
    }
  });

  if (missing.length) return <>{fallback}</>;
  return (
    <group ref={holder}>
      <primitive object={model} />
    </group>
  );
}
