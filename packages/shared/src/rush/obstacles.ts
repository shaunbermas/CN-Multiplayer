// Stage 03 · CHRISTMAS RUSH: moving obstacles and scripted hazards (reference pack, Phase 02, 15 Dec 2026).
// Every one of them is a pure function of race time (seconds since GO; 0 before it), so the room and every browser
// agree on where they are without sending them over the network. Nothing here uses physics: each obstacle is a few
// circles that are solid while it is out, plus what a hit does. A hit is never a rewind (owner: only falls, Santa
// and configured major impacts rewind); the room applies it with a per-obstacle cooldown (RUSH.hazards.repeatS).
//
//   Gingerbread Market   rotating peppermint barrier, a gift cart rolling across the road, two jack-in-the-box elves
//   Frozen Lake          four pop-up snowmen (rise out of a snowbank: a steering wobble)
//   Toy Factory Finish   two toy soldiers marching into a lane (drum and flashing warning first), two swinging candy
//                        canes, a spinning gear, two falling gift boxes (a shadow warns where they land)
//   Decision 077 (owner: "a box of punching gloves, as an obstacle, a moving sideway reindeer, a falling down sideways
//   candy lollipop, etc. There can be many obstacles"): gift boxes by the road that punch a boxing glove out across a
//   lane, reindeer trotting back and forth across the road, and giant lollipops that topple across part of the road
//   and stand back up, in the plaza, the market, on the bridge and in the pursuit.
// None of them blocks the whole road at any time: each leaves a clear line beside it.
import { RUSH } from './config.ts';
import { TRACK_WIDEN, sampleAt, type Track } from './track.ts';

export type ObstacleKind = 'peppermint' | 'cart' | 'elf' | 'snowman' | 'soldier' | 'cane' | 'gear' | 'gift' | 'glove' | 'reindeer' | 'lollipop';
/** What a hit does to a kart: a sideways bump (short slow-down) or a steering wobble. */
export type ObstacleEffect = 'bump' | 'wobble';

export interface Obstacle {
  id: string; kind: ObstacleKind; effect: ObstacleEffect;
  /** Where it stands: distance along the course and offset to the left (m), and the world point there. */
  s: number; lat: number; x: number; z: number; y: number;
  /** The road's direction and left vector there (the obstacle moves in these terms). */
  tx: number; tz: number; lx: number; lz: number; yaw: number;
  /** Cycle length (s), offset in the cycle (s), and the size of its movement (m or rad/s). */
  period: number; offset: number; size: number;
}

/** An obstacle right now. `out`: solid and able to hit; `warn`: about to come out (drum, shadow, snow shaking). */
export interface ObstacleNow { id: string; out: boolean; warn: boolean; circles: { x: number; z: number; r: number }[]; a: number }

/** How far a crossing obstacle's model reaches past its middle, sideways, plus a margin from the barrier (m). */
const CROSS_REACH = { cart: 1.9, reindeer: 1.9 } as const;

/** Lay the obstacles out on the course (fixed positions; called once per track). */
export function buildObstacles(track: Track): Obstacle[] {
  const [, m, , , lk, , f] = track.sections.map((x) => x.from);
  const list: Obstacle[] = [];
  const add = (id: string, kind: ObstacleKind, s: number, lat: number, period: number, offset: number, size: number) => {
    const p = sampleAt(track, s);
    lat *= TRACK_WIDEN; // decision 074: the course is 50% wider
    if (kind === 'cart' || kind === 'reindeer') size *= TRACK_WIDEN;
    // Decision 096 (owner, 18 Dec 2026: "the reindeer exceeds the track ... make sure they don't overlap"): what
    // crosses the road turns back inside the barriers, its whole model (a reindeer trotting sideways reaches ~1.3 m
    // past its middle, the cart ~1.2 m), never through them, on narrow roads too (the bridge is 13.6 m wide).
    if (kind === 'cart' || kind === 'reindeer') size = Math.min(size, p.half - CROSS_REACH[kind]);
    // a box by the road stands just outside the barrier (not out over the drop beside the bridge)
    if (kind === 'glove') lat = Math.sign(lat) * Math.min(Math.abs(lat), p.half + 1.5);
    list.push({
      id, kind, effect: kind === 'snowman' ? 'wobble' : 'bump', s, lat, x: p.x + p.lx * lat, z: p.z + p.lz * lat, y: p.y,
      tx: p.tx, tz: p.tz, lx: p.lx, lz: p.lz, yaw: p.yaw, period, offset, size,
    });
  };
  // Gingerbread Market (stationary poles and stall are track props)
  add('MARKET_PEPPERMINT', 'peppermint', m + 60, 0, 1, 0, 1.3); // spins at 1.3 rad/s, 4.4 m arms: an edge line stays open
  add('MARKET_ELF_1', 'elf', m + 105, -4.6, 4, 0, 0);
  add('MARKET_CART', 'cart', m + 222, 0, 5.5, 0, 4.6); // rolls 4.6 m either side of the centre
  // Frozen Lake: snowmen pop out of the snowbanks between the ice patches
  [[30, 9, 0], [90, -9, 1.3], [134, 10, 2.6], [196, -6, 3.9]] /* decision 096: the 4th off the ice patch */.forEach(([d, lat, o], i) => add(`LAKE_SNOWMAN_${i + 1}`, 'snowman', lk + d, lat, 5.2, o, 0));
  // decision 077: more Christmas candyland obstacles (lat before the 1.5x widening; glove/lollipop reach in metres)
  const [pz, , br, , , pu] = track.sections.map((x) => x.from);
  // Decision 090 (owner, 18 Dec 2026: "reduce the obstacles a bit on the first half of the race ... by 30%-40%. Also
  // scatter the obstacles more as there's too many in the start of the race. Reduce repeating obstacles"): the first
  // half keeps one of each kind, spread out, and the start straight is clear (11 moving obstacles -> 6).
  add('PLAZA_LOLLIPOP_1', 'lollipop', pz + 170, -10.2, 6, 0, 7.5);
  add('BRIDGE_REINDEER_1', 'reindeer', br + 25, 0, 6, 1.5, 5.5);
  add('BRIDGE_GLOVE_1', 'glove', br + 150, 9.6, 3.6, 0.9, 4.5); // decision 096: box at the barrier, so a shorter punch
  add('PURSUIT_LOLLIPOP_1', 'lollipop', pu + 98, -10, 6, 1, 7.5);
  add('PURSUIT_REINDEER_1', 'reindeer', pu + 182, 0, 7, 3.5, 6.5);
  // Toy Factory Finish
  add('FACTORY_SOLDIER_1', 'soldier', f + 28, 5.2, 6, 0, 0);
  add('FACTORY_CANE_1', 'cane', f + 78, 0, 3.2, 0, 6);
  add('FACTORY_SOLDIER_2', 'soldier', f + 88, -5.2, 6, 3, 0);
  add('FACTORY_CANE_2', 'cane', f + 100, 0, 3.2, 1.6, 6);
  add('FACTORY_GEAR', 'gear', f + 118, -5, 1, 0, 1.6);
  add('FACTORY_GIFT_1', 'gift', f + 130, 4, 4, 0, 0);
  add('FACTORY_GIFT_2', 'gift', f + 137, -3, 4, 2, 0);
  return list;
}

/** Timings shared by the room and the scene (s). */
export const OBSTACLE_TIMES = {
  elf: { warn: 0.6, out: 1.0 },
  snowman: { warn: 0.8, out: 1.8 },
  soldier: { warn: 1.0, out: 2.6, march: 0.5 },
  gift: { warn: 1.0, fall: 0.25, out: 1.4 },
  /** The glove box shakes (warn), the glove shoots out, stays out a moment, and springs back. */
  glove: { warn: 0.7, punch: 0.14, hold: 0.55, back: 0.35 },
  /** The lollipop wobbles (warn), topples across the road, lies there, and swings back up. */
  lollipop: { warn: 1.0, fall: 0.4, down: 1.8, rise: 0.7 },
} as const;

const R = RUSH.kart.radius;

/** Where an obstacle is at race time `t`, and whether it can hit. */
export function obstacleAt(o: Obstacle, t: number): ObstacleNow {
  const T = OBSTACLE_TIMES;
  const cyc = (((t + o.offset) % o.period) + o.period) % o.period;
  const at = (lat: number, along = 0, r = 0.6) => ({ x: o.x + o.lx * lat + o.tx * along, z: o.z + o.lz * lat + o.tz * along, r });
  switch (o.kind) {
    case 'peppermint': case 'gear': {
      // a spinning bar through its hub (peppermint: two arms; gear: a toothed wheel with one long arm)
      const ang = t * o.size;
      const c = Math.cos(ang), sn = Math.sin(ang);
      const reach = o.kind === 'peppermint' ? [1.1, 2.2, 3.3, 4.4] : [1.2, 2.4, 3.4];
      const ax = o.lx * c + o.tx * sn, az = o.lz * c + o.tz * sn; // the arm's direction
      const circles = [at(0, 0, o.kind === 'gear' ? 1.0 : 0.7)];
      for (const d of reach) {
        circles.push({ x: o.x + ax * d, z: o.z + az * d, r: 0.55 });
        if (o.kind === 'peppermint') circles.push({ x: o.x - ax * d, z: o.z - az * d, r: 0.55 });
      }
      return { id: o.id, out: true, warn: false, circles, a: ang };
    }
    case 'cart': {
      const lat = Math.sin((cyc / o.period) * Math.PI * 2) * o.size;
      return { id: o.id, out: true, warn: false, circles: [at(lat, 0.7, 1.0), at(lat, -0.7, 1.0)], a: lat };
    }
    case 'cane': {
      // a candy cane hanging from the factory roof swings across the middle of the road (pendulum, tip hits)
      const sw = Math.sin((cyc / o.period) * Math.PI * 2);
      return { id: o.id, out: true, warn: false, circles: [at(sw * o.size, 0, 0.75), at(sw * o.size * 0.82, 0, 0.6)], a: sw };
    }
    case 'elf': {
      const up = cyc >= T.elf.warn && cyc < T.elf.warn + T.elf.out;
      return { id: o.id, out: up, warn: cyc < T.elf.warn, circles: [at(0, 0, up ? 1.5 : 0.9)], a: up ? 1 : cyc < T.elf.warn ? cyc / T.elf.warn * 0.1 : 0 };
    }
    case 'snowman': {
      const up = cyc >= T.snowman.warn && cyc < T.snowman.warn + T.snowman.out;
      const rise = up ? Math.min(1, (cyc - T.snowman.warn) / 0.18) : 0;
      return { id: o.id, out: up, warn: cyc < T.snowman.warn, circles: [at(0, 0, 1.2)], a: rise };
    }
    case 'soldier': {
      // marches in from the roadside, stands in the lane, marches back out
      const S = T.soldier;
      const inLane = cyc >= S.warn && cyc < S.warn + S.out;
      const m = !inLane ? 0 : Math.min(1, (cyc - S.warn) / S.march, (S.warn + S.out - cyc) / S.march);
      const lat = o.lat + Math.sign(o.lat) * (1 - m) * 3.2;
      return { id: o.id, out: inLane && m > 0.5, warn: cyc < S.warn, circles: [at(lat - o.lat, 0, 1.0)], a: m };
    }
    case 'glove': {
      // the box stands at the roadside (solid); the glove punches in toward the middle of the road
      const G = T.glove, inward = -Math.sign(o.lat) || 1;
      let ext = 0;
      if (cyc >= G.warn && cyc < G.warn + G.punch) ext = (cyc - G.warn) / G.punch;
      else if (cyc >= G.warn + G.punch && cyc < G.warn + G.punch + G.hold) ext = 1;
      else if (cyc >= G.warn + G.punch + G.hold && cyc < G.warn + G.punch + G.hold + G.back) ext = 1 - (cyc - G.warn - G.punch - G.hold) / G.back;
      const circles = [at(0, 0, 1.0)];
      if (ext > 0.25) circles.push(at(inward * (1.2 + ext * o.size), 0, 0.85));
      return { id: o.id, out: true, warn: cyc < G.warn, circles, a: ext };
    }
    case 'reindeer': {
      // trots across the road and back (a smooth back-and-forth, slow at each roadside)
      const ph = (cyc / o.period) * Math.PI * 2;
      const lat = Math.sin(ph) * o.size;
      return { id: o.id, out: true, warn: false, circles: [at(lat, 0.6, 0.8), at(lat, -0.6, 0.8)], a: lat };
    }
    case 'lollipop': {
      // stands at the roadside, wobbles, topples inward across the road, lies there, then swings back up
      const L = T.lollipop, inward = -Math.sign(o.lat) || 1;
      let tip = 0;
      if (cyc >= L.warn && cyc < L.warn + L.fall) { const u = (cyc - L.warn) / L.fall; tip = u * u; }
      else if (cyc >= L.warn + L.fall && cyc < L.warn + L.fall + L.down) tip = 1;
      else if (cyc >= L.warn + L.fall + L.down && cyc < L.warn + L.fall + L.down + L.rise) tip = 1 - (cyc - L.warn - L.fall - L.down) / L.rise;
      const down = tip > 0.8;
      const circles = [at(0, 0, 0.5)];
      if (down) {
        for (let d = 1.6; d < o.size - 1; d += 1.4) circles.push(at(inward * d, 0, 0.45));
        circles.push(at(inward * o.size, 0, 1.2)); // the candy disc
      }
      return { id: o.id, out: true, warn: cyc < L.warn, circles, a: tip };
    }
    case 'gift': {
      const G = T.gift;
      const landed = cyc >= G.warn + G.fall && cyc < G.warn + G.fall + G.out;
      const fall = cyc < G.warn ? 0 : Math.min(1, (cyc - G.warn) / G.fall);
      return { id: o.id, out: landed, warn: cyc < G.warn + G.fall, circles: [at(0, 0, 1.1)], a: cyc < G.warn + G.fall + G.out ? fall : 0 };
    }
  }
}

/** The circles of every obstacle that is solid at race time `t` near distance `s` (for the kart controller). */
export function solidsNear(list: readonly Obstacle[], t: number, s: number, range = 40): { x: number; z: number; r: number }[] {
  const out: { x: number; z: number; r: number }[] = [];
  for (const o of list) {
    if (Math.abs(o.s - s) > range || o.kind === 'snowman') continue; // snowmen wobble you, they do not stop you
    const n = obstacleAt(o, t);
    if (n.out) out.push(...n.circles);
  }
  return out;
}

/** Does a kart at (x, z) touch this obstacle right now? Returns the push-away direction, or null. */
export function obstacleHit(n: ObstacleNow, x: number, z: number): { nx: number; nz: number } | null {
  if (!n.out) return null;
  for (const c of n.circles) {
    const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), min = c.r + R + 0.15;
    if (d < min) return { nx: d > 1e-6 ? dx / d : 1, nz: d > 1e-6 ? dz / d : 0 };
  }
  return null;
}

const built = new WeakMap<Track, Obstacle[]>();
/** The obstacles of a track, built once (the room and the scene share them). */
export function obstaclesOf(track: Track): Obstacle[] {
  let l = built.get(track);
  if (!l) { l = buildObstacles(track); built.set(track, l); }
  return l;
}

/** Race time for the obstacles: seconds since GO during the race, 0 otherwise (they wait at their start pose). */
export function obstacleClock(phase: string, sinceGo: number): number { return phase === 'active' ? Math.max(0, sinceGo) : 0; }
