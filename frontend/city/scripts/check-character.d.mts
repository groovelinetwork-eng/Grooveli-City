// Types for check-character.mjs (used by tests/characterCheck.test.ts).
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info';
export interface CharacterCheck {
  id: string;
  status: CheckStatus;
  message: string;
}
export interface ClipMetrics {
  name: string;
  duration: number;
  frames: number;
  hipsTravel?: number;
  loopSeam?: number;
  referenceSpeed?: number;
}
export interface CharacterMetrics {
  file: string;
  bytes: number;
  sha256: string;
  role: 'player' | 'npc';
  scenes: number;
  triangles: number;
  primitives: number;
  materials: string[];
  textures: { name: string; mime: string; width: number; height: number; bytes: number }[];
  gpuTextureMB: number;
  joints?: number;
  naming?: 'canonical' | 'mixamo-plain' | 'mixamo-prefixed' | 'other';
  height?: number;
  soles?: number;
  clips?: ClipMetrics[];
}
export interface CharacterCheckResult {
  metrics: CharacterMetrics;
  checks: CharacterCheck[];
  summary: Record<CheckStatus, number>;
}
export declare const SPEC: {
  triangles: { player: number; npc: number };
  crowdTriangles: [number, number];
  maxPrimitives: number;
  maxTexture: number;
  maxJoints: number;
  soleTolerance: number;
  heightWithHair: [number, number];
  inPlaceDrift: number;
  rootMotion: number;
  transitionRootMotion: number;
  loopSeam: number;
  fps: number;
  runSpeed: [number, number];
};
export declare const SPEC_CLIPS: string[];
export declare const PROVENANCE_REQUIRED: string[];
export declare function boneKey(name: string | undefined): string;
export declare function checkCharacter(
  bytes: Uint8Array,
  options?: { role?: 'player' | 'npc'; name?: string; provenance?: unknown },
): Promise<CharacterCheckResult>;
