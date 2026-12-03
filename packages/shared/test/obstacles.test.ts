// Stage 1.5 obstacle twist (Prompt 05): fairness, clearance, safety on red, and authoritative collision.
import { describe, expect, it } from 'vitest';
import {
  MOVEMENT, SIM_DT, STAGE01_OBSTACLES, buildSchedule, gateRect, getStage, greenTime, obstacleWalls, resolveHazards, resolveObstacles, step, type Rect, PUNCH, gloveX, puncherExtension,
} from '../src/index.ts';

const geo = getStage('STAGE_01_RED_LIGHT').geometry;
const o = resolveObstacles(geo);
const overlaps = (a: Rect, b: Rect) => a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
const rows = () => {
  const byRow = new Map<number, Rect[]>();
  for (const r of o.barricades) { if (!byRow.has(r.row)) byRow.set(r.row, []); byRow.get(r.row)!.push(r); }
  return [...byRow.entries()].sort((a, b) => a[0] - b[0]);
};
/** Gaps of a row along X (the pieces' x-extents, whatever their z). */
const gapsOf = (rs: Rect[]) => {
  const b = geo.bounds!;
  const sorted = [...rs].sort((a, c) => a.minX - c.minX);
  const gaps: [number, number][] = [];
  let x = b.minX;
  for (const r of sorted) { if (r.minX - x > 0.01) gaps.push([x, r.minX]); x = Math.max(x, r.maxX); }
  if (b.maxX - x > 0.01) gaps.push([x, b.maxX]);
  return gaps;
};

describe('obstacle twist layout', () => {
  it('dresses pieces in varied kits, with containers only against a fence', () => {
    const b = geo.bounds!;
    expect(new Set(o.barricades.map((r) => r.kit)).size).toBeGreaterThanOrEqual(6);
    for (const r of o.barricades) if (r.kit === 'container') expect(r.minX <= b.minX + 0.01 || r.maxX >= b.maxX - 0.01).toBe(true);
  });

  it('builds four barricade rows between the start and finish lines, inside the fence', () => {
    const b = geo.bounds!;
    expect(rows()).toHaveLength(STAGE01_OBSTACLES.barricade.rows.length);
    for (const r of o.barricades) {
      expect(r.minX).toBeGreaterThanOrEqual(b.minX - 1e-6);
      expect(r.maxX).toBeLessThanOrEqual(b.maxX + 1e-6);
      expect(r.maxZ).toBeLessThan(geo.startZ);
      expect(r.minZ).toBeGreaterThan(geo.finishZ);
    }
  });

  it('never covers a spawn, the finish line, the safe zone or an existing wall', () => {
    const cap = MOVEMENT.capsuleRadius;
    for (const r of o.barricades) {
      for (const s of geo.spawns) expect(overlaps(r, { id: 's', minX: s.x - cap, maxX: s.x + cap, minZ: s.z - cap, maxZ: s.z + cap })).toBe(false);
      if (geo.finish) expect(overlaps(r, geo.finish)).toBe(false);
      if (geo.safe) expect(overlaps(r, geo.safe)).toBe(false);
      for (const w of geo.walls) expect(overlaps(r, w)).toBe(false);
    }
  });

  it('looks like real clutter (decision 057): rows are untidy, staggered and no longer mirror images', () => {
    const cx = o.gate.centreX;
    let asymmetric = 0, staggered = 0;
    for (const [, rs] of rows()) {
      const spans = rs.map((r) => +(r.minX - cx).toFixed(2)).sort((a, b) => a - b);
      const mirrored = rs.map((r) => +(cx - r.maxX).toFixed(2)).sort((a, b) => a - b);
      if (JSON.stringify(spans) !== JSON.stringify(mirrored)) asymmetric++;
      const zs = rs.map((r) => (r.minZ + r.maxZ) / 2);
      if (Math.max(...zs) - Math.min(...zs) > 0.5) staggered++;
      // staggered pieces still touch end to end: nobody slips between two pieces of a row
      const sorted = [...rs].sort((a, b) => a.minX - b.minX);
      for (let i = 1; i < sorted.length; i++) {
        const A = sorted[i - 1], B = sorted[i];
        if (B.minX - A.maxX >= 1) continue; // a real gap
        expect(B.minX).toBeLessThanOrEqual(A.maxX + 1e-6);                         // overlap along the row
        expect(Math.min(A.maxZ, B.maxZ) - Math.max(A.minZ, B.minZ)).toBeGreaterThan(0.1); // and along the course
      }
    }
    expect(asymmetric).toBe(rows().length);
    expect(staggered).toBeGreaterThanOrEqual(rows().length - 1);
  });

  it('keeps every gap at least 6 m wide (over 8 capsules abreast), with no sliver at the fence, and every lane within 10 m of a gap', () => {
    const b = geo.bounds!;
    expect(6 / (2 * MOVEMENT.capsuleRadius)).toBeGreaterThan(8);
    for (const [, rs] of rows()) {
      const gaps = gapsOf(rs);
      for (const [g0, g1] of gaps) expect(g1 - g0).toBeGreaterThanOrEqual(6 - 1e-6);
      for (let lane = b.minX + 0.5; lane < b.maxX - 0.5; lane += 0.5) {
        const nearest = Math.min(...gaps.map(([g0, g1]) => Math.max(0, g0 - lane, lane - g1) + 0));
        expect(nearest).toBeLessThanOrEqual(10);
      }
    }
  });
});

describe('sliding gate', () => {
  const sched = buildSchedule(12345, 120);
  it('only moves while the light is green or warning: frozen for the whole red light', () => {
    for (const s of sched.filter((x) => x.signal === 'red')) {
      const a = gateRect(o, greenTime(sched, s.start + 1e-3));
      const z = gateRect(o, greenTime(sched, s.end - 1e-3));
      expect(z.minX).toBeCloseTo(a.minX, 9);
    }
    const g = sched.find((x) => x.signal === 'green')!;
    expect(gateRect(o, greenTime(sched, g.end - 0.5)).minX).not.toBeCloseTo(gateRect(o, greenTime(sched, g.start + 0.5)).minX, 3);
  });

  it('stays inside the fence margin over a whole round', () => {
    const b = geo.bounds!;
    for (let t = 0; t < 120; t += 0.1) {
      const r = gateRect(o, greenTime(sched, t));
      expect(r.minX).toBeGreaterThanOrEqual(b.minX + STAGE01_OBSTACLES.fenceMargin - 1e-6);
      expect(r.maxX).toBeLessThanOrEqual(b.maxX - STAGE01_OBSTACLES.fenceMargin + 1e-6);
    }
  });
});

describe('collision (the same step the server runs)', () => {
  it('stops a player who walks straight into a barricade', () => {
    const blocked = o.barricades.find((r) => r.minX < o.gate.centreX && r.maxX > o.gate.centreX)!; // a row with the centre closed
    let s = { x: o.gate.centreX, z: blocked.maxZ + 3, vx: 0, vz: 0 };
    const walls = [...geo.walls, ...obstacleWalls(o, 0)];
    for (let i = 0; i < 90; i++) s = step(s, { mx: 0, mz: -1 }, SIM_DT, walls);
    expect(s.z).toBeGreaterThanOrEqual(blocked.maxZ + MOVEMENT.capsuleRadius - 1e-6);
    expect(Math.abs(s.vz)).toBeLessThan(0.01);
  });

  it('lets a player through a gap', () => {
    const blocked = o.barricades.find((r) => r.minX < o.gate.centreX && r.maxX > o.gate.centreX)!;
    const rs = o.barricades.filter((r) => r.row === blocked.row);
    const rowZ = Math.min(...rs.map((r) => r.minZ));
    const [g0, g1] = gapsOf(rs).sort((a, b) => Math.abs((a[0] + a[1]) / 2 - blocked.maxX) - Math.abs((b[0] + b[1]) / 2 - blocked.maxX))[0];
    let s = { x: (g0 + g1) / 2, z: Math.max(...rs.map((r) => r.maxZ)) + 3, vx: 0, vz: 0 };
    const walls = [...geo.walls, ...obstacleWalls(o, 0)];
    for (let i = 0; i < 90; i++) s = step(s, { mx: 0, mz: -1 }, SIM_DT, walls);
    expect(s.z).toBeLessThan(rowZ - 1);
  });
});

// Decision 056 (owner, 2 Dec 2026): knock-down hazards. They move on green time only and knock players over like a
// collision (never an elimination, never during red).
describe('knock-down hazards (decision 056)', () => {
  const body = (x: number, z: number) => ({ id: 'p', x, z, vx: 0, vz: 0, downUntil: 0, immuneUntil: 0 });
  const walls = () => [...geo.walls, ...obstacleWalls(o, 0)];

  it('has three sweepers and four hammers, spread unevenly across the course (decision 057)', () => {
    const b = geo.bounds!;
    expect(o.sweepers).toHaveLength(3);
    expect(o.hammers).toHaveLength(4);
    for (const h of [...o.sweepers, ...o.hammers]) { expect(h.x).toBeGreaterThan(b.minX); expect(h.x).toBeLessThan(b.maxX); }
    expect(new Set(o.sweepers.map((s) => s.z.toFixed(2))).size).toBe(3); // not in one tidy line
    const xs = o.hammers.map((h) => h.x).sort((a, c) => a - c);
    const steps = xs.slice(1).map((x, i) => +(x - xs[i]).toFixed(2));
    expect(new Set(steps).size).toBeGreaterThan(1); // not evenly spaced
  });

  it('a sweeper arm knocks down a player it passes and throws them clear', () => {
    const s = o.sweepers[1];
    // find a green time where the arm points at (s.x + 4, s.z)
    const gt = ((0 - s.phase) / s.dir) * s.period / (2 * Math.PI);
    const t = ((gt % s.period) + s.period) % s.period;
    const p = body(s.x + 4, s.z);
    const hits = resolveHazards(o, t - 0.01, t, [p], 10, walls());
    expect(hits).toEqual([expect.objectContaining({ id: 'p', kind: 'sweeper' })]);
    expect(p.downUntil).toBeGreaterThan(10);
    expect(p.immuneUntil).toBeGreaterThan(p.downUntil);
    expect(Math.hypot(p.x - (s.x + 4), p.z - s.z)).toBeGreaterThan(1);
  });

  it('a hammer knocks down a player it swings into', () => {
    const h = o.hammers[0];
    const p = body(h.x, h.z);
    const hits = resolveHazards(o, 0, 0.02, [p], 5, walls());
    expect(hits.map((x) => x.kind)).toEqual(['hammer']);
  });

  it('nothing happens when green time does not advance (red light, lobby) or to a player already down or immune', () => {
    const h = o.hammers[0];
    expect(resolveHazards(o, 3, 3, [body(h.x, h.z)], 5, walls())).toEqual([]);
    const down = { ...body(h.x, h.z), downUntil: 6 };
    const immune = { ...body(h.x, h.z), immuneUntil: 6 };
    expect(resolveHazards(o, 0, 0.02, [down, immune], 5, walls())).toEqual([]);
  });

  it('the sweeper posts are solid and nobody is thrown into a wall', () => {
    const s = o.sweepers[0];
    let st = { x: s.x, z: s.z + 2, vx: 0, vz: 0 };
    for (let i = 0; i < 60; i++) st = step(st, { mx: 0, mz: -1 }, SIM_DT, walls());
    expect(st.z).toBeGreaterThan(s.z + 0.4);
    for (let gt = 0.05; gt < 9; gt += 0.05) {
      for (const x of [-25, -12, 0, 12, 25]) {
        const p = body(x, s.z + 0.5);
        if (resolveHazards(o, gt - 0.05, gt, [p], 1, walls()).length) {
          expect(walls().every((w) => !(p.x > w.minX && p.x < w.maxX && p.z > w.minZ && p.z < w.maxZ))).toBe(true);
        }
      }
    }
  });
});

// Decision 058 (owner, 3 Dec 2026): a different kind of obstacle, boxing-glove punchers in place of one barricade row.
describe('boxing-glove punchers (decision 058)', () => {
  const walls = () => [...geo.walls, ...obstacleWalls(o, 0)];
  const body = (x: number, z: number) => ({ id: 'p', x, z, vx: 0, vz: 0, downUntil: 0, immuneUntil: 0 });
  /** Green time (s) at cycle fraction u for puncher q. */
  const at = (q: (typeof o.punchers)[number], u: number) => (((u - q.phase) % 1 + 1) % 1) * q.period;

  it('five punchers replace a barricade row, at untidy positions, each with its own timing', () => {
    expect(o.punchers).toHaveLength(5);
    expect(STAGE01_OBSTACLES.barricade.rows).toHaveLength(6);
    expect(new Set(o.punchers.map((q) => q.z.toFixed(2))).size).toBe(5);
    expect(new Set(o.punchers.map((q) => q.phase)).size).toBe(5);
    expect(new Set(o.punchers.map((q) => q.dir)).size).toBe(2);
  });

  it('winds up (the tell), punches out to full reach, then springs home', () => {
    const q = o.punchers[0];
    expect(puncherExtension(q, at(q, 0.3))).toBe(0);
    expect(puncherExtension(q, at(q, 0.68))).toBeLessThan(0);
    expect(puncherExtension(q, at(q, 0.85))).toBeCloseTo(1, 5);
    expect(puncherExtension(q, at(q, 0.95))).toBeLessThan(1);
    expect(Math.abs(gloveX(q, at(q, 0.85)) - q.x)).toBeGreaterThan(q.reach);
  });

  it('a punching glove knocks down a player in its path and throws them its way', () => {
    const q = o.punchers[2];
    const t1 = at(q, 0.76), x = q.x + q.dir * 2;
    const p = body(x, q.z);
    const hits = resolveHazards(o, t1 - 0.02, t1, [p], 4, walls());
    expect(hits.map((h) => h.kind)).toEqual(['puncher']);
    expect(Math.sign(p.x - x)).toBe(q.dir);
  });

  it('does not hit while resting, winding up or springing home, nor beside its line', () => {
    const q = o.punchers[2];
    const x = q.x + q.dir * 2;
    for (const u of [0.3, 0.65, 0.95]) expect(resolveHazards(o, at(q, u) - 0.02, at(q, u), [body(x, q.z)], 4, walls())).toEqual([]);
    expect(resolveHazards(o, at(q, 0.76) - 0.02, at(q, 0.76), [body(x, q.z + PUNCH.glove + 1.2)], 4, walls())).toEqual([]);
  });

  it('the posts are solid', () => {
    const q = o.punchers[1];
    let st = { x: q.x, z: q.z + 2, vx: 0, vz: 0 };
    for (let i = 0; i < 60; i++) st = step(st, { mx: 0, mz: -1 }, SIM_DT, walls());
    expect(st.z).toBeGreaterThan(q.z + 0.3);
  });
});
