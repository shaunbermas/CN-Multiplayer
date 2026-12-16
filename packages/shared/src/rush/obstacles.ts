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
// None of them blocks the whole road at any time: each leaves a clear line beside it.
import { RUSH } from './config.ts';
import { TRACK_WIDEN, sampleAt, type Track } from './track.ts';

export type ObstacleKind = 'peppermint' | 'cart' | 'elf' | 'snowman' | 'soldier' | 'cane' | 'gear' | 'gift';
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

/** Lay the obstacles out on the course (fixed positions; called once per track). */
export function buildObstacles(track: Track): Obstacle[] {
  const [, m, , , lk, , f] = track.sections.map((x) => x.from);
  const list: Obstacle[] = [];
  const add = (id: string, kind: ObstacleKind, s: number, lat: number, period: number, offset: number, size: number) => {
    const p = sampleAt(track, s);
    lat *= TRACK_WIDEN; // decision 074: the course is 50% wider
    if (kind === 'cart') size *= TRACK_WIDEN;
    list.push({
      id, kind, effect: kind === 'snowman' ? 'wobble' : 'bump', s, lat, x: p.x + p.lx * lat, z: p.z + p.lz * lat, y: p.y,
      tx: p.tx, tz: p.tz, lx: p.lx, lz: p.lz, yaw: p.yaw, period, offset, size,
    });
  };
  // Gingerbread Market (stationary poles and stall are track props)
  add('MARKET_PEPPERMINT', 'peppermint', m + 60, 0, 1, 0, 1.3); // spins at 1.3 rad/s, 4.4 m arms: an edge line stays open
  add('MARKET_ELF_1', 'elf', m + 95, -4.6, 4, 0, 0);
  add('MARKET_CART', 'cart', m + 222, 0, 5.5, 0, 4.6); // rolls 4.6 m either side of the centre
  add('MARKET_ELF_2', 'elf', m + 192, 6.6, 4, 2, 0);
  // Frozen Lake: snowmen pop out of the snowbanks between the ice patches
  [[30, 9, 0], [90, -9, 1.3], [134, 10, 2.6], [186, -6, 3.9]].forEach(([d, lat, o], i) => add(`LAKE_SNOWMAN_${i + 1}`, 'snowman', lk + d, lat, 5.2, o, 0));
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
