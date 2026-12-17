// Stage 1.5 (Prompt 05): the Stage 01 obstacles (always on since decision 031; first the optional "twist"). Shared by the server (authority) and the
// client (prediction and visuals), so collision is identical on both. The core rule is unchanged: green you
// may move, red you must stop; detection and elimination stay in the round engine.
//
// Two obstacle types (docs/stage15/P05_OBSTACLES_SPEC.md):
//  - Offset barricade rows: low concrete barriers across the course with open gaps. Each row is mirror-
//    symmetric about the course centre line, and rows alternate between two gap patterns, so every lane has
//    the same detour length (no lane advantage) and gaps are wide enough for a crowd.
//  - A sliding gate: a steel panel that slides across the course ONLY while the light is green or warning.
//    Its position is a pure function of the green time since GO (from the seeded schedule), so it is frozen
//    for the whole red light: it can never push a player during red, and never causes an elimination.
//
// The layout is expressed relative to the approved course (start line, finish line, fence width from the
// stage metadata), not as new absolute coordinates. Always active, in the lobby too (owner, 22 Nov 2026; decision 031).
// Only test rooms (CN_TEST=1) may switch them off, for the straight-line walk-timing and rollback tests.
import { COLLISION, MOVEMENT } from './constants.ts';
import { sweepThroughWalls } from './movement.ts';
import { rng, type SignalSegment } from './round.ts';
import type { Rect, StageGeometry } from './stage.ts';

export interface BarricadeRowSpec {
  /** Position along the course: 0 = start line, 1 = finish line. */
  at: number;
  /** Gap centres as a fraction of the half-width (-1 = left fence, 1 = right fence). Mirror-symmetric. */
  gaps: number[];
}

export interface ObstacleLayoutSpec {
  id: string;
  barricade: { depth: number; height: number; gapWidth: number; rows: BarricadeRowSpec[] };
  gate: { at: number; width: number; depth: number; height: number; travel: number; period: number };
  /**
   * Knock-down hazards (decision 056, owner 2 Dec 2026: "add more obstacles that can knock back and distract
   * players"). Like the gate they move on green time only, so they are frozen during red and never push anyone then.
   *  - sweepers: low padded arms spinning round a post (x = fraction of the half-width; spin alternates)
   *  - hammers: padded wrecking bags swinging across the course from an overhead gantry (mirror-symmetric pairs)
   */
  sweepers: { at: number; xs: number[]; dz: number[]; radius: number; period: number };
  hammers: { at: number; xs: number[]; amplitude: number; period: number; radius: number };
  /**
   * Decision 058 (owner, 3 Dec 2026: "replace 1 more object with an obstacle ... different besides the one
   * implemented"): spring-loaded boxing-glove punchers on posts, in place of the old barricade row at 0.72. Each glove
   * pulls back (the tell), then punches sideways across the course and springs home, on green time only. Posts sit at
   * untidy positions (x = fraction of the half-width, dz = m along the course); each punches its own way and timing.
   */
  punchers: { at: number; xs: number[]; dz: number[]; dirs: (1 | -1)[]; phases: number[]; reach: number; period: number };
  /**
   * Decision 057 (owner, 3 Dec 2026: "too symmetrical or formal. Make it more random like a real clutter"): a seeded,
   * deterministic scatter. Gap centres shift by up to `gapJitter` of the half-width, each row moves by up to `rowJitter`
   * m along the course, and long spans are broken into pieces 4 to 8 m long, each pushed up to `pieceJitter` m forward
   * or back, with its own kit. Nothing is added: the same rows, gaps and footprint, just untidy.
   */
  scatter: { seed: number; gapJitter: number; rowJitter: number; pieceJitter: number };
  /** Keep the sliding gate this far from the fences (m). Barricade rows run fence to fence, so there is no
   *  unintended sneak path along the fence; their gaps are the only way through. */
  fenceMargin: number;
}

/** The Stage 01 twist. Values in metres and seconds; positions relative to the course. */
export const STAGE01_OBSTACLES: ObstacleLayoutSpec = {
  id: 'STG01_OBSTACLES_B',
  barricade: {
    depth: 1.2,
    height: 1.1,
    gapWidth: 6,
    rows: [
      // Patterns alternate so the way through keeps changing; every row is mirror-symmetric (no lane advantage).
      // Decision 056 (2 Dec 2026): rows at 0.17, 0.36 and 0.79 were taken out to make room for the hazards.
      { at: 0.28, gaps: [-0.66, 0, 0.66] },            // pattern A: centre and two side gaps
      { at: 0.44, gaps: [-0.9, -0.31, 0.31, 0.9] },    // pattern B: centre closed; two inner gaps and one by each fence
      { at: 0.51, gaps: [-0.7, -0.31, 0.31, 0.7] },     // C (added), before the sliding gate
      { at: 0.65, gaps: [-0.66, 0, 0.66] },            // A (added), after the gate
      // Decision 058: the row at 0.72 became the boxing-glove punchers.
      { at: 0.86, gaps: [-0.9, -0.31, 0.31, 0.9] },    // B
      { at: 0.93, gaps: [-0.66, 0, 0.66] },            // A (added), last row before the finish
    ],
  },
  gate: { at: 0.58, width: 10, depth: 0.6, height: 2.2, travel: 0.62, period: 7 },
  sweepers: { at: 0.36, xs: [-0.7, 0.05, 0.6], dz: [1.6, -1.2, 0.4], radius: 7, period: 4.5 },
  hammers: { at: 0.8, xs: [-0.8, -0.32, 0.18, 0.7], amplitude: 4, period: 3.2, radius: 0.6 },
  punchers: { at: 0.715, xs: [-0.84, -0.43, 0.03, 0.41, 0.8], dz: [0.7, -0.9, 0.2, -0.3, 1.0], dirs: [1, -1, 1, 1, -1], phases: [0, 0.45, 0.2, 0.7, 0.35], reach: 3.4, period: 2.6 },
  scatter: { seed: 0x57c1, gapJitter: 0.1, rowJitter: 1.2, pieceJitter: 1.4 },
  fenceMargin: 1.5,
};

/**
 * Stage 01 refinement (Phase 03): what each barricade segment is dressed as. The collider is always the
 * segment's box (same on server and client); the kit only sets its depth and the model drawn on it.
 * Assignment is mirror-symmetric per row, so the fairness rules above still hold.
 */
export type ObstacleKit = 'jersey' | 'crates' | 'tires' | 'drums' | 'pipes' | 'lowbar' | 'equipment' | 'container';

/** Collider depth (m, along the course) and model height per kit. Containers lie by the fences only. */
export const OBSTACLE_KITS: Record<ObstacleKit, { depth: number; height: number; label: string }> = {
  jersey: { depth: 1.2, height: 1.1, label: 'concrete jersey barriers' },
  crates: { depth: 1.3, height: 1.25, label: 'stacked wooden crates' },
  tires: { depth: 1.2, height: 0.95, label: 'tyre stacks' },
  drums: { depth: 1.2, height: 1.0, label: 'oil drums' },
  pipes: { depth: 1.4, height: 1.05, label: 'concrete pipes' },
  lowbar: { depth: 0.8, height: 0.8, label: 'low timber barricade' },
  equipment: { depth: 1.4, height: 1.15, label: 'fallen floodlight frame and generator' },
  container: { depth: 2.44, height: 2.59, label: 'shipping container (fence side only)' },
};
const INNER_KITS: ObstacleKit[] = ['jersey', 'crates', 'tires', 'drums', 'pipes', 'lowbar', 'equipment'];

/** One barricade piece. `row` is the row it belongs to (rows are staggered, so pieces of a row differ in z). */
export interface Barricade extends Rect { kit: ObstacleKit; row: number }

export interface ResolvedObstacles {
  id: string;
  barricades: Barricade[];
  gate: { z: number; halfWidth: number; halfDepth: number; amplitude: number; period: number; height: number; centreX: number };
  barricadeHeight: number;
  sweepers: { x: number; z: number; radius: number; period: number; dir: 1 | -1; phase: number }[];
  hammers: { x: number; z: number; amplitude: number; period: number; radius: number; sign: 1 | -1 }[];
  punchers: { x: number; z: number; dir: 1 | -1; phase: number; reach: number; period: number }[];
}

/** Turns the relative layout into world rectangles for this stage's approved geometry. */
export function resolveObstacles(geo: StageGeometry, spec: ObstacleLayoutSpec = STAGE01_OBSTACLES): ResolvedObstacles {
  const b = geo.bounds;
  if (!b) throw new Error('resolveObstacles: stage has no playable bounds');
  const minX = b.minX, maxX = b.maxX;
  const cx = (b.minX + b.maxX) / 2, half = (maxX - minX) / 2;
  const gateHalf = half - spec.fenceMargin;
  const zAt = (t: number) => geo.startZ + (geo.finishZ - geo.startZ) * t;
  const barricades: Barricade[] = [];
  const sc = spec.scatter, rand = rng(sc.seed);
  const jit = (m: number) => (rand() * 2 - 1) * m;
  spec.barricade.rows.forEach((row, r) => {
    const z = zAt(row.at) + jit(sc.rowJitter);
    // gap centres shifted on their own (no longer mirror images), kept inside the fence
    const gw = spec.barricade.gapWidth;
    const open = row.gaps.map((g) => {
      const c = Math.max(minX + gw / 2, Math.min(maxX - gw / 2, cx + (g + jit(sc.gapJitter)) * half));
      return [c - gw / 2, c + gw / 2];
    }).sort((p, q) => p[0] - q[0]);
    // merge overlapping gaps so every gap stays at least gapWidth wide
    const gaps: number[][] = [];
    for (const g of open) { const last = gaps[gaps.length - 1]; if (last && g[0] <= last[1] + 1) last[1] = Math.max(last[1], g[1]); else gaps.push([...g]); }
    const spans: [number, number][] = [];
    let x = minX;
    for (const [g0, g1] of [...gaps.map(([a, c]) => [Math.max(minX, a), Math.min(maxX, c)]), [maxX, maxX]]) {
      // a sliver under 1.5 m next to the fence or between gaps is dropped into the gap (no thin posts)
      if (g0 - x > 1.5) spans.push([x, g0]);
      x = g1;
    }
    let k = 0;
    for (const [x0, x1] of spans) {
      // break a long span into untidy pieces 4 to 8 m long, touching end to end (no way through between them)
      const pieces: [number, number][] = [];
      let p = x0;
      while (x1 - p > 9) { const len = 4 + rand() * 4; pieces.push([p, p + len]); p += len; }
      pieces.push([p, x1]);
      // a random walk in z: each piece is up to 0.6 m off its neighbour (their footprints always overlap along the
      // course, at least 0.8 m deep together), and never more than pieceJitter m off the row line
      let pz = z + jit(sc.pieceJitter * 0.6);
      for (const [p0, p1] of pieces) {
        const atFence = p0 <= minX + 0.01 || p1 >= maxX - 0.01;
        const kit: ObstacleKit = atFence && p1 - p0 >= 5 && rand() < 0.4 ? 'container' : INNER_KITS[Math.floor(rand() * INNER_KITS.length)];
        const hd = OBSTACLE_KITS[kit].depth / 2;
        // pieces overlap by 0.1 m along the row so their staggered ends always touch
        pz = Math.max(z - sc.pieceJitter, Math.min(z + sc.pieceJitter, pz));
        barricades.push({ id: `OBS_STG01_Barricade_${r + 1}_${++k}`, minX: p0 > x0 ? p0 - 0.05 : p0, maxX: p1 < x1 ? p1 + 0.05 : p1, minZ: pz - hd, maxZ: pz + hd, kit, row: r });
        pz += jit(0.6);
      }
    }
  });
  return {
    id: spec.id,
    barricades,
    barricadeHeight: spec.barricade.height,
    sweepers: spec.sweepers.xs.map((f, i) => ({ x: cx + f * half, z: zAt(spec.sweepers.at) + (spec.sweepers.dz[i] ?? 0), radius: spec.sweepers.radius, period: spec.sweepers.period,
      // mirror-symmetric: the outer two spin opposite ways from mirrored start angles, the centre one alternates
      dir: (f < 0 ? 1 : f > 0 ? -1 : (i % 2 ? 1 : -1)) as 1 | -1, phase: f < 0 ? 0 : f > 0 ? Math.PI : Math.PI / 2 })),
    punchers: spec.punchers.xs.map((f, i) => ({ x: cx + f * half, z: zAt(spec.punchers.at) + (spec.punchers.dz[i] ?? 0), dir: spec.punchers.dirs[i] ?? 1, phase: spec.punchers.phases[i] ?? 0, reach: spec.punchers.reach, period: spec.punchers.period })),
    hammers: spec.hammers.xs.map((f) => ({ x: cx + f * half, z: zAt(spec.hammers.at), amplitude: spec.hammers.amplitude, period: spec.hammers.period, radius: spec.hammers.radius, sign: (f < 0 ? -1 : 1) as 1 | -1 })),
    gate: { z: zAt(spec.gate.at), halfWidth: spec.gate.width / 2, halfDepth: spec.gate.depth / 2, amplitude: spec.gate.travel * gateHalf - spec.gate.width / 2, period: spec.gate.period, height: spec.gate.height, centreX: cx },
  };
}

/** Seconds of GREEN and WARNING light since GO (red time does not count). Pure: server and client agree. */
export function greenTime(schedule: SignalSegment[], elapsed: number): number {
  let t = 0;
  for (const s of schedule) {
    if (s.start >= elapsed) break;
    if (s.signal !== 'red') t += Math.min(elapsed, s.end) - s.start;
  }
  return Math.max(0, t);
}

/** Gate centre X after `gt` seconds of green time. */
export function gateX(o: ResolvedObstacles, gt: number): number {
  return o.gate.centreX + o.gate.amplitude * Math.sin((2 * Math.PI * gt) / o.gate.period);
}

export function gateRect(o: ResolvedObstacles, gt: number): Rect {
  const x = gateX(o, gt);
  return { id: 'OBS_STG01_Gate', minX: x - o.gate.halfWidth, maxX: x + o.gate.halfWidth, minZ: o.gate.z - o.gate.halfDepth, maxZ: o.gate.z + o.gate.halfDepth };
}

/** Solid posts the sweeper arms turn on (0.8 m square). */
export function sweeperPosts(o: ResolvedObstacles): Rect[] {
  return o.sweepers.map((s, i) => ({ id: `OBS_STG01_SweeperPost_${i + 1}`, minX: s.x - 0.4, maxX: s.x + 0.4, minZ: s.z - 0.4, maxZ: s.z + 0.4 }));
}

/** Solid posts the punchers are mounted on (0.6 m square). */
export function puncherPosts(o: ResolvedObstacles): Rect[] {
  return o.punchers.map((p, i) => ({ id: `OBS_STG01_PuncherPost_${i + 1}`, minX: p.x - 0.3, maxX: p.x + 0.3, minZ: p.z - 0.3, maxZ: p.z + 0.3 }));
}

/** All obstacle colliders at a given green time (barricades and posts are static; the gate slides). */
export function obstacleWalls(o: ResolvedObstacles, gt: number): Rect[] {
  return [...o.barricades, ...sweeperPosts(o), ...puncherPosts(o), gateRect(o, gt)];
}

/** Puncher cycle timing (fractions of the period): rest, pull back (the tell), punch out, hold, spring home. */
export const PUNCH = { tell: 0.58, punch: 0.72, hold: 0.8, home: 0.9, glove: 0.45, armStart: 0.35 };

/** How far the glove is out (0 = home against the post, 1 = full reach; slightly negative while it winds up). */
export function puncherExtension(p: ResolvedObstacles['punchers'][number], gt: number): number {
  const u = ((gt / p.period + p.phase) % 1 + 1) % 1;
  if (u < PUNCH.tell) return 0;
  if (u < PUNCH.punch) return -0.12 * Math.sin(((u - PUNCH.tell) / (PUNCH.punch - PUNCH.tell)) * Math.PI * 0.5);
  if (u < PUNCH.hold) { const t = (u - PUNCH.punch) / (PUNCH.hold - PUNCH.punch); return -0.12 + 1.12 * (1 - (1 - t) * (1 - t)); }
  if (u < PUNCH.home) return 1;
  return 1 - (u - PUNCH.home) / (1 - PUNCH.home);
}

/** World x of the glove's centre after `gt` seconds of green time. */
export function gloveX(p: ResolvedObstacles['punchers'][number], gt: number): number {
  // matches the drawn arm: it starts at the post's spring housing (0.42 m out), the fist sits just past its tip
  return p.x + p.dir * (0.42 + PUNCH.armStart + Math.max(0, puncherExtension(p, gt)) * p.reach + PUNCH.glove * 0.9);
}

/** Sweeper arm angle (radians, 0 = +X) after `gt` seconds of green time. */
export function sweeperAngle(s: ResolvedObstacles['sweepers'][number], gt: number): number {
  return s.phase + s.dir * ((2 * Math.PI * gt) / s.period);
}

/** Hammer bag X after `gt` seconds of green time (mirror pairs swing as mirror images). */
export function hammerX(h: ResolvedObstacles['hammers'][number], gt: number): number {
  return h.x + h.sign * h.amplitude * Math.sin((2 * Math.PI * gt) / h.period);
}

export interface HazardBody { id: string; x: number; z: number; vx: number; vz: number; downUntil: number; immuneUntil: number }
export interface HazardHit { id: string; kind: 'sweeper' | 'hammer' | 'puncher'; x: number; z: number }

/** How far a hazard throws a player (m), and the arm's half thickness (m). */
export const HAZARD = { knockback: 1.4, armHalf: 0.18 };

/**
 * Decision 056: knock-downs from the sweepers and hammers between green times gt0 and gt1 (the room's last and
 * current tick). Only moving hazards hit (gt1 > gt0), so nothing happens during red, in the lobby or on a frozen
 * course. A hit player falls exactly like a collision (COLLISION fall + recover, then immunity) and is thrown
 * a little along the hazard's motion, then kept out of walls. Pure; mutates the bodies it hits.
 */
export function resolveHazards(o: ResolvedObstacles, gt0: number, gt1: number, bodies: HazardBody[], now: number, walls: Rect[]): HazardHit[] {
  const out: HazardHit[] = [];
  if (!(gt1 > gt0)) return out;
  const r = MOVEMENT.capsuleRadius;
  const hit = (p: HazardBody, kind: HazardHit['kind'], dx: number, dz: number) => {
    const until = now + COLLISION.fallS + COLLISION.recoverS;
    p.downUntil = until; p.immuneUntil = until + COLLISION.immuneS; p.vx = 0; p.vz = 0;
    const l = Math.hypot(dx, dz) || 1;
    [p.x, p.z] = sweepThroughWalls(p.x, p.z, (dx / l) * HAZARD.knockback, (dz / l) * HAZARD.knockback, walls); // never through a wall (decision 084)
    out.push({ id: p.id, kind, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100 });
  };
  for (const p of bodies) {
    if (p.downUntil > now || p.immuneUntil > now) continue;
    let done = false;
    for (const s of o.sweepers) {
      const dx = p.x - s.x, dz = p.z - s.z, d = Math.hypot(dx, dz);
      if (d > s.radius + r || d < 0.4) continue;
      const a = sweeperAngle(s, gt1), ux = Math.cos(a), uz = Math.sin(a);
      const along = dx * ux + dz * uz, across = -dx * uz + dz * ux;
      if (along < 0 || Math.abs(across) > HAZARD.armHalf + r) continue;
      // thrown the way the arm turns (its tangent), plus a little outward
      hit(p, 'sweeper', -uz * s.dir + ux * 0.4, ux * s.dir + uz * 0.4);
      done = true; break;
    }
    if (done) continue;
    for (const h of o.hammers) {
      const hx = hammerX(h, gt1);
      if (Math.abs(hx - h.x) > h.amplitude * 0.8) continue; // near the ends of its swing the bag rides up over heads
      if (Math.hypot(p.x - hx, p.z - h.z) > h.radius + r) continue;
      const v = hammerX(h, gt1) - hammerX(h, gt0);
      hit(p, 'hammer', v === 0 ? Math.sign(p.x - hx) || 1 : Math.sign(v), (p.z - h.z) * 0.5);
      done = true; break;
    }
    if (done) continue;
    for (const q of o.punchers) {
      // only a glove on its way out hits (punching, or held out): it sweeps from the post to its tip
      const e0 = puncherExtension(q, gt0), e1 = puncherExtension(q, gt1);
      if (!(e1 > 0.05 && e1 >= e0)) continue;
      if (Math.abs(p.z - q.z) > PUNCH.glove + r) continue;
      const tip = gloveX(q, gt1) + q.dir * PUNCH.glove, base = q.x + q.dir * 0.3;
      const lo = Math.min(tip, base), hi = Math.max(tip, base);
      if (p.x < lo - r || p.x > hi + r) continue;
      hit(p, 'puncher', q.dir, (p.z - q.z) * 0.4);
      break;
    }
  }
  return out;
}
