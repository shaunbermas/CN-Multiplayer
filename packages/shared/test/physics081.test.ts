// Decision 081 (owner, 17 Dec 2026: "fix more the physics ... collision, bumping ... on obstacles"): sub-stepped wall
// collision, knock-backs that never pass through a wall, and crowds that settle without overlaps.
import { describe, expect, it } from 'vitest';
import { COLLISION, MOVEMENT, SIM_DT, pushOutOfWalls, resolvePlayerContacts, step, sweepThroughWalls, type Rect } from '../src/index.ts';

const box = (id: string, minX: number, maxX: number, minZ: number, maxZ: number): Rect => ({ id, minX, maxX, minZ, maxZ });
const r = MOVEMENT.capsuleRadius;
const inside = (x: number, z: number, w: Rect) => x > w.minX - r + 1e-6 && x < w.maxX + r - 1e-6 && z > w.minZ - r + 1e-6 && z < w.maxZ + r - 1e-6
  && Math.hypot(x - Math.max(w.minX, Math.min(x, w.maxX)), z - Math.max(w.minZ, Math.min(z, w.maxZ))) < r - 1e-6;

describe('decision 081 physics', () => {
  it('a knock-back stops at a barricade instead of throwing the player through it', () => {
    const wall = box('B', -5, 5, -1.2, 0); // 1.2 m deep, like a jersey barrier
    const [x, z] = sweepThroughWalls(0, 0.5, 0, -1.4, [wall]);
    expect(z).toBeGreaterThanOrEqual(wall.maxZ + r - 1e-6); // still on the near side
    expect(x).toBeCloseTo(0);
    // the old straight jump would have landed past the middle and come out on the far side
    const [, zOld] = pushOutOfWalls(0, 0.5 - 1.4, [wall]);
    expect(zOld).toBeLessThan(wall.minZ);
  });

  it('walking into the corner between two overlapping barricade pieces never leaves the capsule inside either', () => {
    const walls = [box('A', -4, 0.05, -1, 0), box('B', -0.05, 4, -1.4, -0.3)];
    let s = { x: 0, z: 2, vx: 0, vz: 0 };
    for (let i = 0; i < 120; i++) {
      s = step(s, { mx: 0.2, mz: -1 }, SIM_DT, walls);
      for (const w of walls) expect(inside(s.x, s.z, w)).toBe(false);
    }
  });

  it('a crowd pushed together settles with no overlaps after one resolve', () => {
    const bodies = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, x: (i % 4) * 0.2, z: Math.floor(i / 4) * 0.2, vx: 0, vz: 0, downUntil: 0, immuneUntil: 0 }));
    let worst = 0;
    for (let k = 0; k < 6; k++) resolvePlayerContacts(bodies, 0, []);
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      worst = Math.max(worst, COLLISION.contactDist - Math.hypot(bodies[i].x - bodies[j].x, bodies[i].z - bodies[j].z));
    }
    expect(worst).toBeLessThan(0.08);
  });
});
