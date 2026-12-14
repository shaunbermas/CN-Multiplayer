// Stage 03 · CHRISTMAS RUSH: the course. One continuous point-to-point route through the owner's seven sections
// (brief, 14 Dec 2026): Jingle Bell Plaza (start grid for 30), Gingerbread Market, Peppermint Bridge, North Pole Roller
// Coaster, Frozen Lake, Santa's Reindeer Pursuit and Toy Factory Finish.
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

export interface Prop { id: string; x: number; z: number; r: number; kind: 'stall' | 'tree' | 'snowman' | 'rock' | 'present' }
export interface Checkpoint { index: number; s: number; x: number; z: number; yaw: number; half: number }
export interface Jump { s: number; len: number; h: number }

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

// The route (owner pacing targets: 15 / 20 / 15 / 20 / 15 / 20 / 15 s). Walls unless marked open; the Frozen Lake is
// slippery (lower grip), wide, with snowmen and ice rocks to steer around (several racing lines).
const PIECES: Piece[] = [
  // 1 · Jingle Bell Plaza: a wide straight for the 30-kart grid, then a sweeping right and left.
  { sec: 0, len: 72, w: 27 }, { sec: 0, r: 50, deg: -55, w: 20 }, { sec: 0, len: 38, w: 17 }, { sec: 0, r: 45, deg: 50, w: 17 },
  // 2 · Gingerbread Market: tight stalls, a chicane and two stall islands to pass on either side.
  { sec: 1, r: 28, deg: 65, w: 14 }, { sec: 1, r: 30, deg: -100, w: 14 }, { sec: 1, len: 35, w: 19 }, { sec: 1, r: 32, deg: 80, w: 14 },
  { sec: 1, len: 42, w: 20 }, { sec: 1, r: 40, deg: -45, w: 15 },
  // 3 · Peppermint Bridge: narrow, raised over the candy river, open edges (fall = five-second rewind).
  { sec: 2, len: 30, w: 9 }, { sec: 2, len: 20, w: 8, edge: 'open' }, { sec: 2, r: 90, deg: 35, w: 8, edge: 'open' },
  { sec: 2, len: 70, w: 8, edge: 'open' }, { sec: 2, r: 90, deg: -30, w: 8.5 }, { sec: 2, len: 22, w: 9 },
  // 4 · North Pole Roller Coaster: rails up and down; the big turn has guard rails, the straights do not.
  { sec: 3, r: 45, deg: -95, w: 9.5 }, { sec: 3, len: 75, w: 9, edge: 'open' }, { sec: 3, r: 40, deg: 150, w: 10 },
  { sec: 3, len: 55, w: 9, edge: 'open' },
  // 5 · Frozen Lake: wide open ice, slippery.
  { sec: 4, r: 75, deg: -60, w: 30, grip: 0.42 }, { sec: 4, len: 65, w: 30, grip: 0.42 }, { sec: 4, r: 65, deg: -55, w: 28, grip: 0.42 },
  // 6 · Santa's Reindeer Pursuit: fast S-bends through the pines (Santa's sleigh arrives in Phase 02), one jump.
  { sec: 5, len: 30, w: 16 }, { sec: 5, r: 45, deg: 75, w: 16 }, { sec: 5, r: 45, deg: -80, w: 16 }, { sec: 5, len: 45, w: 16 },
  { sec: 5, r: 45, deg: 65, w: 16 },
  // 7 · Toy Factory Finish: a last hairpin-ish right and the home straight into the factory.
  { sec: 6, len: 30, w: 18 }, { sec: 6, r: 40, deg: -90, w: 18 }, { sec: 6, len: 100, w: 18 },
];

const STEP = 2;
/** Widths blend over this distance (m) where pieces meet, so the road never has a step in it. */
const BLEND = 12;
/** The start line and the finish line, measured along the course (m). */
const START_S = 62;
const FINISH_BEFORE_END = 42;

/** Height of the road (m) along the course: [s, height] keys, eased between them. */
function heightKeys(sec: TrackSection[]): [number, number][] {
  const b = sec[2], c = sec[3];
  return [
    [0, 0], [b.from + 18, 0], [b.from + 42, 4.2], [b.to - 40, 4.2], [b.to - 12, 0],
    [c.from, 0], [c.from + 45, 7], [c.from + 95, 9.5], [c.from + 125, 4], [c.from + 160, 10.5], [c.from + 230, 6],
    [c.to - 35, 2], [c.to, 0], [Infinity, 0],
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
  const push = (p: Piece, pieceStart: number) => raw.push({ s, x, z, yaw, w: p.w, edge: p.edge ?? 'wall', grip: p.grip ?? 1, sec: p.sec, pieceStart });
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
    const off = (col - 2) * 5 + (row % 2 ? 1.2 : -1.2); // staggered rows: nobody starts directly behind anyone
    track.grid.push({ index: i + 1, x: p.x + p.lx * off, z: p.z + p.lz * off, yaw: p.yaw });
  }
  // Static layout props (collide like walls): market stall islands and lake snowmen / ice rocks give racing lines.
  const at = (id: string, kind: Prop['kind'], ss: number, lat: number, r: number) => {
    const p = sampleAt(track, ss);
    track.props.push({ id, kind, x: p.x + p.lx * lat, z: p.z + p.lz * lat, r });
  };
  const m = sections[1], lk = sections[4], pu = sections[5], pz = sections[0];
  at('PLAZA_TREE', 'tree', pz.from + 112, 0, 2.2);
  at('MARKET_STALL_1', 'stall', m.from + 133, 0, 2.6);
  at('MARKET_STALL_2', 'stall', m.from + 225, 0.5, 2.8);
  at('LAKE_SNOWMAN_1', 'snowman', lk.from + 40, 6, 1.6);
  at('LAKE_ROCK_1', 'rock', lk.from + 80, -7, 2.2);
  at('LAKE_SNOWMAN_2', 'snowman', lk.from + 118, 3, 1.6);
  at('LAKE_ROCK_2', 'rock', lk.from + 150, -5, 2);
  at('LAKE_SNOWMAN_3', 'snowman', lk.from + 185, 7, 1.6);
  at('PURSUIT_PINE_1', 'tree', pu.from + 150, -2, 1.8);
  // Small jumps (visual hop; the road under them is solid): the bridge exit ramp and a snow kicker in the pursuit.
  track.jumps.push({ s: sections[2].to - 10, len: 14, h: 1.1 }, { s: pu.from + 70, len: 16, h: 1.3 }, { s: sections[6].from + 18, len: 12, h: 0.9 });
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
