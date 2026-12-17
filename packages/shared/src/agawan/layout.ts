// Stage 02 · AGAWAN BASE greybox: a tri-base Philippine Christmas street block (handoff pack 04_MAP_LAYOUT_AND_
// OBSTACLE_PLACEMENT, MAP_COORDINATES.csv, 12_OBSTACLE_PLACEMENT.csv). Everything gameplay reads (walls, bases, pens,
// prison slots, spawns) comes from here, for the server, the bots and the client alike.
//
// The pack's coordinates are metres with the origin at the south-west corner, X east and Z north, on a 96 x 80 m
// block. Game coordinates put the central plaza at the origin with X east and Z "down" the map (north = -Z, as in
// every other stage):  gameX = packX - 48,  gameZ = 40 - packZ.
//   Team A base (48, 68) -> (0, -28)   north point
//   Team B base (16, 12) -> (-32, 28)  south-west point
//   Team C base (80, 12) -> (32, 28)   south-east point
// The three main streets follow the pack's route polylines (about 65 m each, mirrored, so every base is equally far
// from the others and from the plaza). House blocks fill the space between streets; side alleys reach the plaza.
// Positions marked "moved" differ from the pack's CSV where the CSV point would sit inside a house block or seal a
// street; each one keeps the same route and role (the pack: "do not trace the diagram blindly").
import type { Rect, Spawn, StageGeometry } from '../stage.ts';
import type { TeamSlot } from '../teams.ts';
import { AGAWAN } from './config.ts';

export type AgawanWallKind = 'shell' | 'house' | 'fence' | 'barrier' | 'crate' | 'jeepney' | 'tricycle' | 'kiosk' | 'cart' | 'planter' | 'bench' | 'stall' | 'tree'
  // Base decor (decision 050): gift piles, a fenced garden, a playground (swing, slide, seesaw) and a basketball hoop.
  | 'gifts' | 'garden' | 'swing' | 'slide' | 'seesaw' | 'hoop'
  // Concrete utility poles in the gutter corners (owner, 2 Dec 2026).
  | 'pole'
  // Decision 079 (owner, 17 Dec 2026): sari-sari stores and banchetto food stalls that turn the open street into a
  // maze, and the railings that close the dead ends where a house used to stand (the misty mountains show beyond).
  | 'sarisari' | 'banchetto' | 'railing' | 'trash';

export interface AgawanWall extends Rect {
  kind: AgawanWallKind;
  /** Visual height (m); collision is always full height (flat 2D world). */
  h: number;
  /** See-through (prison fences): blocks movement but not sight or a rescue. */
  see?: boolean;
}

export interface AgawanBase {
  slot: TeamSlot;
  /** Raid marker (centre of the capture zone). */
  x: number; z: number;
  /** Base area for the visuals (pack: 14 x 10 m); it is NOT a safe zone. */
  area: Rect;
  /** Home spawn points behind the marker (10, one per player). */
  spawns: Spawn[];
}

export interface AgawanPen {
  /** The team that owns the pen: it holds the players THIS team tagged. */
  slot: TeamSlot;
  area: Rect;
  /** Deterministic prisoner positions (5 x 4 = 20). */
  slots: { x: number; z: number }[];
  /** Where the gate gap is (rescuers walk in through it). */
  gate: { x: number; z: number };
}

/**
 * A concrete utility pole (owner, 2 Dec 2026: "It should be in the gutter corners"). It stands in the gutter at a
 * house block's corner (or along a long block face), with a small solid footprint; (ox, oz) points out to the street,
 * where its street light reaches.
 */
export interface AgawanPole { id: string; x: number; z: number; ox: number; oz: number }

/** Decorative, non-colliding landmarks (the plaza tree). */
export interface AgawanDeco { kind: 'tree'; x: number; z: number }

export interface AgawanLayout {
  walls: AgawanWall[];
  bases: Record<TeamSlot, AgawanBase>;
  pens: Record<TeamSlot, AgawanPen>;
  plaza: Rect;
  deco: AgawanDeco[];
  poles: AgawanPole[];
  /** The pack's main routes in game coordinates (for fairness tests and bots). */
  routes: { id: 'A_B' | 'A_C' | 'B_C'; points: [number, number][] }[];
  /** Seats for late joiners (outside the block). */
  benches: { x: number; z: number }[];
  bounds: Rect;
}

const HEIGHT: Record<AgawanWallKind, number> = {
  shell: 6, house: 5, fence: 1.2, barrier: 0.9, crate: 1.4, jeepney: 2.4, tricycle: 1.6, kiosk: 2.4, cart: 1.2, planter: 0.7, bench: 0.5, stall: 2.2, tree: 6,
  gifts: 1.2, garden: 1.0, swing: 2.2, slide: 2.0, seesaw: 0.6, hoop: 3.0, pole: 9.1,
  sarisari: 2.7, banchetto: 2.3, railing: 1.1, trash: 1.0,
};

/** Gutter centre line, measured out from a house face (matches the client's gutter strip: 0.9 m kerb + 0.21 m). */
export const GUTTER_OFFSET = 1.1;
const POLE_HALF = 0.2;

/** Pack coordinates (origin south-west, Z north) to game coordinates. */
export const fromPack = (x: number, z: number): [number, number] => [x - 48, 40 - z];

let seq = 0;
function box(kind: AgawanWallKind, minX: number, maxX: number, minZ: number, maxZ: number, id?: string): AgawanWall {
  return {
    id: id ?? `S02A_${kind.toUpperCase()}_${String(++seq).padStart(3, '0')}`,
    minX: Math.min(minX, maxX), maxX: Math.max(minX, maxX), minZ: Math.min(minZ, maxZ), maxZ: Math.max(minZ, maxZ),
    kind, h: HEIGHT[kind], ...(kind === 'fence' ? { see: true } : {}),
  };
}
/** Prop centred at (x, z) with size w (along X) by d (along Z). */
function prop(kind: AgawanWallKind, x: number, z: number, w: number, d: number, id?: string): AgawanWall {
  return box(kind, x - w / 2, x + w / 2, z - d / 2, z + d / 2, id);
}
const mirror = (w: AgawanWall, id?: string): AgawanWall => box(w.kind, -w.maxX, -w.minX, w.minZ, w.maxZ, id ?? `${w.id}_M`);

/** A fenced prison pen centred at (x, z) (w x d) with a gate gap on side `gate`. */
function pen(slot: TeamSlot, x: number, z: number, w: number, d: number, gate: 'n' | 's' | 'e' | 'w', walls: AgawanWall[]): AgawanPen {
  const t = 0.15, g = 2.4;
  const minX = x - w / 2, maxX = x + w / 2, minZ = z - d / 2, maxZ = z + d / 2;
  const side = (s: 'n' | 's' | 'e' | 'w') => {
    const id = `S02A_PEN_${slot}_${s.toUpperCase()}`;
    if (s === 'n' || s === 's') {
      const zz = s === 'n' ? minZ : maxZ;
      if (gate !== s) { walls.push(box('fence', minX, maxX, zz - t, zz + t, id)); return; }
      walls.push(box('fence', minX, x - g / 2, zz - t, zz + t, `${id}1`), box('fence', x + g / 2, maxX, zz - t, zz + t, `${id}2`));
    } else {
      const xx = s === 'w' ? minX : maxX;
      if (gate !== s) { walls.push(box('fence', xx - t, xx + t, minZ, maxZ, id)); return; }
      walls.push(box('fence', xx - t, xx + t, minZ, z - g / 2, `${id}1`), box('fence', xx - t, xx + t, z + g / 2, maxZ, `${id}2`));
    }
  };
  (['n', 's', 'e', 'w'] as const).forEach(side);
  const { cols, rows, spacingX, spacingZ } = AGAWAN.prison;
  const slots: { x: number; z: number }[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    slots.push({ x: x + (i - (cols - 1) / 2) * spacingX, z: z + (j - (rows - 1) / 2) * spacingZ });
  }
  const gx = gate === 'e' ? maxX : gate === 'w' ? minX : x, gz = gate === 's' ? maxZ : gate === 'n' ? minZ : z;
  return { slot, area: { id: `S02A_PEN_${slot}`, minX, maxX, minZ, maxZ }, slots, gate: { x: gx, z: gz } };
}

/** Builds the street block. Pure and deterministic (same data on server and client). */
export function buildAgawanLayout(): AgawanLayout {
  seq = 0;
  const X0 = -48, X1 = 48, Z0 = -40, Z1 = 40;
  const walls: AgawanWall[] = [];
  const W = (...w: AgawanWall[]) => walls.push(...w);

  // ---- outer shell (the block's edge). Decision 079: where a dead end reaches the edge, a railing replaces the wall
  // (same line, same collision), so players look out over the misty mountains instead of at a wall.
  const DE_S = 6, DE_W: [number, number] = [-4.5, -1.5]; // south dead end x -6..6; west and east lanes z -4.5..-1.5
  W(box('shell', X0 - 0.6, X1 + 0.6, Z0 - 0.6, Z0, 'S02A_SHELL_N'));
  W(box('shell', X0 - 0.6, -DE_S, Z1, Z1 + 0.6, 'S02A_SHELL_S1'), box('railing', -DE_S, DE_S, Z1, Z1 + 0.6, 'S02A_RAILING_S'), box('shell', DE_S, X1 + 0.6, Z1, Z1 + 0.6, 'S02A_SHELL_S2'));
  W(box('shell', X0 - 0.6, X0, Z0, DE_W[0], 'S02A_SHELL_W1'), box('railing', X0 - 0.6, X0, DE_W[0], DE_W[1], 'S02A_RAILING_W'), box('shell', X0 - 0.6, X0, DE_W[1], Z1, 'S02A_SHELL_W2'));
  W(box('shell', X1, X1 + 0.6, Z0, DE_W[0], 'S02A_SHELL_E1'), box('railing', X1, X1 + 0.6, DE_W[0], DE_W[1], 'S02A_RAILING_E'), box('shell', X1, X1 + 0.6, DE_W[1], Z1, 'S02A_SHELL_E2'));

  // ---- house blocks outside the triangle of streets (west side, mirrored east); each corner keeps >= 3.5 m from a
  // street's centre line, so main streets stay about 6 m wide or more.
  // Decision 079 (owner, 17 Dec 2026: "Add more alley way that only 2 people can fit, maybe in one of the houses on the
  // side of the map"): the NW2 block is cut by an L-shaped 1.6 m alley (two players side by side) from Team A's street
  // (x -18, z -24.5) west and then south to the west field (x -30.5, z -16). The W1 block is cut by a 3 m lane from
  // the street to the block's edge (a dead end, closed by a railing). Alley centre lines sit on the 1 m bot grid's
  // half-metres so the bots' grid sees them as open.
  const AL = 0.8; // half width of a 2-person alley
  const west = [
    box('house', X0, -12, Z0, -33, 'S02A_HOUSE_NW1'), // north-west row (behind Team A's spawn, west)
    // Owner, 17 Dec 2026 (afternoon): "add more alley ways or shortcut ... to each camp or base of each team". The L
    // alley's north-south leg now runs on to z -32.2 and turns east into Team A's yard: a back way into base A.
    box('house', X0, -30.5 - AL, -33, -24.5 - AL, 'S02A_HOUSE_NW2'),
    box('house', -30.5 + AL, -18, -31.4, -24.5 - AL, 'S02A_HOUSE_NW2B'),
    box('house', X0, -30.5 - AL, -24.5 - AL, -16, 'S02A_HOUSE_NW3'),
    box('house', -30.5 + AL, -18, -24.5 + AL, -16, 'S02A_HOUSE_NW4'),
    box('house', X0, -32, -16, DE_W[0], 'S02A_HOUSE_W1'),
    box('house', X0, -32, DE_W[1], 10, 'S02A_HOUSE_W1B'),
    box('house', X0, -41, 10, Z1, 'S02A_HOUSE_W2'),    // beside Team B's spawn
  ];
  for (const h of west) W(h, mirror(h, h.id.replace('_NW', '_NE').replace('_W', '_E')));
  // South row behind the B to C street, with a dead end in the middle (decision 079: "reduce some houses at the end of
  // the map and just add a railings to it").
  W(box('house', -22, -DE_S, 36, Z1, 'S02A_HOUSE_S'), box('house', DE_S, 22, 36, Z1, 'S02A_HOUSE_S2'));

  // ---- houses inside the triangle; the gaps between them are the side alleys to the plaza (>= 3 m)
  // Decision 079: IW is cut by a 1.6 m alley (z 17) and IS by a 2 m alley on the centre line (plaza to the B-C street).
  const inner = [
    box('house', -14, -9, 12, 17 - AL, 'S02A_HOUSE_IW'),
    box('house', -14, -9, 17 + AL, 22, 'S02A_HOUSE_IW2'),
    box('house', -12, -9, -9, -3, 'S02A_HOUSE_INW'),
  ];
  for (const h of inner) W(h, mirror(h, `${h.id}_M`));
  W(box('house', -5, -1, 16, 24, 'S02A_HOUSE_IS'), box('house', 1, 5, 16, 24, 'S02A_HOUSE_IS2'));

  // ---- prison pens (fenced, see-through; the gate faces the plaza so rescuers can walk in)
  const [ax, az] = fromPack(48, 57), [bx, bz] = fromPack(27, 20), [cx, cz] = fromPack(69, 20);
  const pens: Record<TeamSlot, AgawanPen> = {
    A: pen('A', ax, az, 8, 6, 's', walls),
    B: pen('B', bx, bz, 8, 6, 'e', walls),
    C: pen('C', cx, cz, 8, 6, 'w', walls),
  };

  // ---- cover and blockers (12_OBSTACLE_PLACEMENT.csv, mirrored so the A-B and A-C streets get the same cover)
  const at = (id: string, kind: AgawanWallKind, px: number, pz: number, w: number, d: number) => { const [x, z] = fromPack(px, pz); return prop(kind, x, z, w, d, id); };
  W(at('S02A_OB01_CRATES', 'crate', 35, 58, 2, 2));          // A-B street, west of Team A
  W(at('S02A_OB04_KIOSK', 'kiosk', 61, 58, 2, 2));           // A-C street (mirror of 01)
  W(at('S02A_OB02_BARRIER', 'barrier', 26, 48, 3, 0.6));     // A-B street, staggered
  W(at('S02A_OB05_PLANTER', 'planter', 70, 48, 3, 0.8));     // A-C street (mirror of 02)
  W(prop('jeepney', -30.5, 13, 2.2, 6, 'S02A_OB03_JEEPNEY')); // moved from pack (17, 34): kept on the A-B street's west kerb
  W(prop('tricycle', 30.5, 13, 1.6, 2.6, 'S02A_OB06_TRICYCLE')); // moved from pack (80, 34): mirror kerb on the A-C street
  W(prop('crate', 30.5, 9.2, 1.4, 1.4, 'S02A_OB06B_DRUMS'));  // drums beside the tricycle: same cover length as the jeepney
  W(at('S02A_OB07_BARRIER', 'barrier', 36, 9, 3, 0.6));      // B-C street, west half
  W(at('S02A_OB08_CART', 'cart', 60, 9, 3, 0.6));            // B-C street, east half (same footprint as 07)
  W(at('S02A_OB10_CRATE', 'crate', 31, 31, 1.6, 1.6));       // west approach to the plaza
  W(at('S02A_OB11_STALL', 'stall', 65, 31, 1.6, 1.6));       // east approach to the plaza (same footprint)
  W(prop('bench', 0, -11, 2, 0.5, 'S02A_OB12_BENCH'));        // plaza bench, moved 1 m south of pack (48, 52) to clear Team A's pen gate
  // Decision 055 (owner, 2 Dec 2026): the biggest Christmas tree stands in the middle of the round plaza and every
  // light strand starts from it. Its planter is solid, so nobody walks through the tree.
  W(prop('tree', 0, 0, 3.6, 3.6, 'S02A_PLAZA_TREE'));
  // Decision 058 (owner, 3 Dec 2026: "add gift boxes in the center where the christmas tree is. Add a chair bench as
  // well"). Three piles of presents round the planter, each on the side facing away from a base (so the x-mirror keeps
  // B and C equal), and three plaza benches facing the tree. All solid, all clear of the alleys into the plaza.
  W(prop('gifts', 0, 2.55, 2.4, 1.3, 'S02A_PLAZA_GIFTS_S'), prop('gifts', -2.25, -2.05, 1.5, 1.5, 'S02A_PLAZA_GIFTS_NW'), prop('gifts', 2.25, -2.05, 1.5, 1.5, 'S02A_PLAZA_GIFTS_NE'));
  W(prop('bench', -6.4, 0.6, 0.6, 2.2, 'S02A_PLAZA_BENCH_W'), prop('bench', 6.4, 0.6, 0.6, 2.2, 'S02A_PLAZA_BENCH_E'), prop('bench', 0, -6.6, 2.2, 0.6, 'S02A_PLAZA_BENCH_N'));

  // ---- decision 079 (owner, 17 Dec 2026: "Add some small realistic stalls like sari sari store, small stalls like a
  // banchetto as a block in some parts of the map. Make it more like a maze that provides small pathways and not just
  // an open map"): stalls stand in the open fields beside the A-B and A-C streets, mirrored so B and C stay equal.
  // Every one keeps the main streets' 2.5 m clear path and leaves gaps of at least 1.6 m between stalls. Sizes: a
  // sari-sari store 3 x 2.4 m, a banchetto (food stall under a tarp) 2 x 1 m.
  const market: AgawanWall[] = [
    // west field (between the W1 block and the A-B street): a store and stalls that break the long views
    prop('sarisari', -27.5, -10.5, 3, 2.4, 'S02A_SARI_W1'),
    prop('banchetto', -22.5, -12.5, 2, 1, 'S02A_BAN_W1'), // moved off the A-B street barrier (owner, 17 Dec 2026: two assets stacked)
    prop('banchetto', -29.5, -6.8, 1, 2, 'S02A_BAN_W2'),
    prop('sarisari', -28.5, 4, 2.4, 3, 'S02A_SARI_W2'),
    prop('banchetto', -25, 0.5, 1, 2, 'S02A_BAN_W3'),
    // between the A-B street and the plaza houses
    prop('sarisari', -17.5, 5.5, 2.4, 3, 'S02A_SARI_W3'),
    prop('banchetto', -15.5, -1.5, 1, 2, 'S02A_BAN_W4'),
    // north, beside Team A's pen: a food stall that hides the pen's west side from the street
    prop('banchetto', -12.5, -21.5, 1, 2, 'S02A_BAN_W5'),
    // at the plaza's south corners, between the alleys
    prop('banchetto', -7.5, 10, 2, 1, 'S02A_BAN_W6'),
    // inside the triangle: a store between the plaza houses, a stall screening Team A's pen, one by the south houses
    prop('sarisari', -11, 4.5, 2.4, 2, 'S02A_SARI_W4'),
    prop('banchetto', -7, -13.5, 1, 2, 'S02A_BAN_W7'),
    prop('banchetto', -9.5, 26.5, 2, 1, 'S02A_BAN_W8'),
    // Owner, 17 Dec 2026: "On the side, add a blocking asset to make it more narrow. Add assets like trashcans, trashes,
    // as alley way in the philippines are mostly dirty". Trash piles (bins, sacks, a drum) take turns on each side of
    // the dead-end lanes so a player has to weave through, and one sits in each corner of the south dead end.
    prop('trash', -35.2, -3.85, 1.6, 1.3, 'S02A_TRASH_W1'),
    prop('trash', -40.4, -2.15, 1.6, 1.3, 'S02A_TRASH_W2'),
    prop('trash', -45.4, -3.85, 1.6, 1.3, 'S02A_TRASH_W3'),
    prop('trash', -5.25, 37.4, 1.5, 1.6, 'S02A_TRASH_W4'),
    // Owner, 17 Dec 2026 (afternoon): "blocking houses or jeepneys, carts to each camp or base of each team not just on
    // the other side ... in all 3 sides of the map". Around Team B (and C, mirrored): a small house off the west row,
    // a jeepney parked across the base's north side and a house jutting from the south row. Around Team A (on the
    // centre line, so the pair is mirrored): two jeepneys parked in the yard, plus the new back alley above.
    box('house', X0 + 7, -35, 13.6, 19, 'S02A_HOUSE_BW1'),
    prop('jeepney', -34.2, 20.7, 6, 2.2, 'S02A_JEEP_BW'),
    box('house', -21.5, -17, 33.6, 36, 'S02A_HOUSE_BW2'),
    prop('jeepney', -10.1, -28, 2.2, 6, 'S02A_JEEP_AW'),

  ];
  for (const m of market) W(m, mirror(m, m.id.replace('_W', '_E')));

  // ---- base decor (decision 050: "so it does not look too open"; mixed so no two bases look the same). Every piece
  // hugs a house face or the block's wall, away from the spawns, the capture rings and the main streets.
  //   Team A (north): two gift piles and two picket-fenced gardens with a small lit tree
  //   Team B (south-west): a playground (swing set, slide, seesaw)
  //   Team C (south-east): a basketball hoop on a painted court, a gift pile and a garden
  W(prop('gifts', -15, -30.6, 3, 2.4, 'S02A_DECOR_A_GIFTS_W'), prop('gifts', 15, -30.6, 3, 2.4, 'S02A_DECOR_A_GIFTS_E'));
  W(box('garden', -11.8, -8.2, -40, -36.8, 'S02A_DECOR_A_GARDEN_W'), box('garden', 8.2, 11.8, -40, -36.8, 'S02A_DECOR_A_GARDEN_E'));
  W(box('swing', -28, -24, 38.2, 40, 'S02A_DECOR_B_SWING'), box('slide', -39.2, -37.8, 10, 13.2, 'S02A_DECOR_B_SLIDE'), box('seesaw', -34, -31, 39.2, 40, 'S02A_DECOR_B_SEESAW'));
  W(box('hoop', 25.7, 26.3, 39.4, 40, 'S02A_DECOR_C_HOOP'), box('gifts', 37, 40, 10, 12.4, 'S02A_DECOR_C_GIFTS'), box('garden', 37.6, 41, 22.4, 25.6, 'S02A_DECOR_C_GARDEN'));

  // ---- bases and spawns: 10 spawns behind each marker, facing the plaza
  const sp = (index: number, x: number, z: number): Spawn => ({ index, x, z, yaw: Math.atan2(x, z) }); // yaw faces the origin
  const row = (first: number, cxs: number, czs: number, ux: number, uz: number, vx: number, vz: number): Spawn[] =>
    Array.from({ length: 10 }, (_, i) => { const a = (i % 5) - 2, b = Math.floor(i / 5); return sp(first + i, cxs + ux * a * 1.6 + vx * b * 1.6, czs + uz * a * 1.6 + vz * b * 1.6); });
  const baseArea = (slot: TeamSlot, x: number, z: number): Rect => ({ id: `S02A_BASE_${slot}`, minX: x - 7, maxX: x + 7, minZ: z - 5, maxZ: z + 5 });
  const [Ax, Az] = fromPack(48, 68), [Bx, Bz] = fromPack(16, 12), [Cx, Cz] = fromPack(80, 12);
  // "Behind" = away from the plaza; rows run across that direction.
  const behind = (x: number, z: number, d: number) => { const l = Math.hypot(x, z); return [x + (x / l) * d, z + (z / l) * d] as const; };
  const mk = (slot: TeamSlot, x: number, z: number, first: number): AgawanBase => {
    const l = Math.hypot(x, z), ox = x / l, oz = z / l; // outward
    const [sx, sz] = behind(x, z, 6);
    return { slot, x, z, area: baseArea(slot, x, z), spawns: row(first, sx, sz, -oz, ox, ox, oz) };
  };
  const bases: Record<TeamSlot, AgawanBase> = { A: mk('A', Ax, Az, 1), B: mk('B', Bx, Bz, 11), C: mk('C', Cx, Cz, 21) };

  const poles = placePoles(walls, bases, pens);
  for (const p of poles) W(box('pole', p.x - POLE_HALF, p.x + POLE_HALF, p.z - POLE_HALF, p.z + POLE_HALF, p.id));

  const routes: AgawanLayout['routes'] = [
    { id: 'A_B', points: [[48, 68], [35, 53], [25, 39], [16, 12]].map(([x, z]) => fromPack(x, z)) },
    { id: 'A_C', points: [[48, 68], [61, 53], [71, 39], [80, 12]].map(([x, z]) => fromPack(x, z)) },
    { id: 'B_C', points: [[16, 12], [32, 8], [48, 8], [64, 8], [80, 12]].map(([x, z]) => fromPack(x, z)) },
  ];
  const benches = Array.from({ length: 30 }, (_, i) => ({ x: -28 + (i % 15) * 4, z: 46 + Math.floor(i / 15) * 3 }));

  return {
    walls, bases, pens,
    plaza: { id: 'S02A_PLAZA', minX: -8, maxX: 8, minZ: -8, maxZ: 8 },
    deco: [{ kind: 'tree', x: 0, z: 0 }],
    poles, routes, benches,
    bounds: { id: 'S02A_BOUNDS', minX: X0, maxX: X1, minZ: Z0, maxZ: Z1 },
  };
}

/**
 * Utility poles in the gutter corners: one at every open corner of a house block (diagonally out from the corner, on
 * the gutter line) and more along long block faces, about 13 m apart. A spot is skipped when the pole would narrow a
 * side alley (anything else within 2.4 m), or stand near a base, a pen or the plaza. Deterministic.
 */
function placePoles(walls: AgawanWall[], bases: Record<TeamSlot, AgawanBase>, pens: Record<TeamSlot, AgawanPen>): AgawanPole[] {
  const X0 = -48, X1 = 48, Z0 = -40, Z1 = 40, e = GUTTER_OFFSET;
  const houses = walls.filter((w) => w.kind === 'house');
  const shellEdge = (w: Rect, f: 'n' | 's' | 'w' | 'e') =>
    (f === 'w' && w.minX <= X0 + 0.01) || (f === 'e' && w.maxX >= X1 - 0.01) || (f === 'n' && w.minZ <= Z0 + 0.01) || (f === 's' && w.maxZ >= Z1 - 0.01);
  const rectDist = (w: Rect, x: number, z: number) => Math.hypot(x - Math.max(w.minX, Math.min(x, w.maxX)), z - Math.max(w.minZ, Math.min(z, w.maxZ)));
  const cand: { x: number; z: number; ox: number; oz: number; own: AgawanWall }[] = [];
  for (const h of houses) {
    const open = { n: !shellEdge(h, 'n'), s: !shellEdge(h, 's'), w: !shellEdge(h, 'w'), e: !shellEdge(h, 'e') };
    const corner = (cx: number, cz: number, sx: number, sz: number, a: boolean, b: boolean) => {
      if (a && b) cand.push({ x: cx + sx * e, z: cz + sz * e, ox: sx * Math.SQRT1_2, oz: sz * Math.SQRT1_2, own: h });
    };
    corner(h.minX, h.minZ, -1, -1, open.w, open.n); corner(h.maxX, h.minZ, 1, -1, open.e, open.n);
    corner(h.minX, h.maxZ, -1, 1, open.w, open.s); corner(h.maxX, h.maxZ, 1, 1, open.e, open.s);
    // along long faces (between the corners), on the gutter line
    const face = (f: 'n' | 's' | 'w' | 'e') => {
      if (!open[f]) return;
      const alongX = f === 'n' || f === 's', L = alongX ? h.maxX - h.minX : h.maxZ - h.minZ;
      const n = Math.floor(L / 13);
      for (let i = 1; i <= n; i++) {
        const t = i / (n + 1);
        const x = alongX ? h.minX + (h.maxX - h.minX) * t : f === 'w' ? h.minX - e : h.maxX + e;
        const z = alongX ? (f === 'n' ? h.minZ - e : h.maxZ + e) : h.minZ + (h.maxZ - h.minZ) * t;
        cand.push({ x, z, ox: f === 'w' ? -1 : f === 'e' ? 1 : 0, oz: f === 'n' ? -1 : f === 's' ? 1 : 0, own: h });
      }
    };
    face('n'); face('s'); face('w'); face('e');
  }
  const out: AgawanPole[] = [];
  for (const c of cand) {
    if (c.x < X0 + 1 || c.x > X1 - 1 || c.z < Z0 + 1 || c.z > Z1 - 1) continue;
    if (Math.hypot(c.x, c.z) < 10) continue; // the plaza stays open round its tree
    if (Object.values(bases).some((b) => Math.hypot(c.x - b.x, c.z - b.z) < 9 || b.spawns.some((s) => Math.hypot(c.x - s.x, c.z - s.z) < 2))) continue;
    if (Object.values(pens).some((p) => rectDist(p.area, c.x, c.z) < 2.5)) continue;
    if (walls.some((w) => w !== c.own && w.kind !== 'shell' && rectDist(w, c.x, c.z) < 2.4)) continue;
    if (out.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 7)) continue;
    out.push({ id: `S02A_POLE_${String(out.length + 1).padStart(2, '0')}`, x: c.x, z: c.z, ox: c.ox, oz: c.oz });
  }
  return out;
}

/** StageGeometry view of the layout (walls, spawns, bounds) for the shared room code. */
export function agawanGeometry(l: AgawanLayout): StageGeometry {
  return {
    stage: AGAWAN.id,
    walls: l.walls,
    start: null, finish: null, safe: null,
    bounds: l.bounds,
    // Team A spawns 1-10, Team B 11-20, Team C 21-30 (AgawanEngine.start places each player at their own team's base).
    spawns: [...l.bases.A.spawns, ...l.bases.B.spawns, ...l.bases.C.spawns],
    benches: l.benches,
    startZ: 0, finishZ: 1,
    watcher: null,
  };
}
