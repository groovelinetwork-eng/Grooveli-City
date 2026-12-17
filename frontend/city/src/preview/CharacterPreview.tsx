import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, useGLTF } from '@react-three/drei';
import { Vector3, type Object3D, type SkinnedMesh } from 'three';
import grc001Url from '../../assets/GRC-001.glb?url';
import grc002Url from '../../assets/GRC-002.glb?url';
import { canUseWebGL } from '@/app/webgl';
import {
  PREVIEW_CLIPS,
  createClipPlayer,
  findStrayMeshes,
  isDuplicateClipName,
  measureClipTravel,
  measurePose,
  modelStats,
  type ClipPlayer,
  type ClipTravel,
  type ModelStats,
  type PoseMeasurement,
  type PreviewClipId,
} from './clipPlayback';

/**
 * G06.3B: isolated preview of the first character asset (GRC-001).
 * Dev-only page (character-preview.html, not part of the production build).
 * The model is shown exactly as exported: no scale, rotation or offset is applied.
 */

/**
 * Files the preview can show. `?asset=GRC-002` picks the second file for evaluation (G06.3D);
 * anything else shows GRC-001. Only the chosen file is downloaded.
 */
const ASSETS = { 'GRC-001': grc001Url, 'GRC-002': grc002Url } as const;
type AssetId = keyof typeof ASSETS;
const requested = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('asset')?.toUpperCase();
const ASSET_ID: AssetId = requested && requested in ASSETS ? (requested as AssetId) : 'GRC-001';
const grcUrl = ASSETS[ASSET_ID];
const ASSET_NAME = `${ASSET_ID}.glb`;
/** Asset specification v1.1 §1, §4, §9 (the authority for these checks). */
const SPEC = { height: 1.8, heightTolerance: 0.03, lod1Triangles: 8000, maxPrimitives: 8, maxTexture: 1024 } as const;

interface LoadedModel {
  root: Object3D;
  player: ClipPlayer;
  stats: ModelStats;
  travel: ClipTravel[];
  boneNames: string[];
  /** Unskinned meshes left in the file (they do not animate). Hidden unless the user shows them. */
  stray: { object: Object3D; name: string; triangles: number }[];
}

type Status = { id: PreviewClipId; state: 'playing' | 'finished' | 'paused' } | null;

function PreviewModel({ onReady }: { onReady: (m: LoadedModel | null) => void }) {
  // No Draco/Meshopt decoders: the file uses neither, and drei's default Draco path is a third-party CDN.
  const gltf = useGLTF(grcUrl, false, false);
  const playerRef = useRef<ClipPlayer | null>(null);

  useEffect(() => {
    // The bind pose is centred on the origin but clips move the body up to 2 m, so the
    // bind-pose bounding sphere would cull it wrongly. Culling off is safe for one model.
    gltf.scene.traverse((o) => {
      if ((o as SkinnedMesh).isSkinnedMesh) o.frustumCulled = false;
    });
    const player = createClipPlayer(gltf.scene, gltf.animations);
    playerRef.current = player;
    const travel = measureClipTravel(player, gltf.scene);
    const boneNames: string[] = [];
    gltf.scene.traverse((o) => {
      if ((o as Object3D & { isBone?: boolean }).isBone) boneNames.push(o.name);
    });
    const stray = findStrayMeshes(gltf.scene).map((object) => ({ object, name: object.name || '(unnamed)', triangles: modelStats(object).triangles }));
    onReady({ root: gltf.scene, player, stats: modelStats(gltf.scene), travel, boneNames, stray });
    return () => {
      player.dispose();
      playerRef.current = null;
      onReady(null);
    };
  }, [gltf, onReady]);

  // Clamp long frames (tab switches) so a one-shot clip is not skipped in a single step.
  useFrame((_, delta) => playerRef.current?.update(Math.min(delta, 0.1)));

  return <primitive object={gltf.scene} />;
}

/** Ground grid, +Z arrow and a height pole marking the 1.80 m specification height. */
function ReferenceMarks() {
  const arrow = useMemo(() => ({ dir: new Vector3(0, 0, 1), origin: new Vector3(0, 0.002, 0) }), []);
  const tick = (y: number, colour: string, width = 0.24) => (
    <mesh key={y} position={[-0.75, y, -0.2]}>
      <boxGeometry args={[width, 0.006, 0.006]} />
      <meshBasicMaterial color={colour} />
    </mesh>
  );
  return (
    <group>
      <gridHelper args={[6, 24, '#5b6472', '#a9b0bb']} />
      <arrowHelper args={[arrow.dir, arrow.origin, 0.7, '#2563eb', 0.12, 0.07]} />
      <mesh position={[-0.75, 0.9, -0.2]}>
        <boxGeometry args={[0.012, 1.8, 0.012]} />
        <meshBasicMaterial color="#4b5563" />
      </mesh>
      {tick(SPEC.height, '#ea580c', 0.5)}
      {tick(SPEC.height - SPEC.heightTolerance, '#fdba74')}
      {tick(SPEC.height + SPEC.heightTolerance, '#fdba74')}
      {[0.5, 1, 1.5].map((y) => tick(y, '#4b5563', 0.1))}
    </group>
  );
}

class LoadBoundary extends Component<{ children: ReactNode; onError: (message: string) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error instanceof Error ? error.message : String(error));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const m = (v: number) => `${v.toFixed(3)} m`;
const within = (ok: boolean) => (ok ? 'within' : 'exceeds');

function fileSize(): number | null {
  const entry = performance.getEntriesByName(new URL(grcUrl, location.href).href)[0] as PerformanceResourceTiming | undefined;
  return entry && entry.decodedBodySize > 0 ? entry.decodedBodySize : null;
}

export function CharacterPreview() {
  const webgl = useMemo(() => canUseWebGL(), []);
  const reducedMotion = useMemo(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const [model, setModel] = useState<LoadedModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(null);
  const [paused, setPaused] = useState(reducedMotion);
  const [pose, setPose] = useState<{ label: string; m: PoseMeasurement } | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [showStray, setShowStray] = useState(false);
  const onReady = useCallback((next: LoadedModel | null) => setModel(next), []);

  useEffect(() => {
    for (const s of model?.stray ?? []) s.object.visible = showStray;
  }, [model, showStray]);

  const measure = useCallback(
    (label: string) => {
      if (model) setPose({ label, m: measurePose(model.root) });
    },
    [model],
  );

  const play = useCallback(
    (id: PreviewClipId) => {
      if (!model || !model.player.play(id)) return;
      model.player.update(0); // apply frame 0 now, so the measurement below is of this clip
      setPose({ label: `${PREVIEW_CLIPS.find((c) => c.id === id)!.label}, first frame`, m: measurePose(model.root) });
      setStatus({ id, state: paused ? 'paused' : 'playing' });
    },
    [model, paused],
  );

  // Start on Idle once loaded (held on its first frame when reduced motion is requested).
  useEffect(() => {
    if (!model) return;
    setBytes(fileSize());
    const off = model.player.onFinished((id) => setStatus({ id, state: 'finished' }));
    model.player.setPaused(reducedMotion);
    if (model.player.play('idle')) {
      model.player.update(0);
      setPose({ label: 'Idle, first frame', m: measurePose(model.root) });
      setStatus({ id: 'idle', state: reducedMotion ? 'paused' : 'playing' });
    }
    return off;
  }, [model, reducedMotion]);

  const togglePause = () => {
    if (!model) return;
    const next = !paused;
    model.player.setPaused(next);
    setPaused(next);
    setStatus((s) => (s && s.state !== 'finished' ? { ...s, state: next ? 'paused' : 'playing' } : s));
  };

  const statusText = (() => {
    if (error) return `Could not load ${ASSET_NAME}: ${error}`;
    if (!model) return `Loading ${ASSET_NAME}…`;
    if (!status) return 'Choose an animation.';
    const spec = PREVIEW_CLIPS.find((c) => c.id === status.id)!;
    if (status.state === 'finished') return `${spec.label} finished, holding its last frame.`;
    if (status.state === 'paused') return `${spec.label} paused.`;
    return `Playing ${spec.label}${spec.loop ? ' (loops)' : ' (plays once)'}.`;
  })();

  const s = model?.stats;
  const mixamo = model?.boneNames.some((n) => n.toLowerCase().startsWith('mixamorig')) ?? false;

  return (
    <div className="cp">
      <div className="cp-stage" role="img" aria-label={`3D preview of the ${ASSET_NAME} character on a neutral background`}>
        {webgl ? (
          <Canvas dpr={[1, 2]} camera={{ position: [2.8, 1.6, 4.6], fov: 35, near: 0.05, far: 100 }} gl={{ antialias: true }}>
            <color attach="background" args={['#dfe3e8']} />
            <hemisphereLight args={['#ffffff', '#8d95a1', 1.4]} />
            <directionalLight position={[3, 5, 4]} intensity={2} />
            <directionalLight position={[-3, 2.5, -3]} intensity={0.6} />
            <ReferenceMarks />
            <LoadBoundary onError={setError}>
              <Suspense fallback={null}>
                <PreviewModel onReady={onReady} />
              </Suspense>
            </LoadBoundary>
            <OrbitControls makeDefault target={[0, 0.95, 0.6]} enableDamping minDistance={0.8} maxDistance={12} />
          </Canvas>
        ) : (
          <p className="cp-note">WebGL is not available in this browser, so the 3D preview cannot be shown.</p>
        )}
      </div>

      <aside className="cp-panel" aria-label="Preview controls">
        <h1>{ASSET_ID} character preview</h1>
        <p className="cp-note">
          Preview only. The city&apos;s avatars, NPCs and crowds are unchanged. The model is shown exactly as exported (no scale, rotation or offset).
        </p>

        <section aria-labelledby="cp-anim">
          <h2 id="cp-anim">Animations</h2>
          <div className="cp-clips">
            {PREVIEW_CLIPS.map((spec) => {
              const entry = model?.player.resolution.resolved[spec.id];
              return (
                <button key={spec.id} type="button" aria-pressed={status?.id === spec.id} disabled={!entry} onClick={() => play(spec.id)}>
                  <span className="cp-clip-label">{spec.label}</span>
                  <span className="cp-clip-meta">
                    {entry ? `“${entry.clip.name}” · ${entry.clip.duration.toFixed(2)} s · ${spec.loop ? 'loops' : 'plays once'}` : model ? 'not in file' : '…'}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="cp-row">
            <button type="button" onClick={togglePause} disabled={!model}>
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" onClick={() => status && play(status.id)} disabled={!model || !status}>
              Replay from start
            </button>
          </div>
          <p className="cp-status" role="status" aria-live="polite">
            {statusText}
          </p>
          {model && model.player.resolution.unused.length ? (
            <p className="cp-note">
              Other clips in the file (not used): {model.player.resolution.unused.join(', ')}.
              {model.player.resolution.unused.some(isDuplicateClipName) ? ' Names ending in .001 look like leftover Blender duplicates.' : ''}
            </p>
          ) : null}
        </section>

        {model && model.stray.length ? (
          <section aria-labelledby="cp-stray">
            <h2 id="cp-stray">Extra objects in the file</h2>
            <ul className="cp-list">
              {model.stray.map((s) => (
                <li key={s.object.uuid}>
                  “{s.name}”: a static, unskinned mesh ({s.triangles.toLocaleString('en-GB')} triangles) that does not follow the animations
                </li>
              ))}
            </ul>
            <label className="cp-check">
              <input type="checkbox" checked={showStray} onChange={(e) => setShowStray(e.target.checked)} /> Show {model.stray.length === 1 ? 'it' : 'them'} (hidden by default, excluded from the
              measurements)
            </label>
          </section>
        ) : null}

        <section aria-labelledby="cp-dim">
          <h2 id="cp-dim">Dimensions and orientation</h2>
          {pose ? (
            <>
              <p className="cp-note">Measured on the skinned mesh ({pose.label}).</p>
              <dl className="cp-dl">
                <dt>Overall height (hair included)</dt>
                <dd>{m(pose.m.height)}</dd>
                <dt>Lowest point (soles)</dt>
                <dd>
                  {m(pose.m.minY)} {Math.abs(pose.m.minY) <= 0.005 ? '(on the ground)' : pose.m.minY < 0 ? '(below the ground)' : '(above the ground)'}
                </dd>
                <dt>Highest point</dt>
                <dd>{m(pose.m.maxY)}</dd>
                <dt>Width × depth</dt>
                <dd>
                  {m(pose.m.width)} × {m(pose.m.depth)}
                </dd>
                <dt>Facing (toes point along)</dt>
                <dd>{pose.m.forward === '+Z' ? '+Z (Blender −Y), as specified' : `${pose.m.forward} (specification: +Z)`}</dd>
              </dl>
            </>
          ) : (
            <p className="cp-note">Available once the model has loaded.</p>
          )}
          <button type="button" onClick={() => measure('current frame')} disabled={!model}>
            Measure current frame
          </button>
          <p className="cp-note">
            Specification: skull top {SPEC.height.toFixed(2)} ± {SPEC.heightTolerance} m without hair (orange marks on the pole), soles at 0, facing +Z. Grid cells are 0.25 m; the blue arrow is +Z.
          </p>
        </section>

        {model ? (
          <section aria-labelledby="cp-root">
            <h2 id="cp-root">Root motion (hips travel, first → last frame)</h2>
            <ul className="cp-list">
              {model.travel.map((t) => (
                <li key={t.id}>
                  “{t.clipName}”: {m(t.travel)} {t.travel > 0.05 ? '— moves the body; the specification asks for in-place clips' : '(in place)'}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {s ? (
          <section aria-labelledby="cp-cost">
            <h2 id="cp-cost">Cost against the specification (§9), whole file</h2>
            <dl className="cp-dl">
              <dt>Triangles</dt>
              <dd>
                {s.triangles.toLocaleString('en-GB')} ({within(s.triangles <= SPEC.lod1Triangles)} LOD1 ≤ {SPEC.lod1Triangles.toLocaleString('en-GB')})
              </dd>
              <dt>Draw primitives</dt>
              <dd>
                {s.primitives} ({within(s.primitives <= SPEC.maxPrimitives)} ≤ {SPEC.maxPrimitives})
              </dd>
              <dt>Materials / textures</dt>
              <dd>
                {s.materials} / {s.textures}, largest {s.maxTextureSize}² ({within(s.maxTextureSize <= SPEC.maxTexture)} {SPEC.maxTexture}²)
              </dd>
              <dt>Bones</dt>
              <dd>
                {s.bones}
                {mixamo ? ' (Mixamo names; specification §5.2 uses canonical names)' : ''}
              </dd>
              <dt>File size</dt>
              <dd>{bytes ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : 'not reported by the browser'}</dd>
            </dl>
          </section>
        ) : null}
      </aside>
    </div>
  );
}
