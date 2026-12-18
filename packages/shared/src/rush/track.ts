// Stage 03 · CHRISTMAS RUSH: the course. One continuous route through the owner's seven sections (brief, 14 Dec
// 2026): Jingle Bell Plaza (start grid for 30), Gingerbread Market, Peppermint Bridge, North Pole Roller Coaster,
// Frozen Lake, Santa's Reindeer Pursuit and Toy Factory Finish. Phase 01.5 (reference pack track map, 15 Dec 2026):
// the route is a clockwise loop that comes back to the plaza, so the Toy Factory's finish arch stands beside the start
// grid; it is still one timed run (no laps), and the finish road never touches the start road.
//
// The course is a centreline built like a turtle drawing (straights and arcs, so every corner is a clean, readable
// radius), sampled every 2 m. Each sample carries the road's half-width, its edges (a candy barrier wall or an open
// drop), the grip of the surface and its height. Gameplay is flat 2D (ADR 0001): height is drawn, never simulated,
// so the coaster and the jumps change nothing in the rules except where an open edge lets a kart fall.
// Everything here is immutable and shared by every room and every browser.
import { RUSH } from './config.ts';

export type Edge = 'wall' | 'open';

/** A piece of the turtle drawing. Angles in degrees, positive = turn left. */
type Piece =
  | { sec: number; len: number; w: number; edge?: Edge; grip?: number }
  | { sec: number; r: number; deg: number; w: number; edge?: Edge; grip?: number };

export interface TrackSection { index: number; key: string; name: string; from: number; to: number }

/** One centreline sample. Yaw 0 faces -Z (movement.ts); `lx, lz` is the unit vector to the road's left. */
export interface TrackSample {
  s: number; x: number; z: number; yaw: number;
  tx: number; tz: number; lx: number; lz: number;
  half: number; edge: Edge; grip: number; y: number; sec: number;
}

export interface Prop { id: string; x: number; z: number; r: number; kind: 'stall' | 'tree' | 'snowman' | 'rock' | 'present' | 'pole' | 'mound' | 'crystal' }
export interface Checkpoint { index: number; s: number; x: number; z: number; yaw: number; half: number }
export interface Jump { s: number; len: number; h: number }

/** A patch of the road in course coordinates: from s0 to s1 along it, lat0..lat1 across it (left positive). */
export interface Zone { s0: number; s1: number; lat0: number; lat1: number }
/** A hole in the bridge deck. `ramp`: a full-width gap after a kicker, cleared at speed (`speed`, m/s; default
 *  RUSH.surface.gapJumpSpeed). `cliff`: the Canyon Cliff Jump (drawn as a cliff edge and a chasm). */
export interface Gap extends Zone { ramp: boolean; speed?: number; cliff?: boolean }

/** The forward speed (m/s) that clears a ramp gap. */
export function gapSpeed(g: Gap): number { return g.speed ?? RUSH.surface.gapJumpSpeed; }
/** The guided roller-coaster ride: where it starts and ends, and its parts (lift, drop, turn, tunnel, exit). */
export interface CoasterRide { from: number; to: number; parts: { key: 'lift' | 'drop' | 'turn' | 'tunnel' | 'exit'; from: number; to: number }[] }

export interface Track {
  samples: TrackSample[];
  length: number;
  sections: TrackSection[];
  checkpoints: Checkpoint[];
  startS: number;
  finishS: number;
  props: Prop[];
  jumps: Jump[];
  /** Start grid: 30 slots, rows of five, facing down the course. */
  grid: { index: number; x: number; z: number; yaw: number }[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Phase 02 gameplay zones (all fixed, shared by the room and the browser). */
  coaster: CoasterRide;
  ice: Zone[];
  gaps: Gap[];
  conveyors: (Zone & { dir: 1 | -1 })[];
  pads: Zone[];
  /** Decision 086: water on the road. `deep` slows the kart; shallow slush makes it slippery for a while.
   *  Decision 090: each is a small round blob (`waterAt`); s0..s1 / lat0..lat1 is only its bounding box. */
  water: WaterBlob[];
  /** Fixed gift-box spawn points (the room keeps at most RUSH.items.maxBoxes of them filled). */
  boxSpawns: { id: number; s: number; lat: number; x: number; z: number }[];
  /** Santa's charge zones (in the Reindeer Pursuit) and the three lanes he charges along (lat, m). */
  santaZones: { s0: number; s1: number }[];
  santaLanes: number[];
}

/** Decision 090: a puddle of water or slush about two karts big, an irregular rounded blob (never a square). */
export interface WaterBlob extends Zone { deep: boolean; s: number; lat: number; ra: number; rl: number; seed: number }

/** The blob's edge as a share of its radii in direction `a` (rad): a wobbly ellipse. RushWater.tsx draws the same. */
export function blobEdge(a: number, seed: number): number {
  return 1 + 0.13 * Math.sin(3 * a + seed) + 0.07 * Math.sin(5 * a + 1.7 * seed) + 0.05 * Math.sin(2 * a + 0.6 * seed);
}

/** The water blob at (s, lat), if any. */
export function waterAt(list: WaterBlob[], s: number, lat: number): WaterBlob | undefined {
  for (const w of list) {
    if (s < w.s0 || s > w.s1 || lat < w.lat0 || lat > w.lat1) continue;
    const u = (lat - w.lat) / w.rl, v = (s - w.s) / w.ra;
    if (Math.hypot(u, v) <= blobEdge(Math.atan2(v, u), w.seed)) return w;
  }
  return undefined;
}

function blob(s: number, lat: number, ra: number, rl: number, deep: boolean, seed: number): WaterBlob {
  const k = 1.25; // blobEdge never passes 1.25
  return { s, lat, ra, rl, deep, seed, s0: s - ra * k, s1: s + ra * k, lat0: lat - rl * k, lat1: lat + rl * k };
}

/** The zone of `list` that contains this point, if any. */
export function zoneAt<Z extends Zone>(list: Z[], s: number, lat: number): Z | undefined {
  for (const z of list) if (s >= z.s0 && s <= z.s1 && lat >= z.lat0 && lat <= z.lat1) return z;
  return undefined;
}

export const SECTIONS = [
  { key: 'plaza', name: 'Jingle Bell Plaza' },
  { key: 'market', name: 'Gingerbread Market' },
  { key: 'bridge', name: 'Peppermint Bridge' },
  { key: 'coaster', name: 'North Pole Roller Coaster' },
  { key: 'lake', name: 'Frozen Lake' },
  { key: 'pursuit', name: "Santa's Reindeer Pursuit" },
  { key: 'factory', name: 'Toy Factory Finish' },
] as const;

// The route (owner pacing targets: 15 / 20 / 15 / 20 / 15 / 20 / 15 s), a clockwise loop (right turns are negative)
// whose last straight runs back past the start plaza. Walls unless marked open. The turn angles were fitted so the
// Toy Factory road ends 39 m behind the grid, heading back across the plaza (tests check it never meets the start road).
const PIECES: Piece[] = [
  // 1 · Jingle Bell Plaza: a wide straight for the 30-kart grid, then a broad right and a long sweep.
  { sec: 0, len: 72, w: 27 }, { sec: 0, r: 50, deg: -40, w: 20 }, { sec: 0, len: 86, w: 18 }, { sec: 0, r: 45, deg: -26, w: 17 },
  // 2 · Gingerbread Market: a hairpin left through the stalls, then right, with two stall islands (two lines each).
  { sec: 1, r: 28, deg: 134, w: 14 }, { sec: 1, r: 30, deg: -95, w: 14 }, { sec: 1, len: 35, w: 19 }, { sec: 1, r: 32, deg: -19, w: 14 },
  { sec: 1, len: 40, w: 20 }, { sec: 1, r: 40, deg: -66, w: 15 },
  // 3 · Peppermint Bridge: narrow, raised over the snowy canyon, open edges (fall = five-second rewind), deck gaps.
  { sec: 2, len: 26, w: 9 }, { sec: 2, len: 24, w: 8, edge: 'open' }, { sec: 2, r: 90, deg: 17, w: 8, edge: 'open' },
  { sec: 2, len: 70, w: 11, edge: 'open' }, { sec: 2, r: 90, deg: -34, w: 9 }, { sec: 2, len: 20, w: 9 },
  // 4 · North Pole Roller Coaster: the station approach, then the guided ride (lift hill, steep drop, banked turn,
  //     curved tunnel, exit ramp; RUSH.coaster), then the run-out to the lake.
  { sec: 3, len: 64, w: 10 }, { sec: 3, len: 24, w: 8 }, { sec: 3, len: 30, w: 8 }, { sec: 3, r: 25, deg: -95, w: 9 },
  { sec: 3, len: 28, w: 8 }, { sec: 3, len: 18, w: 9 }, { sec: 3, r: 40, deg: 73, w: 10 },
  // 5 · Frozen Lake: wide and mostly snow-packed; marked ice patches slide (RUSH.surface.iceGrip), snow mounds and ice
  //     crystals give several lines, a small jump.
  { sec: 4, r: 70, deg: -64, w: 30 }, { sec: 4, len: 68, w: 30 }, { sec: 4, r: 60, deg: -70, w: 28 },
  // 6 · Santa's Reindeer Pursuit: fast S-bends through the pines, three lanes wide for Santa's charges.
  { sec: 5, len: 30, w: 18 }, { sec: 5, r: 45, deg: 32, w: 18 }, { sec: 5, r: 45, deg: -96, w: 18 }, { sec: 5, len: 42, w: 18 },
  { sec: 5, r: 45, deg: 131, w: 18 },
  // 7 · Toy Factory Finish: through the workshop (conveyors, swinging canes, machinery), the boost ramp, the finish
  //     arch beside the start plaza.
  { sec: 6, len: 90, w: 18 }, { sec: 6, r: 35, deg: -54, w: 18 }, { sec: 6, len: 90, w: 18 },
];

const STEP = 2;
/**
 * decision 074 (owner, 16 Dec 2026: "widen the track field as well by 50%"): every road width and every lateral
 * position on the course (props, ice, gaps, conveyors, pads, gift boxes, Santa's lanes, obstacles) is scaled by this.
 */
export const TRACK_WIDEN = 1.5;
const W = (lat: number) => lat * TRACK_WIDEN;
/** Widths blend over this distance (m) where pieces meet, so the road never has a step in it. */
const BLEND = 12;
/** The start line and the finish line, measured along the course (m). */
const START_S = 62;
const FINISH_BEFORE_END = 42;

/** Height of the road (m) along the course: [s, height] keys, eased between them. */
function heightKeys(sec: TrackSection[]): [number, number][] {
  const b = sec[2], c = sec[3].from;
  // coaster: station approach rises to 2.5 m, lift hill to 12 m, drop to 2.5 m, banked turn, tunnel at ground level
  const lift = c + 64, drop = lift + 24, turn = drop + 30, tunnel = turn + 41.5, exit = tunnel + 28;
  return [
    // bridge: up to 7 m over the canyon, then the cliff road climbs to 9 m before the Canyon Cliff Jump
    [0, 0], [b.from + 18, 0], [b.from + 46, 7], [b.from + 84, 7], [b.from + 108, 9], [b.to - 60, 9], [b.to - 12, 0],
    [c, 0], [lift, 2.5], [drop, 12], [turn, 2.5], [turn + 20, 3.5], [tunnel, 0.4], [exit, 0], [Infinity, 0],
  ];
}

function easeBetween(keys: [number, number][], s: number): number {
  for (let i = 1; i < keys.length; i++) {
    const [s1, h1] = keys[i];
    if (s <= s1) {
      const [s0, h0] = keys[i - 1];
      const t = s1 === Infinity ? 0 : (s - s0) / (s1 - s0);
      return h0 + (h1 - h0) * (0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t))));
    }
  }
  return 0;
}

/** Visual hop over a small jump: the kicker lifts the kart, then a short arc (m above the road). */
export function jumpLift(track: Track, s: number): number {
  for (const j of track.jumps) {
    const t = (s - j.s) / j.len;
    if (t >= 0 && t <= 1) return j.h * 4 * t * (1 - t);
  }
  return 0;
}

export function buildTrack(): Track {
  const samples: TrackSample[] = [];
  const sections: TrackSection[] = SECTIONS.map((x, i) => ({ index: i, key: x.key, name: x.name, from: 0, to: 0 }));
  let x = 0, z = 0, yaw = 0, s = 0;
  const raw: { s: number; x: number; z: number; yaw: number; w: number; edge: Edge; grip: number; sec: number; pieceStart: number }[] = [];
  const push = (p: Piece, pieceStart: number) => raw.push({ s, x, z, yaw, w: p.w * TRACK_WIDEN, edge: p.edge ?? 'wall', grip: p.grip ?? 1, sec: p.sec, pieceStart });
  push(PIECES[0], 0);
  for (const p of PIECES) {
    const start = s;
    sections[p.sec].to = s; // grows as pieces are added
    if ('len' in p) {
      const n = Math.max(1, Math.round(p.len / STEP));
      for (let i = 0; i < n; i++) { x += -Math.sin(yaw) * (p.len / n); z += -Math.cos(yaw) * (p.len / n); s += p.len / n; push(p, start); }
    } else {
      const ang = (p.deg * Math.PI) / 180, len = Math.abs(ang) * p.r, n = Math.max(1, Math.round(len / STEP));
      for (let i = 0; i < n; i++) {
        yaw += ang / n / 2; x += -Math.sin(yaw) * (len / n); z += -Math.cos(yaw) * (len / n); yaw += ang / n / 2; s += len / n;
        push(p, start);
      }
    }
    sections[p.sec].to = s;
  }
  for (let i = 1; i < sections.length; i++) sections[i].from = sections[i - 1].to;
  const keys = heightKeys(sections);
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    // Blend the width with the previous piece over BLEND metres from where this piece starts.
    let w = r.w;
    const into = r.s - r.pieceStart;
    if (into < BLEND && i > 0) {
      let before: (typeof raw)[number] | undefined;
      for (let k = i - 1; k >= 0; k--) if (raw[k].pieceStart < r.pieceStart) { before = raw[k]; break; }
      if (before) w = before.w + (r.w - before.w) * (0.5 - 0.5 * Math.cos((Math.PI * into) / BLEND));
    }
    const tx = -Math.sin(r.yaw), tz = -Math.cos(r.yaw);
    samples.push({ s: r.s, x: r.x, z: r.z, yaw: r.yaw, tx, tz, lx: tz, lz: -tx, half: w / 2, edge: r.edge, grip: r.grip, y: easeBetween(keys, r.s), sec: r.sec });
  }
  const length = s;
  const finishS = length - FINISH_BEFORE_END;
  const track: Track = {
    samples, length, sections, checkpoints: [], startS: START_S, finishS, props: [], jumps: [], grid: [],
    bounds: { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity },
    coaster: { from: 0, to: 0, parts: [] }, ice: [], gaps: [], conveyors: [], pads: [], water: [], boxSpawns: [], santaZones: [], santaLanes: [],
  };
  for (const p of samples) {
    const r = p.half + 30;
    track.bounds.minX = Math.min(track.bounds.minX, p.x - r); track.bounds.maxX = Math.max(track.bounds.maxX, p.x + r);
    track.bounds.minZ = Math.min(track.bounds.minZ, p.z - r); track.bounds.maxZ = Math.max(track.bounds.maxZ, p.z + r);
  }
  // Checkpoints: the start line is gate 0, then about every checkpointEveryM, the finish line is the last gate.
  const span = finishS - START_S;
  const gates = Math.max(2, Math.round(span / RUSH.checkpointEveryM));
  for (let i = 0; i <= gates; i++) {
    const gs = START_S + (span * i) / gates;
    const p = sampleAt(track, gs);
    track.checkpoints.push({ index: i, s: gs, x: p.x, z: p.z, yaw: p.yaw, half: p.half });
  }
  // Start grid: six rows of five behind the start line, 5 m apart across and 4.6 m apart down the course.
  for (let i = 0; i < 30; i++) {
    const row = Math.floor(i / 5), col = i % 5;
    const p = sampleAt(track, START_S - 5 - row * 4.6);
    const off = W((col - 2) * 5 + (row % 2 ? 1.2 : -1.2)); // staggered rows: nobody starts directly behind anyone
    track.grid.push({ index: i + 1, x: p.x + p.lx * off, z: p.z + p.lz * off, yaw: p.yaw });
  }
  // Static layout props (collide like walls): they give racing lines and never block the whole road.
  const at = (id: string, kind: Prop['kind'], ss: number, lat: number, r: number) => {
    const p = sampleAt(track, ss);
    lat = W(lat);
    track.props.push({ id, kind, x: p.x + p.lx * lat, z: p.z + p.lz * lat, r });
  };
  const [pz, m, b, c, lk, pu, f] = sections.map((x) => x.from);
  at('PLAZA_TREE', 'tree', pz + 125, 0, 2.2);
  // Gingerbread Market: candy-cane slalom poles, then a stall island (pass either side)
  [118, 126, 134, 142].forEach((d, i) => at(`MARKET_POLE_${i + 1}`, 'pole', m + d, i % 2 ? -3.2 : 3.2, 0.4));
  at('MARKET_STALL_1', 'stall', m + 181, 0, 2.6);
  // Frozen Lake: snow mounds and ice crystals between the ice patches
  at('LAKE_MOUND_1', 'mound', lk + 40, 8, 2.2);
  at('LAKE_CRYSTAL_1', 'crystal', lk + 70, -6, 1.8);
  at('LAKE_MOUND_2', 'mound', lk + 105, -9, 2.4);
  at('LAKE_CRYSTAL_2', 'crystal', lk + 140, 4, 1.6);
  at('LAKE_MOUND_3', 'mound', lk + 172, 7, 2.2);
  // decision 090 (owner: "There should not be any normal tree in the field"): a giant gift between two of Santa's zones
  at('PURSUIT_GIFT_1', 'stall', pu + 96, 0, 1.8);
  // Small jumps (visual hop; the road under them is solid except the ramp gaps). The Canyon Cliff Jump's arc runs from
  // the kicker's lip over the 18 m chasm to the far cliff.
  // Decision 086 (owner, 17 Dec 2026: "In stage 3, totally remove the jump functionality (Just for show)"): the small
  // show-only hops are gone; only the Canyon Cliff Jump's real arc stays.
  track.jumps.push({ s: b + 112, len: 30, h: 3.4 });
  // Phase 02 zones
  const lift = c + 64;
  track.coaster = {
    from: lift, to: lift + 24 + 30 + 41.5 + 28 + 18,
    parts: [
      { key: 'lift', from: lift, to: lift + 24 }, { key: 'drop', from: lift + 24, to: lift + 54 }, { key: 'turn', from: lift + 54, to: lift + 95.5 },
      { key: 'tunnel', from: lift + 95.5, to: lift + 123.5 }, { key: 'exit', from: lift + 123.5, to: lift + 141.5 },
    ],
  };
  // (the inner edges stay where they were, so the snow line between the patches gets the extra width)
  track.ice = [
    { s0: lk + 18, s1: lk + 56, lat0: W(-15), lat1: 2 },
    { s0: lk + 82, s1: lk + 126, lat0: -3, lat1: W(15) },
    { s0: lk + 148, s1: lk + 192, lat0: W(-14), lat1: -1 },
  ];
  track.gaps = [
    { s0: b + 60, s1: b + 66, lat0: W(0), lat1: W(4.6), ramp: false },
    { s0: b + 88, s1: b + 94, lat0: W(-6), lat1: W(0), ramp: false },
    // Canyon Cliff Jump (owner, 15 Dec 2026): the cliff road ends at a kicker; an 18 m chasm, cleared only near full speed
    { s0: b + 120, s1: b + 138, lat0: W(-9), lat1: W(9), ramp: true, cliff: true, speed: RUSH.surface.cliffJumpSpeed },
  ];
  track.conveyors = [
    { s0: f + 8, s1: f + 36, lat0: W(-9), lat1: W(-2), dir: 1 },
    { s0: f + 40, s1: f + 68, lat0: W(2), lat1: W(9), dir: -1 },
  ];
  track.pads = [{ s0: f + 144, s1: f + 152, lat0: W(-6), lat1: W(6) }];
  // decision 086: snowmelt on the road (never on the plaza or factory roads, decision 069; never on the ice or gaps).
  // Decision 090 (owner, 18 Dec 2026: "make the water area smaller like a size of 2 racing carts, make it like an
  // abstract blob ... do not make it a square shape ... minimize the newly added water area"): four puddles about
  // two karts big (radii in metres along / across), each an irregular round blob off to one side of the road.
  track.water = [
    blob(m + 165, W(-5), 2.6, 2.2, false, 1.3),
    blob(lk + 68, W(8), 2.8, 2.3, true, 5.0),
    blob(lk + 203, W(-8), 2.6, 2.2, false, 8.7),
    blob(pu + 245, W(-5), 2.8, 2.3, true, 12.4),
  ];
  // decision 096: no box on a thin-ice patch (lk + 95 was on one) or in a reindeer's path (pu + 180)
  const spawns: [number, number][] = [
    [pz + 160, 5], [pz + 160, -5], [m + 30, 0], [m + 205, 4], [m + 205, -4], [b + 40, 0], [b + 190, 0], [c + 30, 3], [c + 30, -3],
    [lk + 10, -5], [lk + 95, -6], [lk + 205, 0], [pu + 6, 5], [pu + 6, -5], [pu + 100, 5], [pu + 188, -6], [f + 85, 0], [f + 125, 4],
  ];
  track.boxSpawns = spawns.map(([ss, lat], id) => { const p = sampleAt(track, ss); const l = W(lat); return { id, s: ss, lat: l, x: p.x + p.lx * l, z: p.z + p.lz * l }; });
  track.santaZones = [{ s0: pu + 15, s1: pu + 85 }, { s0: pu + 108, s1: pu + 178 }, { s0: pu + 192, s1: pu + 262 }];
  track.santaLanes = [W(-5.4), 0, W(5.4)];
  return track;
}

/** The centreline sample nearest below `s` (clamped), linearly blended to `s`. */
export function sampleAt(track: Track, s: number): TrackSample {
  const a = track.samples;
  const i = Math.max(0, Math.min(a.length - 2, Math.floor(s / STEP)));
  // samples are evenly spaced except for rounding inside pieces: walk to the right pair
  let k = i;
  while (k > 0 && a[k].s > s) k--;
  while (k < a.length - 2 && a[k + 1].s < s) k++;
  const p = a[k], q = a[k + 1];
  const t = Math.max(0, Math.min(1, (s - p.s) / Math.max(1e-6, q.s - p.s)));
  const lerp = (u: number, v: number) => u + (v - u) * t;
  return { ...p, s, x: lerp(p.x, q.x), z: lerp(p.z, q.z), half: lerp(p.half, q.half), y: lerp(p.y, q.y) };
}

/** Where a point is on the course: distance along it, signed offset to the left, and the sample index there. */
export interface TrackPos { s: number; lat: number; i: number; half: number; edge: Edge; grip: number; sec: number }

/**
 * Projects a point onto the course. `hint` (the index found last time) keeps the search local, so a kart is always
 * matched to the part of the course it is driving on, never to a neighbouring part across the scenery. Without a
 * hint (a new kart) the whole course is searched. `win` is how many samples either side of the hint are searched: a
 * kart that jumped further than usual (a lag burst of reports) is searched wider around where it was, never across
 * the whole course, so a report near another part of the course cannot move its progress there.
 */
export function projectOnTrack(track: Track, x: number, z: number, hint = -1, win = 14): TrackPos {
  const a = track.samples;
  let lo = 0, hi = a.length - 2;
  if (hint >= 0) { lo = Math.max(0, hint - win); hi = Math.min(a.length - 2, hint + win); }
  let best = -1, bestD = Infinity, bestT = 0;
  for (let i = lo; i <= hi; i++) {
    const p = a[i], q = a[i + 1];
    const ex = q.x - p.x, ez = q.z - p.z;
    const l2 = ex * ex + ez * ez || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - p.x) * ex + (z - p.z) * ez) / l2));
    const cx = p.x + ex * t, cz = p.z + ez * t;
    const d = (x - cx) * (x - cx) + (z - cz) * (z - cz);
    if (d < bestD) { bestD = d; best = i; bestT = t; }
  }
  const p = a[best], q = a[best + 1];
  const ex = q.x - p.x, ez = q.z - p.z;
  const el = Math.hypot(ex, ez) || 1;
  // left of the travel direction (yaw 0 faces -Z, left is -X): left = (ez, -ex) / |e|
  const lat = ((x - p.x) * (ez / el) + (z - p.z) * (-ex / el));
  const s = p.s + (q.s - p.s) * bestT;
  const half = p.half + (q.half - p.half) * bestT;
  // An edge counts as open only where both neighbouring samples are open (no gaps at the joins).
  const edge: Edge = p.edge === 'open' && q.edge === 'open' ? 'open' : 'wall';
  return { s, lat, i: best, half, edge, grip: Math.min(p.grip, q.grip), sec: p.sec };
}

/** The section a distance along the course belongs to. */
export function sectionAt(track: Track, s: number): TrackSection {
  return track.sections.find((x) => s < x.to) ?? track.sections[track.sections.length - 1];
}

/** Road height (m) at a distance along the course, plus any jump hop. */
export function roadHeight(track: Track, s: number): number {
  return sampleAt(track, s).y;
}
