import grcUrl from '../../../assets/GRC-001.glb?url';
import type { LocomotionProfile, SoleContact } from './locomotion';

/**
 * GRC-001, the pilot player character (burgundy blazer). One skinned mesh,
 * 7,991 triangles, three 1024² textures, 33 bones, four in-place clips.
 * Faces +Z and stands at real scale (1 unit = 1 m, ≈ 1.87 m with hair); the
 * caller applies the scene's person scale, as it does for the procedural Avatar.
 *
 * The figures below were measured from the delivered file (2026-12-16) by
 * sampling the skeleton at 30 fps and following the planted (lower) foot.
 */
export const GRC001_URL = grcUrl;

/** The soles sit 1.6 cm below the origin in every clip; lift the model so they meet the ground. */
export const GRC001_GROUND_OFFSET = 0.016;

/**
 * Foot-contact clamp: the 206 vertices within 3 cm of the bottom of the shoes (heels on the foot bones, toes on the
 * toe bones). Cross-fades between clips briefly dipped a heel or toe 3–5 cm below the ground; the model is lifted
 * by exactly that amount instead, and only then.
 */
export const GRC001_SOLES: SoleContact = { joints: ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase', 'LeftToe_End', 'RightToe_End'], band: 0.03 };

export const GRC001_PROFILE: LocomotionProfile = {
  clips: { idle: 'idle', start: 'start-walk', walk: 'walking', stop: 'stop-walking' },
  // walking: 32 frames (1.067 s), the planted foot covers 1.463 m per loop → 1.371 m/s.
  walkRefSpeed: 1.371,
  // start-walk (2.967 s, 1.867 m in total) shifts weight for its first 0.4 s (≈ 0.015 m of footwork);
  // the remaining 2.567 s cover ≈ 1.85 m → 0.72 m/s. Played from there, rate-matched to the real speed.
  start: { from: 0.4, refSpeed: 0.72 },
  // stop-walking (3.033 s, 1.051 m in total): only 0.033 m of stepping remains after 1.6 s. The game
  // stops the player at once, so playing the earlier steps would slide the feet forward by up to 1 m.
  stop: { from: 1.6, timeScale: 1 },
  fade: 0.18,
  stopGrace: 0.08,
  startAbort: 0.25,
  minTimeScale: 0.5,
  // City: 7 world units/s at person scale 1.45 ≈ 4.83 m/s → walk ×3.5, start ×6.7. Interiors: 2.8 m/s → ×2.0.
  maxTimeScale: 8,
  // Enter walking at the matching stride, and stop-walking inside 1.5–2.1 s (≤ 0.07 m of stepping left there)
  // at the matching foot position. Matching uses both ankles and toe bases relative to the hips.
  match: {
    reference: 'Hips',
    bones: ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'],
    windows: { walk: [0, 1.0667], stop: [1.5, 2.1] },
  },
};
