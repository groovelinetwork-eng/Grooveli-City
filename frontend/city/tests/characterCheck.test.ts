// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { boneKey, checkCharacter, type CharacterCheckResult } from '../scripts/check-character.mjs';

/** G06.3D: the read-only asset check (scripts/check-character.mjs) on the real character files. */
const asset = (name: string) => fileURLToPath(new URL(`../assets/${name}`, import.meta.url));
const load = (name: string) => new Uint8Array(readFileSync(asset(name)));
const sidecar = (name: string) => JSON.parse(readFileSync(asset(name.replace(/\.glb$/, '.provenance.json')), 'utf8')) as Record<string, unknown>;
const status = (r: CharacterCheckResult, id: string) => r.checks.find((c) => c.id === id)?.status;
const hasGrc002 = existsSync(asset('GRC-002.glb'));

describe('check-character on GRC-001 (the live pilot player)', () => {
  it('measures the file the way the runtime profile does', async () => {
    const r = await checkCharacter(load('GRC-001.glb'), { name: 'GRC-001.glb', provenance: sidecar('GRC-001.glb') });
    expect(r.metrics.triangles).toBe(7991);
    expect(r.metrics.primitives).toBe(1);
    expect(r.metrics.joints).toBe(33);
    expect(r.metrics.naming).toBe('mixamo-plain');
    expect(r.metrics.clips?.map((c) => c.name)).toEqual(['idle', 'start-walk', 'stop-walking', 'walking']);
    // grc001.ts uses walkRefSpeed 1.371 and GRC001_GROUND_OFFSET 0.016, measured the same way.
    expect(r.metrics.clips?.find((c) => c.name === 'walking')?.referenceSpeed).toBeCloseTo(1.371, 2);
    expect(r.metrics.soles).toBeCloseTo(-0.016, 3);
  });

  it('passes the player budget, fails the NPC budget, and reports the known deviations', async () => {
    const player = await checkCharacter(load('GRC-001.glb'), { provenance: sidecar('GRC-001.glb') });
    expect(status(player, 'triangles')).toBe('pass');
    expect(status(player, 'facing')).toBe('pass');
    expect(status(player, 'in-place:walking')).toBe('pass');
    expect(status(player, 'loop:walking')).toBe('pass');
    expect(status(player, 'in-place:stop-walking')).toBe('warn'); // weight shift, not root motion
    expect(status(player, 'ground')).toBe('fail'); // 1.6 cm below; corrected at runtime
    expect(status(player, 'provenance')).toBe('warn'); // record exists, owner fields missing
    const npc = await checkCharacter(load('GRC-001.glb'), { role: 'npc' });
    expect(status(npc, 'triangles')).toBe('fail');
    expect(status(npc, 'provenance')).toBe('fail');
  });

  it('rejects a provenance record written for a different file', async () => {
    const r = await checkCharacter(load('GRC-001.glb'), { provenance: { ...sidecar('GRC-001.glb'), sha256: '0'.repeat(64) } });
    expect(status(r, 'provenance-hash')).toBe('fail');
  });
});

describe.skipIf(!hasGrc002)('check-character on GRC-002 (evaluation file)', () => {
  it('flags the budget, texture, naming and root-motion gaps', async () => {
    const r = await checkCharacter(load('GRC-002.glb'), { role: 'npc', provenance: sidecar('GRC-002.glb') });
    expect(r.metrics.triangles).toBe(57660);
    expect(r.metrics.joints).toBe(41);
    expect(status(r, 'triangles')).toBe('fail');
    expect(status(r, 'texture-size')).toBe('fail');
    expect(status(r, 'bone-names')).toBe('fail');
    expect(status(r, 'in-place:startwalk')).toBe('fail');
    expect(r.metrics.clips?.find((c) => c.name === 'startwalk')?.hipsTravel).toBeCloseTo(1.43, 2);
    expect(status(r, 'in-place:walking')).toBe('pass');
    expect(status(r, 'ground')).toBe('pass');
    expect(status(r, 'facing')).toBe('pass');
  });
});

describe('check-character helpers', () => {
  it('normalises bone names from common rigging tools', () => {
    expect(boneKey('mixamorig:LeftFoot')).toBe('leftfoot');
    expect(boneKey('CC_Base_Hips')).toBe('hips');
    expect(boneKey('leftFoot')).toBe('leftfoot');
  });

  it('refuses a file that is not a GLB', async () => {
    await expect(checkCharacter(new TextEncoder().encode('not a model at all'))).rejects.toThrow(/not a GLB/);
  });
});
