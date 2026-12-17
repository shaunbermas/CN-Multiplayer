// Stage 02 · AGAWAN BASE: the Philippine Christmas street, built in code from the shared layout (no downloads).
// Every house, vehicle, stall and crate sits exactly on its collision box from packages/shared/src/agawan/layout.ts;
// decorations (parols, string lights, wires, lamps) hang above head height and never collide (pack 05 §5).
//
// Draw calls stay low for Intel Mac laptops (decision D): every solid prop is merged into ONE vertex-coloured mesh,
// every self-lit surface (windows, signs, parols, lamp heads) into ONE unlit mesh, every bulb and glow into a couple
// of point clouds, and every wire into one line set. The scene is lit by two lights; the warm look comes from the
// unlit surfaces and additive glows, not from real-time point lights.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AGAWAN, TEAMS, TEAM_SLOTS, getStage, rng, type AgawanWall, type Rect, type TeamSlot } from '@cn-trials/shared';
import art from '../../../../../blender/exports/stage02/STAGE_02_ART.json';

const layout = getStage(AGAWAN.id).agawan!.layout;
const B = layout.bounds;

/** Collects coloured geometry and merges it into one BufferGeometry (position, normal, color). */
export class Kit {
  private parts: THREE.BufferGeometry[] = [];
  private static unit = new THREE.BoxGeometry(1, 1, 1);
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  count = 0;

  /** Box centred at (x, y, z), size (sx, sy, sz), turned by ry around Y (and rx, rz when given). */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, ry = 0, rx = 0, rz = 0): this {
    this.e.set(rx, ry, rz);
    this.m.compose(this.v.set(x, y, z), this.q.setFromEuler(this.e), this.s.set(sx, sy, sz));
    return this.add(Kit.unit, this.m, color);
  }

  /** Any geometry with a transform. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.ColorRepresentation): this {
    let c = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(c.attributes)) if (k !== 'position' && k !== 'normal') c.deleteAttribute(k);
    if (!c.getAttribute('normal')) c.computeVertexNormals();
    c.applyMatrix4(m);
    const col = new THREE.Color(color);
    const n = c.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
    c.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    c.clearGroups();
    this.parts.push(c);
    this.count++;
    return this;
  }

  private built: THREE.BufferGeometry | null = null;

  /**
   * Merges the parts once and returns the same geometry on every later call. The street build is cached across
   * scene mounts, so a second mount (switching from Stage 01 to Stage 02) must get the full street back, not an
   * empty merge. Disposing the result on unmount only frees its GPU buffers; three.js uploads it again when the
   * mesh renders next time.
   */
  build(): THREE.BufferGeometry {
    if (this.built) return this.built;
    const g = this.parts.length ? mergeGeometries(this.parts, false)! : new THREE.BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    g.computeBoundingSphere();
    this.built = g;
    return g;
  }
}

/** Point cloud collector (bulbs and glows): position, colour, per-point size. */
export class Dots {
  pos: number[] = [];
  col: number[] = [];
  size: number[] = [];
  private c = new THREE.Color();
  add(x: number, y: number, z: number, color: THREE.ColorRepresentation, size: number): void {
    this.c.set(color);
    this.pos.push(x, y, z); this.col.push(this.c.r, this.c.g, this.c.b); this.size.push(size);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('size', new THREE.Float32BufferAttribute(this.size, 1));
    g.computeBoundingSphere();
    return g;
  }
}

export type AtlasCell = keyof typeof art.atlas.cells;
const CELLS = art.atlas.cells as Record<AtlasCell, number[]>;
/** Decision 079: the jeepney livery (tools/stage02/generate_jeepney_art.py); the front cell is split into the
 *  windscreen (top 40 %) and the grille (bottom 60 %), which sit on different planes of the body. */
export type JeepCell = 'side' | 'back' | 'windscreen' | 'grille';
const JEEP_CELLS: Record<string, number[]> = (() => {
  const c = (art as unknown as { jeepney: { cells: Record<'side' | 'front' | 'back', number[]> } }).jeepney.cells;
  const [u0, v0, u1, v1] = c.front, vs = v0 + (v1 - v0) * 0.6;
  return { side: c.side, back: c.back, windscreen: [u0, vs, u1, v1], grille: [u0, v0, u1, vs] };
})();

/**
 * Textured quads that all sample ONE atlas (blender/exports/stage02/T02_StreetAtlas.webp, decision 050): capiz windows,
 * grilles, doors, tin roofs, plaster, signs, gift wrap, chalk. Low-poly boxes keep their vertex colour; the detail
 * comes from these quads laid a centimetre in front. Two of these collectors make two draw calls (lit by the scene,
 * and self-lit for windows and signs).
 */
export class Decals {
  /** Decision 079: a Decals can sample another texture (the jeepney livery) with its own cell table. */
  constructor(private cells: Record<string, number[]> = CELLS) {}
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private m = new THREE.Matrix4();
  private nm = new THREE.Matrix3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  count = 0;

  /** A unit quad in the XY plane facing +Z, transformed by m. */
  add(m: THREE.Matrix4, cell: AtlasCell | JeepCell, color: THREE.ColorRepresentation = '#ffffff', flipU = false): this {
    const c0 = this.cells[cell];
    const [u0, v0, u1, v1] = flipU ? [c0[2], c0[1], c0[0], c0[3]] : c0;
    this.nm.getNormalMatrix(m);
    const n = new THREE.Vector3(0, 0, 1).applyMatrix3(this.nm).normalize();
    this.c.set(color);
    for (const [x, y, u, v] of [[-0.5, -0.5, u0, v0], [0.5, -0.5, u1, v0], [0.5, 0.5, u1, v1], [-0.5, -0.5, u0, v0], [0.5, 0.5, u1, v1], [-0.5, 0.5, u0, v1]]) {
      const p = this.v.set(x, y, 0).applyMatrix4(m);
      this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, v); this.col.push(this.c.r, this.c.g, this.c.b);
    }
    this.count++;
    return this;
  }

  /** Upright quad centred at (x, y, z), w wide and h tall, facing yaw ry (0 faces +Z, PI/2 faces +X). */
  face(x: number, y: number, z: number, w: number, h: number, ry: number, cell: AtlasCell | JeepCell, color: THREE.ColorRepresentation = '#ffffff', flipU = false): this {
    this.e.set(0, ry, 0);
    return this.add(this.m.compose(this.v.set(x, y, z), this.q.setFromEuler(this.e), this.s.set(w, h, 1)).clone(), cell, color, flipU);
  }

  /** Decision 079: a face covered by tiles of about tw x th, so a cell keeps its real scale instead of being stretched. */
  tiledFace(x: number, y: number, z: number, w: number, h: number, ry: number, cell: AtlasCell, tw: number, th: number, color: THREE.ColorRepresentation = '#ffffff'): this {
    const nx = Math.max(1, Math.round(w / tw)), ny = Math.max(1, Math.round(h / th)), cw = w / nx, ch = h / ny;
    const ux = Math.cos(ry), uz = -Math.sin(ry);
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const t = -w / 2 + cw * (i + 0.5);
      this.face(x + ux * t, y - h / 2 + ch * (j + 0.5), z + uz * t, cw, ch, ry, cell, color);
    }
    return this;
  }

  /** The four sides of an upright box (like skin), tiled like tiledFace. */
  tiledSkin(x: number, y: number, z: number, sx: number, sy: number, sz: number, ry: number, cell: AtlasCell, tw: number, th: number, color: THREE.ColorRepresentation = '#ffffff'): this {
    const c = Math.cos(ry), s = Math.sin(ry), o = 0.012;
    for (const [lx, lz, w, a] of [[0, sz / 2 + o, sx, 0], [0, -sz / 2 - o, sx, Math.PI], [sx / 2 + o, 0, sz, Math.PI / 2], [-sx / 2 - o, 0, sz, -Math.PI / 2]] as const) {
      this.tiledFace(x + lx * c + lz * s, y, z - lx * s + lz * c, w, sy, ry + a, cell, tw, th, color);
    }
    return this;
  }

  /** Flat quad on the ground (w along X, d along Z before the turn ry); the cell's top points north (-Z). */
  ground(x: number, z: number, w: number, d: number, ry: number, cell: AtlasCell, y = 0.016, color: THREE.ColorRepresentation = '#ffffff'): this {
    this.e.set(-Math.PI / 2, ry, 0, 'YXZ');
    const m = this.m.compose(this.v.set(x, y, z), this.q.setFromEuler(this.e), this.s.set(w, d, 1)).clone();
    this.e.set(0, 0, 0, 'XYZ');
    return this.add(m, cell, color);
  }

  /** The top face of a box placed like Kit.box (same centre, size and turn), lifted just above it. */
  top(x: number, y: number, z: number, sx: number, sy: number, sz: number, cell: AtlasCell, color: THREE.ColorRepresentation = '#ffffff', ry = 0, rx = 0, rz = 0): this {
    this.e.set(rx, ry, rz);
    const m = new THREE.Matrix4().compose(this.v.set(x, y, z), this.q.setFromEuler(this.e), this.s.set(1, 1, 1));
    m.multiply(new THREE.Matrix4().makeTranslation(0, sy / 2 + 0.012, 0)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(sx, sz, 1));
    return this.add(m, cell, color);
  }

  /** Like top(), but cut into pieces about `tile` m long along the box's local X (decision 079: a roof's corrugated
   *  tin keeps its real 10 cm pitch instead of one cell stretched over a 16 m roof). */
  tiledTop(x: number, y: number, z: number, sx: number, sy: number, sz: number, cell: AtlasCell, color: THREE.ColorRepresentation, ry: number, rx: number, rz: number, tile: number, order: THREE.EulerOrder = 'XYZ'): this {
    const n = Math.max(1, Math.round(sx / tile)), w = sx / n;
    this.e.set(rx, ry, rz, order);
    const base = new THREE.Matrix4().compose(this.v.set(x, y, z), this.q.setFromEuler(this.e), this.s.set(1, 1, 1));
    for (let i = 0; i < n; i++) {
      const m = base.clone().multiply(new THREE.Matrix4().makeTranslation(-sx / 2 + w * (i + 0.5), sy / 2 + 0.012, 0))
        .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(w, sz, 1));
      this.add(m, cell, color);
    }
    this.e.set(0, 0, 0, 'XYZ');
    return this;
  }

  /** The four sides (and optionally the top) of an upright box turned by ry. */
  skin(x: number, y: number, z: number, sx: number, sy: number, sz: number, ry: number, cell: AtlasCell, topCell?: AtlasCell, color: THREE.ColorRepresentation = '#ffffff'): this {
    const c = Math.cos(ry), s = Math.sin(ry), o = 0.012;
    // local +Z face, -Z, +X, -X
    for (const [lx, lz, w, a] of [[0, sz / 2 + o, sx, 0], [0, -sz / 2 - o, sx, Math.PI], [sx / 2 + o, 0, sz, Math.PI / 2], [-sx / 2 - o, 0, sz, -Math.PI / 2]] as const) {
      this.face(x + lx * c + lz * s, y, z - lx * s + lz * c, w, sy, ry + a, cell, color);
    }
    if (topCell) this.top(x, y, z, sx, sy, sz, topCell, color, ry);
    return this;
  }

  private built: THREE.BufferGeometry | null = null;
  /** Same caching rule as Kit.build(): later mounts get the same full geometry back. */
  build(): THREE.BufferGeometry {
    if (this.built) return this.built;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    this.built = g;
    return g;
  }
}

// ---- palettes (muted for night: the warm light comes from windows, parols and bulbs)
const WALLS = ['#e8c46a', '#8fd1a8', '#f0a3a3', '#9cc7e8', '#f3e3c3', '#e59a5c', '#c9a6e0', '#a8d672', '#f2d0a4', '#7fc4c0']; // PH house colours: bright pastels
const TRIM = ['#f1ebe0', '#8f6e52', '#5d6f7a', '#a24f3c', '#ece3cf'];
const ROOFS = ['#7d3b2c', '#3d5a60', '#5f5a57', '#8a4b2a', '#4a4f6b', '#6b6f73'];
const WINDOW_WARM = ['#ffd27a', '#ffc35e', '#ffe2a6', '#ffb86b', '#fff0c8'];
const AWNINGS = ['#c43b3b', '#2f7f6f', '#d9a531', '#2e5d9a', '#b0467c'];
export const PAROL = ['#ff4d4d', '#ffd84a', '#5ad1ff', '#7dff8a', '#ff7ad9', '#ffffff', '#ffa040', '#a98bff'];
export const BULB = ['#ffd27a', '#ff6b6b', '#6be2ff', '#9dff7a', '#ff9ef0', '#fff4d6'];

const isShellEdge = (w: Rect, face: 'n' | 's' | 'w' | 'e') =>
  (face === 'w' && w.minX <= B.minX + 0.01) || (face === 'e' && w.maxX >= B.maxX - 0.01) || (face === 'n' && w.minZ <= B.minZ + 0.01) || (face === 's' && w.maxZ >= B.maxZ - 0.01);

/** Is (x, z) inside a solid (non-fence) wall, grown by `pad`? */
export function insideSolid(x: number, z: number, pad = 0): AgawanWall | null {
  for (const w of layout.walls) {
    if (w.kind === 'fence') continue;
    if (x >= w.minX - pad && x <= w.maxX + pad && z >= w.minZ - pad && z <= w.maxZ + pad) return w;
  }
  return null;
}

/** Walks from (x, z) along (dx, dz) until it meets a house or the shell (max m); null if nothing is hit. */
export function rayToHouse(x: number, z: number, dx: number, dz: number, max: number): { x: number; z: number; d: number } | null {
  for (let d = 0.5; d <= max; d += 0.25) {
    const px = x + dx * d, pz = z + dz * d;
    const w = insideSolid(px, pz);
    if (w && (w.kind === 'house' || w.kind === 'shell')) return { x: px, z: pz, d };
  }
  return null;
}

/**
 * Splits a house face (extended by `ext` at both ends) into runs that open onto a street and runs that face another
 * house within `max` m (an alley or lane). Rays are cast every 0.5 m along the face, so a face that only partly borders
 * an alley (a side alley opening into it) gets its kerb and gutter only where it faces the street. `d` is the widest
 * gap of a closed run.
 */
export function faceRuns(w: Rect, f: 'n' | 's' | 'w' | 'e', ext: number, max: number): { a: number; b: number; open: boolean; d: number; house: boolean }[] {
  const along = f === 'n' || f === 's';
  const lo = (along ? w.minX : w.minZ) - ext, hi = (along ? w.maxX : w.maxZ) + ext;
  const ox = f === 'w' ? -1 : f === 'e' ? 1 : 0, oz = f === 'n' ? -1 : f === 's' ? 1 : 0;
  const fx = f === 'w' ? w.minX : w.maxX, fz = f === 'n' ? w.minZ : w.maxZ;
  const runs: { a: number; b: number; open: boolean; d: number; house: boolean }[] = [];
  const n = Math.max(1, Math.round((hi - lo) / 0.5));
  for (let i = 0; i < n; i++) {
    const a = lo + (hi - lo) * i / n, b = lo + (hi - lo) * (i + 1) / n, m = (a + b) / 2;
    const hit = along ? rayToHouse(m, fz + oz * 0.1, 0, oz, max) : rayToHouse(fx + ox * 0.1, m, ox, 0, max);
    const house = !!hit && insideSolid(hit.x, hit.z)?.kind === 'house';
    const last = runs[runs.length - 1];
    if (last && last.open === !hit && last.house === house) { last.b = b; if (hit) last.d = Math.max(last.d, hit.d); }
    else runs.push({ a, b, open: !hit, d: hit ? hit.d : 0, house });
  }
  return runs;
}

/** A five-pointed star outline (radius r) as an extruded solid, centred, facing +Z. */
export function starGeometry(r: number, depth: number, inner = 0.45): THREE.BufferGeometry {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * inner : r;
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Houses: each house block is cut into row houses (5 to 8 m wide) with their own colour, height, roof, windows,
// door and Christmas lights. Faces against the block's outer shell are never seen, so they get no detail.

interface Unit { r: Rect; h: number; wall: string; trim: string; roof: string; edge: Record<'n' | 's' | 'w' | 'e', boolean> }

function splitBlock(w: AgawanWall, rand: () => number): Unit[] {
  const cut = (a: number, b: number): number[] => {
    const len = b - a, n = Math.max(1, Math.round(len / (5 + rand() * 2.5)));
    const out = [a];
    for (let i = 1; i < n; i++) out.push(a + (len * i) / n + (rand() - 0.5) * Math.min(1.2, len / n / 4));
    out.push(b);
    return out;
  };
  const xs = cut(w.minX, w.maxX), zs = cut(w.minZ, w.maxZ);
  const units: Unit[] = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const r: Rect = { id: `${w.id}_${i}_${j}`, minX: xs[i], maxX: xs[i + 1], minZ: zs[j], maxZ: zs[j + 1] };
    const edge = { w: i === 0 && !isShellEdge(w, 'w'), e: i === xs.length - 2 && !isShellEdge(w, 'e'), n: j === 0 && !isShellEdge(w, 'n'), s: j === zs.length - 2 && !isShellEdge(w, 's') };
    const perimeter = edge.w || edge.e || edge.n || edge.s;
    units.push({
      r, edge,
      h: perimeter ? 4.4 + rand() * 2.2 : 4.6,
      wall: WALLS[Math.floor(rand() * WALLS.length)], trim: TRIM[Math.floor(rand() * TRIM.length)], roof: ROOFS[Math.floor(rand() * ROOFS.length)],
    });
  }
  return units;
}

export interface StreetBuild { solid: Kit; glow: Kit; decals: Decals; lit: Decals; /** Decision 079: the jeepney livery (own texture). */ jeep: Decals; bulbs: Dots; halos: Dots; wires: number[]; pools: { x: number; z: number; r: number; color: string }[];
  /** Decision 055: glossy wet surfaces (gutters). */
  wet: Kit; poles: PoleInfo[] }

function houses(k: StreetBuild, rand: () => number): void {
  for (const w of layout.walls) {
    if (w.kind !== 'house') continue;
    for (const u of splitBlock(w, rand)) house(k, u, rand);
  }
}

function house(k: StreetBuild, u: Unit, rand: () => number): void {
  const { r, h } = u;
  const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2, sx = r.maxX - r.minX, sz = r.maxZ - r.minZ;
  const g1 = 3.0; // ground floor height
  k.solid.box(cx, g1 / 2, cz, sx, g1, sz, u.wall);
  // Upper floor: a slightly different shade, set on a trim band.
  const upper = new THREE.Color(u.wall).multiplyScalar(0.9 + rand() * 0.15);
  k.solid.box(cx, g1 + (h - g1) / 2, cz, sx - 0.02, h - g1, sz - 0.02, upper);
  k.solid.box(cx, g1, cz, sx + 0.12, 0.16, sz + 0.12, u.trim);
  // Corrugated roof: a sloped slab with an overhang, plus a ridge.
  const flatRoof = rand() < 0.35;
  if (flatRoof) {
    k.solid.box(cx, h + 0.35, cz, sx + 0.1, 0.7, sz + 0.1, u.wall); // parapet
    k.solid.box(cx, h + 0.72, cz, sx + 0.2, 0.06, sz + 0.2, u.trim);
  } else {
    const alongX = sx >= sz;
    const span = alongX ? sz : sx, run = alongX ? sx : sz;
    const pitch = 0.32, half = span / 2 + 0.45, rise = Math.tan(pitch) * half;
    for (const side of [-1, 1]) {
      const off = (half / 2) * Math.cos(pitch) * side;
      if (alongX) {
        k.solid.box(cx, h + rise / 2, cz + off, run + 0.8, 0.08, half / Math.cos(pitch), u.roof, 0, pitch * side);
        k.decals.tiledTop(cx, h + rise / 2, cz + off, run + 0.8, 0.08, half / Math.cos(pitch), 'tin', u.roof, 0, pitch * side, 0, 1.6);
      } else {
        k.solid.box(cx + off, h + rise / 2, cz, half / Math.cos(pitch), 0.08, run + 0.8, u.roof, 0, 0, -pitch * side);
        k.decals.tiledTop(cx + off, h + rise / 2, cz, run + 0.8, 0.08, half / Math.cos(pitch), 'tin', u.roof, Math.PI / 2, pitch * side, 0, 1.6, 'YXZ');
      }
    }
    // gable fill (a low box under the slopes)
    k.solid.box(cx, h + rise * 0.3, cz, sx - 0.1, rise * 0.6, sz - 0.1, upper);
  }
  // Facades that face the street.
  const faces: { f: 'n' | 's' | 'w' | 'e'; len: number; ox: number; oz: number; tx: number; tz: number; ry: number }[] = [
    { f: 'n', len: sx, ox: cx, oz: r.minZ, tx: 1, tz: 0, ry: Math.PI },
    { f: 's', len: sx, ox: cx, oz: r.maxZ, tx: 1, tz: 0, ry: 0 },
    { f: 'w', len: sz, ox: r.minX, oz: cz, tx: 0, tz: 1, ry: -Math.PI / 2 },
    { f: 'e', len: sz, ox: r.maxX, oz: cz, tx: 0, tz: 1, ry: Math.PI / 2 },
  ];
  let doorDone = false;
  for (const F of faces) {
    if (!u.edge[F.f]) continue;
    const nx = F.f === 'w' ? -1 : F.f === 'e' ? 1 : 0, nz = F.f === 'n' ? -1 : F.f === 's' ? 1 : 0;
    const at = (t: number, y: number, out: number) => [F.ox + F.tx * t + nx * out, y, F.oz + F.tz * t + nz * out] as const;
    // Plaster (or bare hollow blocks) over the low-poly walls: stains, cracks and rain streaks from the atlas.
    // Decision 079: no more one plaster cell stretched over the whole facade (the owner saw it as low quality and
    // stretched). The painted render now comes from the world-space surface detail on the walls themselves; bare
    // hollow-block ground floors keep their blocks, tiled at their real size (a cell is 3 blocks wide, 8 high).
    if (rand() < 0.25) { const [x, , z] = at(0, 0, 0.012); k.decals.tiledFace(x, g1 / 2, z, F.len, g1, F.ry, 'blocks', 1.2, 1.5, u.wall); }
    const n = Math.max(1, Math.floor((F.len - 1) / 2.3));
    // A few ground floors hang a big parol in front of a window, or are a closed shop.
    const shop = F.len > 5 ? rand() : 1;
    const tarpAt = F.len > 4.5 && h > 4.3 && rand() < 0.12 ? Math.floor(n / 2) : -1;
    const doorAt = !doorDone && F.len > 3.5 ? Math.floor(rand() * n) : -1;
    for (let i = 0; i < n; i++) {
      const t = -F.len / 2 + (F.len / n) * (i + 0.5);
      if (i === doorAt) {
        doorDone = true;
        const [x, , z] = at(t, 0, 0.04);
        k.solid.box(x, 1.05, z, F.tx ? 1.0 : 0.08, 2.1, F.tz ? 1.0 : 0.08, '#4a3020');
        const [dx, , dz] = at(t, 0, 0.085);
        if (shop < 0.1) k.decals.face(dx, 1.05, dz, 1.0, 2.1, F.ry, 'shutter');
        else k.decals.face(dx, 1.05, dz, 1.0, 2.1, F.ry, 'door', '#e8ddd0');
        const [lx, , lz] = at(t, 0, 0.06);
        k.lit.face(lx, 2.27, lz, 0.95, 0.26, F.ry, 'transom'); // transom light
        // a Christmas wreath on some doors (owner, 2 Dec 2026: "not too much, make sure it's clean")
        if (rand() < 0.5) { // decision 058: a few more wreaths
          const [wx0, , wz0] = at(t, 0, 0.11);
          k.solid.add(WREATH, new THREE.Matrix4().compose(new THREE.Vector3(wx0, 1.55, wz0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, F.ry, 0)), new THREE.Vector3(1, 1, 1)), '#2f6b3a');
          k.solid.box(wx0 + nx * 0.03, 1.36, wz0 + nz * 0.03, 0.16, 0.08, 0.04, '#c9302c', F.ry);
          for (let j = 0; j < 6; j++) {
            const a = (j / 6) * Math.PI * 2;
            k.bulbs.add(wx0 + F.tx * Math.cos(a) * 0.2 + nx * 0.05, 1.55 + Math.sin(a) * 0.2, wz0 + F.tz * Math.cos(a) * 0.2 + nz * 0.05, j % 2 ? '#ffd27a' : '#ff6b6b', 0.1);
          }
        }
        // awning over the door
        if (rand() < 0.65) {
          const [ax, , az] = at(t, 0, 0.55);
          k.solid.box(ax, 2.55, az, F.tx ? 1.9 : 1.1, 0.06, F.tz ? 1.9 : 1.1, AWNINGS[Math.floor(rand() * AWNINGS.length)], 0, F.tz ? 0.25 * nx : 0, F.tx ? -0.25 * nz : 0);
        }
        // a wall lamp beside the door: warm pool on the street
        const [wx, , wz] = at(t + 0.9, 0, 0.18);
        k.glow.box(wx, 2.45, wz, 0.22, 0.28, 0.22, '#ffe7b0');
        k.halos.add(wx, 2.45, wz, '#ffcf8a', 2.2);
        const [px, , pz] = at(t, 0, 2.2);
        k.pools.push({ x: px, z: pz, r: 3.2, color: '#ffb562' });
      } else {
        const lit = rand() < 0.7;
        const [x, , z] = at(t, 0, 0.03);
        if (shop > 0.1 && shop < 0.3 && i === (doorAt + 1) % n) {
          // a lit window with one big parol hanging in front of it (owner, 27 Nov 2026: no walls of stars)
          k.lit.face(x, 1.55, z, 1.0, 0.95, F.ry, 'curtain');
          const [hx, , hz] = at(t, 0, 0.45);
          parol(k, hx, 2.35, hz, F.ry, PAROL[Math.floor(rand() * PAROL.length)], 0.75, rand);
          k.pools.push({ x: hx, z: hz, r: 2.6, color: '#ffb36a' });
        } else if (lit) k.lit.face(x, 1.55, z, 1.0, 0.95, F.ry, rand() < 0.2 ? 'curtain' : 'capiz', WINDOW_WARM[Math.floor(rand() * WINDOW_WARM.length)]);
        else k.decals.face(x, 1.55, z, 1.0, 0.95, F.ry, 'grille');
        k.solid.box(x + nx * 0.03, 1.02, z + nz * 0.03, F.tx ? 1.2 : 0.12, 0.08, F.tz ? 1.2 : 0.12, u.trim); // sill
      }
      if (h > 4.3) {
        const lit = rand() < 0.55;
        const [x, , z] = at(t, 0, 0.03);
        const wy = g1 + (h - g1) * 0.5;
        if (i === tarpAt) k.decals.face(x, wy, z, 1.9, 1.3, F.ry, 'tarp'); // a barangay greeting tarpaulin
        else if (lit) k.lit.face(x, wy, z, 1.0, 0.9, F.ry, rand() < 0.3 ? 'capizParol' : 'capiz', WINDOW_WARM[Math.floor(rand() * WINDOW_WARM.length)]);
        else k.decals.face(x, wy, z, 1.0, 0.9, F.ry, 'grille');
        // shutters
        k.solid.box(x + F.tx * 0.62, g1 + (h - g1) * 0.5, z + F.tz * 0.62, F.tx ? 0.2 : 0.08, 0.9, F.tz ? 0.2 : 0.08, u.trim);
        k.solid.box(x - F.tx * 0.62, g1 + (h - g1) * 0.5, z - F.tz * 0.62, F.tx ? 0.2 : 0.08, 0.9, F.tz ? 0.2 : 0.08, u.trim);
        // a small parol in some upper windows
        if (lit && rand() < 0.25) {
          const [sx2, , sz2] = at(t, 0, 0.25);
          const col = PAROL[Math.floor(rand() * PAROL.length)];
          k.glow.add(SMALL_STAR, new THREE.Matrix4().compose(new THREE.Vector3(sx2, g1 + (h - g1) * 0.5, sz2), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, F.ry, 0)), new THREE.Vector3(1, 1, 1)), col);
          k.halos.add(sx2, g1 + (h - g1) * 0.5, sz2, col, 1.4);
        }
      }
    }
    // One parol hanging from the eave on a few facades, between two upper windows (owner, 2 Dec 2026: parols on the
    // houses too, not only on the wires).
    if (n >= 2 && h > 4.3 && rand() < 0.27) { // decision 058: ~20% more parols
      const [px, , pz] = at(-F.len / 2 + F.len / n, 0, 0.35);
      k.solid.box(px, h - 0.35, pz, 0.03, 0.4, 0.03, '#3a3632');
      parol(k, px, h - 1.0, pz, F.ry, PAROL[Math.floor(rand() * PAROL.length)], 0.6, rand);
    }
    // Christmas lights along the eaves of about half the facades (clean, not on every house).
    if (rand() < 0.5) continue;
    const bulbs = Math.floor(F.len / 0.45);
    const palette = rand() < 0.5 ? BULB : ['#ffd27a', '#fff4d6'];
    for (let i = 0; i <= bulbs; i++) {
      const t = -F.len / 2 + (F.len * i) / bulbs;
      const sag = 0.12 * Math.abs(Math.sin((i / bulbs) * Math.PI * Math.max(1, Math.round(F.len / 2.5))));
      const [x, y, z] = at(t, h - 0.15 - sag, 0.12);
      k.bulbs.add(x, y, z, palette[i % palette.length], 0.16);
    }
  }
}

const SMALL_STAR = starGeometry(0.32, 0.05);
const WREATH = new THREE.TorusGeometry(0.2, 0.06, 4, 12);
const PAROL_STAR = starGeometry(0.55, 0.08);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 10);
const OCT = new THREE.CylinderGeometry(1, 1, 1, 8);
const CONE14 = new THREE.ConeGeometry(1, 1, 14);
const SPHERE = new THREE.IcosahedronGeometry(1, 1);
const CONE = new THREE.ConeGeometry(1, 1, 10);

/** One hanging parol: star, optional ring, three tails. (x, y, z) is the star's centre; it faces along `ry`. */
function parol(k: StreetBuild, x: number, y: number, z: number, ry: number, color: string, scale: number, rand: () => number): void {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0));
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(scale, scale, scale));
  k.glow.add(PAROL_STAR, m, color);
  rand(); // (the ring parols were dropped: owner, 2 Dec 2026, too much hanging clutter)
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  for (const t of [-0.18, 0, 0.18]) {
    const len = (t === 0 ? 0.9 : 0.7) * scale;
    k.glow.box(x + right.x * t * scale, y - 0.45 * scale - len / 2, z + right.z * t * scale, 0.05 * scale, len, 0.02, color, ry);
  }
  k.halos.add(x, y, z, color, 3.2 * scale);
}

/** A wire between two anchors with bulbs (and optionally parols and drops) along a catenary sag. */
function strand(k: StreetBuild, a: THREE.Vector3, b: THREE.Vector3, sag: number, rand: () => number, opts: { parols?: number; drops?: boolean; palette?: string[] } = {}): void {
  const len = a.distanceTo(b);
  const n = Math.max(4, Math.floor(len / 0.4));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0)));
  }
  for (let i = 0; i < n; i++) k.wires.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
  const pal = opts.palette ?? BULB;
  for (let i = 1; i < n; i++) k.bulbs.add(pts[i].x, pts[i].y - 0.05, pts[i].z, pal[i % pal.length], 0.18);
  const ry = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2; // the star faces along the street (across the wire)
  const np = opts.parols ?? 0;
  for (let j = 0; j < np; j++) {
    const t = (j + 1) / (np + 1) + (rand() - 0.5) * 0.08;
    const p = new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0));
    const scale = 0.9 + rand() * 0.7;
    parol(k, p.x, p.y - 0.75 * scale, p.z, ry - Math.PI / 2, PAROL[Math.floor(rand() * PAROL.length)], scale, rand);
  }
  if (opts.drops) {
    // Vertical light drops (the pack's reference photo 1): short columns of bulbs hanging from the wire.
    for (let i = 3; i < n - 2; i += 3) {
      const len2 = 0.5 + rand() * 0.9;
      for (let d = 0.2; d < len2; d += 0.16) k.bulbs.add(pts[i].x, pts[i].y - d, pts[i].z, '#fff1cf', 0.13);
    }
  }
}

function overhead(k: StreetBuild, rand: () => number): void {
  // A few cross-street light strands along the three main streets (owner, 2 Dec 2026: "reduce the hanging clutter"):
  // one every ~16 m, one parol each on every other strand, no drop columns and no zig-zag strands. The utility poles'
  // wires carry the rest of the overhead look.
  for (const r of layout.routes) {
    let n = 0;
    for (let s = 0; s < r.points.length - 1; s++) {
      const [x0, z0] = r.points[s], [x1, z1] = r.points[s + 1];
      const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len;
      for (let d = 7; d < len - 4; d += 16) {
        const px = x0 + ux * d, pz = z0 + uz * d;
        if (TEAM_SLOTS.some((t) => Math.hypot(px - layout.bases[t].x, pz - layout.bases[t].z) < 8)) continue;
        if (k.poles.some((p) => Math.hypot(p.x - px, p.z - pz) < 4.5)) continue; // a pole's wires already cross here
        const L = rayToHouse(px, pz, -uz, ux, 16), R = rayToHouse(px, pz, uz, -ux, 16);
        if (!L || !R) continue;
        const ya = 5.6 + rand() * 0.6, yb = 5.6 + rand() * 0.6;
        strand(k, new THREE.Vector3(L.x, ya, L.z), new THREE.Vector3(R.x, yb, R.z), 0.6 + rand() * 0.4, rand, { parols: n++ % 3 === 2 ? 0 : 1 }); // 2 in 3 (decision 058)
      }
    }
  }
}

/** Where the plaza tree's light strands start (just under its star); utility poles read it too. */
export const TREE_TOP = new THREE.Vector3(0, 9.0, 0);

/**
 * Plaza (decision 055, owner 2 Dec 2026: "the center of attention ... move the biggest christmas tree there then
 * connect the lights ... so that all decorations starts from the middle"). The biggest tree stands on a stepped
 * octagonal planter in the middle of the round plaza, dressed in a spiral of bulbs, ornaments, little parols and a
 * big star. Light strands fan out from just under the star to every house around the plaza and to the first utility
 * pole of each street, and a ring of flush ground lights traces the plaza's edge.
 */
function plaza(k: StreetBuild, rand: () => number): void {
  const t = layout.walls.find((w) => w.kind === 'tree')!;
  const tx = (t.minX + t.maxX) / 2, tz = (t.minZ + t.maxZ) / 2, half = (t.maxX - t.minX) / 2;
  TREE_TOP.set(tx, 9.0, tz);
  // stepped octagonal planter that fills the collision box (flat sides face the axes)
  const oct = (r: number, h: number, y: number, col: string) =>
    k.solid.add(OCT, new THREE.Matrix4().compose(new THREE.Vector3(tx, y, tz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 8, 0)), new THREE.Vector3(r, h, r)), col);
  const R = half / Math.cos(Math.PI / 8); // circumradius whose flats touch the box
  oct(R, 0.5, 0.25, '#8c8577');
  oct(R + 0.04, 0.06, 0.53, '#d8cfbd');
  oct(R * 0.78, 0.45, 0.78, '#a2402f');   // the red upper step
  oct(R * 0.8, 0.05, 1.02, '#e6dcc6');
  for (let i = 0; i < 8; i++) { // gold trim band on the upper step
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    k.glow.box(tx + Math.cos(a) * R * 0.74, 0.8, tz + Math.sin(a) * R * 0.74, 0.9, 0.06, 0.02, '#ffcf6a', -a + Math.PI / 2);
  }
  k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(tx, 1.4, tz), new THREE.Quaternion(), new THREE.Vector3(0.26, 0.9, 0.26)), '#5a3b26');
  // the tree: five tiers, the lowest well above head height so contestants at the planter never clip it
  const tiers = [[2.3, 3.0, 3.0], [1.95, 2.6, 4.6], [1.6, 2.3, 6.0], [1.2, 2.0, 7.2], [0.8, 1.6, 8.2]] as const;
  tiers.forEach(([r, h, y], i) => {
    k.solid.add(CONE14, new THREE.Matrix4().compose(new THREE.Vector3(tx, y, tz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, i * 0.4, 0)), new THREE.Vector3(r, h, r)), i % 2 ? '#1f5a33' : '#235f37');
  });
  const radiusAt = (y: number) => {
    let r = 0;
    for (const [tr, th, ty] of tiers) { const lo = ty - th / 2, hi = ty + th / 2; if (y >= lo && y <= hi) r = Math.max(r, tr * (1 - (y - lo) / th)); }
    return r;
  };
  // spiral of bulbs (two interleaved spirals, warm and coloured)
  for (const [n, turns, phase, pal] of [[420, 11, 0, BULB], [300, 9, Math.PI, ['#fff1cf', '#ffd27a']]] as const) {
    for (let i = 0; i < n; i++) {
      const f = i / n, y = 1.65 + f * 7.2, rr = radiusAt(y) * 0.92 + 0.08;
      const a = f * Math.PI * 2 * turns + phase;
      k.bulbs.add(tx + Math.cos(a) * rr, y, tz + Math.sin(a) * rr, pal[i % pal.length], 0.2);
    }
  }
  // ornaments
  for (let i = 0; i < 64; i++) {
    const y = 1.8 + rand() * 6.6, rr = radiusAt(y) * 0.9 + 0.06, a = rand() * Math.PI * 2;
    k.solid.add(SPHERE, new THREE.Matrix4().compose(new THREE.Vector3(tx + Math.cos(a) * rr, y, tz + Math.sin(a) * rr), new THREE.Quaternion(), new THREE.Vector3(0.14, 0.14, 0.14)), ['#c9302c', '#e8b923', '#2f6fb3', '#c0c0c0', '#b23a8a'][i % 5]);
  }
  // little parols hung all over the tree
  for (let i = 0; i < 14; i++) {
    const y = 2.0 + (i / 14) * 6.2, rr = radiusAt(y) + 0.12, a = i * 2.4;
    const col = PAROL[i % PAROL.length];
    k.glow.add(SMALL_STAR, new THREE.Matrix4().compose(new THREE.Vector3(tx + Math.cos(a) * rr, y, tz + Math.sin(a) * rr), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a + Math.PI / 2, 0)), new THREE.Vector3(0.85, 0.85, 0.85)), col);
    k.halos.add(tx + Math.cos(a) * rr, y, tz + Math.sin(a) * rr, col, 1.3);
  }
  // the big star, with a ring parol behind it
  const top = new THREE.Vector3(tx, 9.75, tz);
  for (const ry of [0, Math.PI / 2]) k.glow.add(starGeometry(0.85, 0.14), new THREE.Matrix4().compose(top, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1)), '#ffe066');
  k.glow.add(new THREE.TorusGeometry(1.05, 0.05, 4, 32), new THREE.Matrix4().compose(top, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)), '#fff2c0');
  k.halos.add(top.x, top.y, top.z, '#ffd84a', 8);
  k.pools.push({ x: tx, z: tz, r: 4.2, color: '#ffcf70' });
  // presents on the planter's ledge, all the way round
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.2, sz = 0.32 + rand() * 0.22, h = 0.26 + rand() * 0.24;
    present(k, tx + Math.cos(a) * R * 0.88, 0.56 + h / 2, tz + Math.sin(a) * R * 0.88, sz, h, rand(), rand);
  }
  // Strands from under the star fanning out to every house around the plaza (the canopy over the plaza).
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.35;
    const hit = rayToHouse(tx, tz, Math.cos(a), Math.sin(a), 30);
    if (!hit || hit.d < 6) continue;
    const from = TREE_TOP.clone().add(new THREE.Vector3(Math.cos(a) * 0.5, -0.3 * (i % 2), Math.sin(a) * 0.5));
    strand(k, from, new THREE.Vector3(hit.x, 5.2 + rand() * 0.8, hit.z), 0.8 + hit.d * 0.035, rand, { parols: i % 2 ? 0 : 1 });
  }
  // flush ground lights tracing the plaza's edge, and a warm ring of light on the paving
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const x = tx + Math.cos(a) * 8.1, z = tz + Math.sin(a) * 8.1;
    k.glow.box(x, 0.012, z, 0.22, 0.02, 0.22, i % 2 ? '#fff1cf' : '#ffd27a', -a);
    k.halos.add(x, 0.12, z, '#ffd8a0', 0.9);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Utility poles (decision 055, owner 2 Dec 2026: "Add some street lights. Since philippines has does wherein we have
// electricity wire cable poles across the street"). Concrete poles stand along every main street, just inside the
// house fronts (so they add no collision), each with crossarms and insulators, some with a transformer can, and a
// street light on an arm over the road. Power lines and a sagging bundle of telecom cables run pole to pole, service
// drops cross the street to the houses opposite, and Christmas strands from the plaza tree reach the first pole of
// each street. Everything joins the existing merged meshes and the one line set: no extra draw calls.

export interface PoleInfo { x: number; z: number; ry: number; out: [number, number] }

/** Is the straight line between two points clear of houses and the shell (sampled every 0.5 m)? */
function clearLine(ax: number, az: number, bx: number, bz: number): boolean {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5);
  for (let i = 1; i < n; i++) {
    const w = insideSolid(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n);
    if (w && (w.kind === 'house' || w.kind === 'shell')) return false;
  }
  return true;
}

/**
 * Owner, 2 Dec 2026: "the electrical pole, why is it inside the houses. It should be in the gutter corners. add this
 * in most places instead of the decorations." The poles come from the shared layout (solid, in the gutter at the house
 * blocks' corners and along long faces). Each one links to its nearest neighbours that it can see over the street
 * (power lines plus the telecom bundle), drops a service cable to the house across the street, and hangs a street
 * light out over the road.
 */
function utilityPoles(k: StreetBuild, rand: () => number): PoleInfo[] {
  const all: PoleInfo[] = layout.poles.map((p) => ({ x: p.x, z: p.z, ry: Math.atan2(p.ox, p.oz), out: [p.ox, p.oz] as [number, number] }));
  all.forEach((p, i) => pole2(k, p, i, rand));
  // wires: each pole to its two nearest visible neighbours within 17 m (no duplicates)
  const linked = new Set<string>();
  all.forEach((p, i) => {
    const near = all.map((q, j) => ({ j, d: Math.hypot(q.x - p.x, q.z - p.z) }))
      .filter((o) => o.j !== i && o.d < 17 && clearLine(p.x, p.z, all[o.j].x, all[o.j].z))
      .sort((m, n) => m.d - n.d).slice(0, 2);
    for (const { j } of near) {
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      if (linked.has(key)) continue;
      linked.add(key);
      span(k, p, all[j], rand);
    }
  });
  // one service drop per pole to the house across the street
  for (const p of all) {
    const hit = rayToHouse(p.x + p.out[0], p.z + p.out[1], p.out[0], p.out[1], 14);
    if (!hit || hit.d < 3) continue;
    cable(k, new THREE.Vector3(p.x + p.out[0] * 0.3, 7.55, p.z + p.out[1] * 0.3), new THREE.Vector3(hit.x, 4.6 + rand() * 0.6, hit.z), 0.35 + rand() * 0.3, 8);
  }
  // Christmas strands from the plaza tree to the four nearest poles (the tree stays the centre of the lights)
  const fromTree = [...all].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)).slice(0, 4);
  for (const p of fromTree) {
    strand(k, TREE_TOP.clone(), new THREE.Vector3(p.x, 6.4, p.z), 1.4, rand, { parols: 1, palette: ['#fff4d6', '#ffd27a', '#ff6b6b'] });
  }
  return all;
}

/** A sagging cable (no bulbs) in the shared line set: n segments of a catenary-like curve. */
function cable(k: StreetBuild, a: THREE.Vector3, b: THREE.Vector3, sag: number, n = 10): void {
  let px = a.x, py = a.y, pz = a.z;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t), z = a.z + (b.z - a.z) * t;
    k.wires.push(px, py, pz, x, y, z);
    px = x; py = y; pz = z;
  }
}

/** Wires between two neighbouring poles: three power lines on the top arm, two on the lower arm, a telecom bundle. */
function span(k: StreetBuild, a: PoleInfo, b: PoleInfo, rand: () => number): void {
  const at = (p: PoleInfo, across: number, y: number) => new THREE.Vector3(p.x + p.out[0] * (0.35 + across), y, p.z + p.out[1] * (0.35 + across));
  for (const off of [-0.7, 0, 0.7]) cable(k, at(a, off, 8.62), at(b, off, 8.62), 0.32, 12);
  for (const off of [-0.45, 0.45]) cable(k, at(a, off, 7.78), at(b, off, 7.78), 0.42, 12);
  // the telecom bundle: four cables sagging more, slightly apart (the familiar tangle)
  for (let i = 0; i < 4; i++) cable(k, at(a, 0.15 + i * 0.05, 6.15 + i * 0.07), at(b, 0.15 + i * 0.04, 6.1 + i * 0.08), 0.65 + i * 0.12 + rand() * 0.1, 12);
}

/** One concrete utility pole with crossarms, insulators, a street light over the road and sometimes a transformer. */
function pole2(k: StreetBuild, p: PoleInfo, i: number, rand: () => number): void {
  const { x, z, ry } = p, [ox, oz] = p.out;
  const H = 9.1;
  k.solid.box(x, H * 0.3, z, 0.34, H * 0.6, 0.34, '#9d9a92', ry);           // tapered concrete pole: thick base
  k.solid.box(x, H * 0.8, z, 0.26, H * 0.4, 0.26, '#a8a59d', ry);           // thinner top
  k.solid.box(x, 0.9, z, 0.36, 0.12, 0.36, '#d8b84a', ry);                  // painted reflective band
  k.decals.face(x + ox * 0.18, 2.3, z + oz * 0.18, 0.22, 0.32, ry, 'plaster', '#f2f2f2'); // pole number plate
  // crossarms across the street direction... the wires run along the street, so the arms point across it
  for (const [y, w] of [[8.55, 1.8], [7.7, 1.2]] as const) {
    k.solid.box(x + ox * 0.35, y, z + oz * 0.35, 0.1, 0.1, w, '#6f5a43', ry);
    // insulators
    const n = y > 8 ? 3 : 2;
    for (let j = 0; j < n; j++) {
      const off = n === 3 ? (j - 1) * 0.7 : (j - 0.5) * 0.9;
      k.solid.box(x + ox * (0.35 + off), y + 0.1, z + oz * (0.35 + off), 0.07, 0.12, 0.07, '#e6e2d6', ry);
    }
  }
  k.solid.box(x + ox * 0.35, 8.1, z + oz * 0.35, 0.05, 0.9, 0.05, '#55534f', ry, Math.PI / 5); // arm brace
  // telecom junction box and the cable bundle's clamp
  k.solid.box(x + ox * 0.2, 5.6, z + oz * 0.2, 0.3, 0.42, 0.18, '#5d6366', ry);
  // transformer can on every third pole
  if (i % 3 === 1) {
    k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(x - oz * 0.35 + ox * 0.1, 6.9, z + ox * 0.35 + oz * 0.1), new THREE.Quaternion(), new THREE.Vector3(0.3, 1.0, 0.3)), '#7d858a');
    k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(x - oz * 0.35 + ox * 0.1, 7.43, z + ox * 0.35 + oz * 0.1), new THREE.Quaternion(), new THREE.Vector3(0.32, 0.06, 0.32)), '#5f666a');
  }
  // street light: an arm reaching out over the road, a cobra-head lamp with a warm sodium glow
  const L = 2.0, ay = 7.1;
  k.solid.box(x + ox * L / 2, ay, z + oz * L / 2, 0.08, 0.08, L, '#6b6a66', ry);
  k.solid.box(x + ox * 0.45, ay - 0.35, z + oz * 0.45, 0.06, 0.8, 0.06, '#6b6a66', ry, -0.6);
  const hx = x + ox * (L + 0.2), hz = z + oz * (L + 0.2);
  k.solid.box(hx, ay - 0.02, hz, 0.34, 0.14, 0.62, '#4f5256', ry);
  k.glow.box(hx, ay - 0.11, hz, 0.26, 0.04, 0.5, '#ffd08a', ry);
  k.halos.add(hx, ay - 0.2, hz, '#ffb45a', 3.4);
  k.pools.push({ x: hx + ox * 0.4, z: hz + oz * 0.4, r: 4.4, color: '#ffb257' });
  // a parol hung on some poles under the light (it is Christmas, but keep it clean); decision 058: a few more parols,
  // and a big wreath with a red bow and a ring of bulbs strapped round the pole on others
  const deco = rand();
  if (deco < 0.38) {
    const col = PAROL[Math.floor(rand() * PAROL.length)];
    k.glow.add(PAROL_STAR, new THREE.Matrix4().compose(new THREE.Vector3(x + ox * 0.28, 4.6, z + oz * 0.28), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(0.75, 0.75, 0.75)), col);
    k.halos.add(x + ox * 0.28, 4.6, z + oz * 0.28, col, 2.2);
  } else if (deco < 0.72) {
    const wy = 3.1, wx = x + ox * 0.24, wz = z + oz * 0.24, q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(ox, oz), 0));
    k.solid.add(WREATH, new THREE.Matrix4().compose(new THREE.Vector3(wx, wy, wz), q, new THREE.Vector3(2.1, 2.1, 1.6)), '#2f6b3a');
    k.solid.box(wx + ox * 0.08, wy - 0.42, wz + oz * 0.08, 0.3, 0.14, 0.05, '#c9302c', Math.atan2(ox, oz));
    k.solid.box(x, wy + 0.02, z, 0.38, 0.08, 0.38, '#7a2a24', ry); // the strap round the pole
    const tx = oz, tz = -ox; // across the street, in the wreath's plane
    for (let j = 0; j < 10; j++) {
      const a = (j / 10) * Math.PI * 2;
      k.bulbs.add(wx + tx * Math.cos(a) * 0.42 + ox * 0.06, wy + Math.sin(a) * 0.42, wz + tz * Math.cos(a) * 0.42 + oz * 0.06, j % 2 ? '#ffd27a' : '#ff6b6b', 0.12);
    }
    k.halos.add(wx, wy, wz, '#ffcf8a', 1.4);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Gutters (decision 055): a dark, wet concrete channel along every kerb that faces a street, with drain grates. They
// go into their own merged mesh with a glossy wet material (one draw call).

function gutters(k: StreetBuild): void {
  for (const w of layout.walls) {
    if (w.kind !== 'house') continue;
    const e0 = 0.9, gw = 0.42, e = e0 + gw / 2;
    const cx = (w.minX + w.maxX) / 2, cz = (w.minZ + w.maxZ) / 2, sx = w.maxX - w.minX + (e0 + gw) * 2, sz = w.maxZ - w.minZ + (e0 + gw) * 2;
    const sides = [
      { f: 'n' as const, x: cx, z: w.minZ - e, lx: sx, lz: gw, along: true },
      { f: 's' as const, x: cx, z: w.maxZ + e, lx: sx, lz: gw, along: true },
      { f: 'w' as const, x: w.minX - e, z: cz, lx: gw, lz: sz, along: false },
      { f: 'e' as const, x: w.maxX + e, z: cz, lx: gw, lz: sz, along: false },
    ];
    for (const g of sides) {
      if (isShellEdge(w, g.f)) continue;
      // Decision 079 (owner, 17 Dec 2026, on a dead-end lane: "just use a normal ground texture. Do not add anything in
      // the middle"): no gutters in alleys and lanes (another house within 5 m across), only plain ground there.
      // Decision 083: checked every 0.5 m along the face, so a side alley that opens into a long face no longer gets
      // the face's gutter running down its middle.
      for (const r of faceRuns(w, g.f, e0 + gw, 5)) {
        if (!r.open || r.b - r.a < 0.6) continue;
        const L = r.b - r.a, m = (r.a + r.b) / 2;
        const x = g.along ? m : g.x, z = g.along ? g.z : m;
        k.wet.box(x, 0.006, z, g.along ? L : g.lx, 0.012, g.along ? g.lz : L, '#3b3a37');
        // drain grates every 6 m
        for (let d = -L / 2 + 2.5; d < L / 2 - 1; d += 6) {
          const gx = g.along ? x + d : x, gz = g.along ? z : z + d;
          if (insideSolid(gx, gz, 0.2)) continue;
          k.decals.ground(gx, gz, g.along ? 0.8 : 0.4, g.along ? 0.4 : 0.8, 0, 'grate', 0.016);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Street props on their collision boxes.

function props(k: StreetBuild, rand: () => number): void {
  for (const w of layout.walls) {
    const cx = (w.minX + w.maxX) / 2, cz = (w.minZ + w.maxZ) / 2, sx = w.maxX - w.minX, sz = w.maxZ - w.minZ;
    const along = sz > sx; // long side along Z
    const ry = along ? Math.PI / 2 : 0, L = Math.max(sx, sz), D = Math.min(sx, sz);
    switch (w.kind) {
      case 'shell': {
        // The block's boundary: a tall breeze-block wall with posts and a coping.
        k.solid.box(cx, 1.6, cz, sx, 3.2, sz, '#c9bfa8'); // painted cream, like a barangay perimeter wall
        k.solid.box(cx, 3.25, cz, sx + 0.1, 0.12, sz + 0.1, '#8a857c');
        // Christmas lights along the top of the wall and a parol every 12 m, so the block's edge is lit and lively
        // instead of a dark band (owner, 27 Nov 2026).
        const inX = cx < 0 ? 1 : -1, inZ = cz < 0 ? 1 : -1;
        const ox = along ? (sx / 2 + 0.08) * inX : 0, oz = along ? 0 : (sz / 2 + 0.08) * inZ;
        const span = Math.min(L, along ? B.maxZ - B.minZ : B.maxX - B.minX);
        const nb = Math.floor(span / 0.5), loops = Math.round(span / 3);
        for (let i = 0; i <= nb; i++) {
          const t = -span / 2 + (span * i) / nb, sag = 0.28 * Math.abs(Math.sin((i / nb) * Math.PI * loops));
          if (insideSolid(cx + ox * 2 + (along ? 0 : t), cz + oz * 2 + (along ? t : 0))) continue; // behind a house
          k.bulbs.add(cx + ox + (along ? 0 : t), 3.12 - sag, cz + oz + (along ? t : 0), BULB[i % BULB.length], 0.16);
        }
        for (let t = -span / 2 + 4; t < span / 2 - 2; t += 8) {
          const col = PAROL[Math.floor(rand() * PAROL.length)];
          if (insideSolid(cx + ox * 8 + (along ? 0 : t), cz + oz * 8 + (along ? t : 0))) continue;
          parol(k, cx + ox * 1.6 + (along ? 0 : t), 2.6, cz + oz * 1.6 + (along ? t : 0), along ? Math.PI / 2 * inX : (inZ > 0 ? 0 : Math.PI), col, 0.8, rand);
          k.pools.push({ x: cx + ox * 8 + (along ? 0 : t), z: cz + oz * 8 + (along ? t : 0), r: 2.4, color: '#ffc27a' });
        }
        break;
      }
      case 'barrier': {
        // Concrete jersey barrier with a yellow stripe.
        k.solid.box(cx, 0.22, cz, L, 0.44, D, '#a8a49b', ry);
        k.solid.box(cx, 0.62, cz, L, 0.4, D * 0.55, '#b3afa5', ry);
        k.solid.box(cx, 0.86, cz, L + 0.01, 0.08, D * 0.56, '#e2b229', ry);
        break;
      }
      case 'crate': {
        if (w.id.includes('DRUMS')) {
          for (const [ox, oz] of [[-0.35, -0.35], [0.35, -0.35], [0, 0.35]]) {
            k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(cx + ox, 0.45, cz + oz), new THREE.Quaternion(), new THREE.Vector3(0.3, 0.9, 0.3)), ['#2f6fb3', '#c9302c', '#2f6fb3'][Math.floor(rand() * 3)]);
          }
          break;
        }
        // Stacked wooden crates on a pallet.
        k.solid.box(cx, 0.07, cz, sx, 0.14, sz, '#7a5a3a');
        const n = sx > 1.7 ? 2 : 1;
        const c = sx / n;
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          const x = w.minX + c * (i + 0.5), z = w.minZ + c * (j + 0.5), hgt = 0.65 + rand() * 0.15;
          crate(k, x, 0.14 + hgt / 2, z, c - 0.08, hgt);
          if ((i + j) % 2 === 0) crate(k, x, 0.14 + hgt + 0.3, z, c * 0.75, 0.6, rand() * 0.6);
        }
        break;
      }
      case 'jeepney': jeepney(k, cx, cz, along); break;
      case 'tricycle': tricycle(k, cx, cz, along); break;
      case 'kiosk': stall(k, cx, cz, sx, sz, '#2f7f6f', '#f2e6c9', rand, true); break;
      case 'stall': stall(k, cx, cz, sx, sz, '#c43b3b', '#ffffff', rand, false); break;
      case 'cart': {
        // Food cart: box on wheels with a striped umbrella.
        k.solid.box(cx, 0.55, cz, L * 0.9, 0.7, D * 1.0, '#8a5a3a', ry);
        k.solid.box(cx, 0.92, cz, L * 0.92, 0.05, D * 1.05, '#d9cfb8', ry);
        for (const s of [-1, 1]) k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(cx + (along ? 0 : s * L * 0.3), 0.2, cz + (along ? s * L * 0.3 : 0)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Vector3(0.2, 0.08, 0.2)), '#222');
        k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(cx, 1.5, cz), new THREE.Quaternion(), new THREE.Vector3(0.03, 1.2, 0.03)), '#ddd');
        for (let i = 0; i < 8; i++) k.solid.add(CONE, new THREE.Matrix4().compose(new THREE.Vector3(cx, 2.15, cz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (i * Math.PI) / 4, 0)), new THREE.Vector3(1.2, 0.35, 1.2)), i % 2 ? '#e8e2d0' : '#d9a531');
        k.glow.box(cx, 1.05, cz, L * 0.5, 0.12, 0.05, '#ffd27a', ry);
        k.pools.push({ x: cx, z: cz, r: 2.6, color: '#ffc46a' });
        break;
      }
      case 'planter': {
        k.solid.box(cx, 0.35, cz, sx, 0.7, sz, '#8c8577');
        k.solid.box(cx, 0.72, cz, sx + 0.08, 0.06, sz + 0.08, '#b9b1a1');
        const n = Math.max(2, Math.round(L / 0.6));
        for (let i = 0; i < n; i++) {
          const t = -L / 2 + (L / n) * (i + 0.5);
          const r = 0.3 + rand() * 0.15;
          k.solid.add(SPHERE, new THREE.Matrix4().compose(new THREE.Vector3(cx + (along ? 0 : t), 0.85 + r * 0.5, cz + (along ? t : 0)), new THREE.Quaternion(), new THREE.Vector3(r, r * 1.2, r)), ['#3f7a3a', '#4f8a40', '#2f6a35'][i % 3]);
        }
        break;
      }
      case 'bench': {
        // Plaza bench (decision 058): two cast-concrete legs, three painted wooden slats and a backrest on the side away
        // from the plaza centre, so whoever sits faces the tree.
        const out = along ? Math.sign(cx) || 1 : Math.sign(cz) || 1; // backrest side (outward)
        const bx = along ? out * D * 0.36 : 0, bz = along ? 0 : out * D * 0.36;
        for (const s of [-0.38, 0.38]) k.solid.box(cx + (along ? 0 : s * L), 0.2, cz + (along ? s * L : 0), along ? D * 0.8 : 0.16, 0.4, along ? 0.16 : D * 0.8, '#9a958a');
        for (const o of [-0.3, 0, 0.3]) k.solid.box(cx + (along ? o * D : 0), 0.43, cz + (along ? 0 : o * D), along ? D * 0.26 : L, 0.05, along ? L : D * 0.26, o === 0 ? '#2f6f4f' : '#357a57');
        for (const y of [0.62, 0.8]) k.solid.box(cx + bx, y, cz + bz, along ? 0.05 : L, 0.12, along ? L : 0.05, '#357a57');
        for (const s of [-0.38, 0.38]) k.solid.box(cx + bx + (along ? 0 : s * L), 0.62, cz + bz + (along ? s * L : 0), 0.08, 0.42, 0.08, '#8f8a80');
        break;
      }
      case 'gifts': gifts(k, cx, cz, sx, sz, rand); break;
      case 'garden': garden(k, w, rand); break;
      case 'swing': swing(k, cx, cz, sx, sz); break;
      case 'slide': slide(k, w); break;
      case 'seesaw': seesaw(k, cx, cz, sx); break;
      case 'hoop': hoop(k, cx, cz); break;
      case 'sarisari': sariSari(k, cx, cz, sx, sz, rand); break;
      case 'banchetto': banchetto(k, cx, cz, sx, sz, rand); break;
      case 'railing': railing(k, w); break;
      case 'trash': trash(k, cx, cz, sx, sz, rand); break;
      default: break;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Decision 079 (owner, 17 Dec 2026): the market blocks that make the street a maze, and the dead-end railings.

/** The side of a box that faces the plaza (the open street), as a unit vector along X or Z. */
function frontOf(cx: number, cz: number): [number, number] {
  return Math.abs(cx) > Math.abs(cz) ? [-Math.sign(cx), 0] : [0, -Math.sign(cz) || 1];
}

/**
 * A sari-sari store: a little hollow-block hut, painted and weathered, with a tin lean-to roof, a wide serving window
 * behind a wire grille (shelves of goods glowing behind it), strips of snack sachets, a sign board, a bench and a crate
 * of empty bottles out front, and a fluorescent tube. Fills its collision box; the roof overhangs a little.
 */
function sariSari(k: StreetBuild, cx: number, cz: number, sx: number, sz: number, rand: () => number): void {
  const [fx, fz] = frontOf(cx, cz);
  const w = fx ? sz : sx, d = fx ? sx : sz; // width across the front, depth
  const ry = Math.atan2(fx, fz); // front face yaw
  const ax = fz ? 1 : 0, az = fx ? 1 : 0; // along the front
  const wall = WALLS[Math.floor(rand() * WALLS.length)];
  // walls: a hollow-block base, painted plank upper
  k.solid.box(cx, 0.45, cz, sx, 0.9, sz, '#9a958a');
  k.solid.box(cx, 1.6, cz, sx, 1.4, sz, wall);
  k.decals.tiledSkin(cx, 0.45, cz, sx, 0.9, sz, 0, 'blocks', 0.68, 0.9);
  // back and sides get planks (the front is the window)
  for (const [nx, nz] of [[-fx, -fz], [fz, fx], [-fz, -fx]] as const) {
    const ww = nx ? sz : sx;
    k.decals.tiledFace(cx + nx * (sx / 2 + 0.013), 1.6, cz + nz * (sz / 2 + 0.013), ww, 1.4, Math.atan2(nx, nz), 'planks', 1.4, 1.4, wall);
  }
  // the serving window: a lit shelf of goods behind a wire grille, a counter ledge below
  const fxp = cx + fx * (sx / 2), fzp = cz + fz * (sz / 2);
  k.lit.face(fxp + fx * 0.02, 1.45, fzp + fz * 0.02, w * 0.78, 0.9, ry, 'sari');
  k.decals.face(fxp + fx * 0.05, 1.45, fzp + fz * 0.05, w * 0.8, 0.95, ry, 'grille', '#cfcfcf');
  k.solid.box(fxp + fx * 0.15, 0.95, fzp + fz * 0.15, ax ? w * 0.85 : 0.3, 0.06, az ? w * 0.85 : 0.3, '#6b4b33');
  // snack sachet strips hanging in the window
  for (let i = 0; i < 6; i++) {
    const t = (i / 5 - 0.5) * w * 0.7;
    const col = ['#e84a3c', '#f2c230', '#3a8fd9', '#4fbf6a', '#f07fb0', '#ffffff'][i];
    k.solid.box(fxp + fx * 0.1 + ax * t, 1.62, fzp + fz * 0.1 + az * t, ax ? 0.09 : 0.02, 0.5, az ? 0.09 : 0.02, col);
  }
  // sign board above the window
  k.lit.face(fxp + fx * 0.06, 2.1, fzp + fz * 0.06, w * 0.9, 0.32, ry, 'banner');
  // tin lean-to roof, sloping down to the front, overhanging it
  const roofY = 2.45;
  k.solid.box(cx + fx * 0.25, roofY, cz + fz * 0.25, sx + (ax ? 0.3 : 0.5), 0.05, sz + (az ? 0.3 : 0.5), '#7a7d80', 0, fz ? 0.16 * fz : 0, fx ? -0.16 * fx : 0);
  k.decals.top(cx + fx * 0.25, roofY, cz + fz * 0.25, sx + (ax ? 0.3 : 0.5), 0.05, sz + (az ? 0.3 : 0.5), 'tin', '#b7b2a8', 0, fz ? 0.16 * fz : 0, fx ? -0.16 * fx : 0);
  // fluorescent tube under the eave, its light on the ground
  k.glow.box(fxp + fx * 0.35, 2.2, fzp + fz * 0.35, ax ? w * 0.5 : 0.05, 0.05, az ? w * 0.5 : 0.05, '#e9fbff');
  k.halos.add(fxp + fx * 0.45, 2.15, fzp + fz * 0.45, '#dff6ff', 1.6);
  k.pools.push({ x: fxp + fx * 1.4, z: fzp + fz * 1.4, r: 2.4, color: '#e6f4ff' });
  // a bottle crate and a bench against the side (inside the box's footprint)
  const sideT = w * 0.42;
  k.solid.box(fxp - fx * 0.3 + ax * sideT, 0.2, fzp - fz * 0.3 + az * sideT, 0.45, 0.4, 0.35, '#c9302c');
  for (let i = 0; i < 6; i++) k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(fxp - fx * 0.3 + ax * (sideT - 0.15 + (i % 3) * 0.15), 0.5, fzp - fz * 0.3 + az * (sideT - 0.15 + (i % 3) * 0.15) + (i < 3 ? 0.08 : -0.08) * ax), new THREE.Quaternion(), new THREE.Vector3(0.035, 0.22, 0.035)), '#3f6b3a');
  // a small parol in the window corner (it is Christmas)
  k.glow.add(SMALL_STAR, new THREE.Matrix4().compose(new THREE.Vector3(fxp + fx * 0.12 - ax * w * 0.42, 2.05, fzp + fz * 0.12 - az * w * 0.42), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1)), PAROL[Math.floor(rand() * PAROL.length)]);
  k.halos.add(fxp + fx * 0.12 - ax * w * 0.42, 2.05, fzp + fz * 0.12 - az * w * 0.42, '#ffcc66', 1.2);
  void d;
}

/**
 * A banchetto: a food stall under a tarp. A long table with a checked plastic cloth, trays and pots on it, four steel
 * poles carrying a striped tarp canopy above head height, a bare bulb under it, and plastic stools tucked under the
 * table. Fills its collision box (the canopy, above heads, reaches a little past it).
 */
function banchetto(k: StreetBuild, cx: number, cz: number, sx: number, sz: number, rand: () => number): void {
  const along = sz > sx, L = Math.max(sx, sz), D = Math.min(sx, sz), ry = along ? Math.PI / 2 : 0;
  const at = (u: number, v: number): [number, number] => along ? [cx + v, cz + u] : [cx + u, cz + v]; // u along, v across
  // table
  k.solid.box(cx, 0.76, cz, sx * 0.96, 0.05, sz * 0.96, '#e8e2d0');
  k.solid.box(cx, 0.6, cz, sx * 0.97, 0.3, sz * 0.97, ['#c0392b', '#2e5d9a', '#2f7f6f'][Math.floor(rand() * 3)]); // the cloth's skirt
  k.solid.box(cx, 0.22, cz, sx * 0.9, 0.04, sz * 0.9, '#6b6f73'); // the lower shelf
  // food: trays, pots, a stack of bowls
  const foods = ['#a0522d', '#d98c3a', '#e8d5a6', '#8b2e1f', '#c9a24a'];
  for (let i = 0; i < 4; i++) {
    const u = (i / 3 - 0.5) * L * 0.75;
    const [x, z] = at(u, (rand() - 0.5) * D * 0.3);
    if (i % 2) k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(x, 0.88, z), new THREE.Quaternion(), new THREE.Vector3(0.16, 0.2, 0.16)), '#9fa4a8'); // a pot
    else k.solid.box(x, 0.81, z, along ? 0.3 : 0.4, 0.04, along ? 0.4 : 0.3, foods[i]); // a tray of food
  }
  // poles and the tarp canopy (striped)
  const top = 2.3;
  for (const su of [-1, 1]) for (const sv of [-1, 1]) {
    const [x, z] = at(su * L * 0.48, sv * D * 0.46);
    k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(x, top / 2, z), new THREE.Quaternion(), new THREE.Vector3(0.025, top, 0.025)), '#a9adb1');
  }
  const stripes = 6, cA = AWNINGS[Math.floor(rand() * AWNINGS.length)];
  for (let i = 0; i < stripes; i++) {
    const u = -L * 0.56 + (L * 1.12 * (i + 0.5)) / stripes;
    const [x, z] = at(u, 0);
    k.solid.box(x, top + 0.05, z, along ? D * 1.25 : (L * 1.12) / stripes, 0.03, along ? (L * 1.12) / stripes : D * 1.25, i % 2 ? '#efe9dc' : cA, 0, along ? 0 : 0.08, along ? 0.08 : 0);
  }
  // a bare bulb under the tarp, and its light
  const [bx, bz] = at(0, 0);
  k.glow.add(SPHERE, new THREE.Matrix4().compose(new THREE.Vector3(bx, top - 0.25, bz), new THREE.Quaternion(), new THREE.Vector3(0.07, 0.09, 0.07)), '#fff2c8');
  k.halos.add(bx, top - 0.25, bz, '#ffd9a0', 1.8);
  k.pools.push({ x: bx, z: bz, r: 2.6, color: '#ffcf8a' });
  // plastic stools (monobloc), under the table's edge
  for (const su of [-0.3, 0.3]) {
    const [x, z] = at(su * L, D * 0.3);
    k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(x, 0.2, z), new THREE.Quaternion(), new THREE.Vector3(0.14, 0.4, 0.14)), ['#d9342b', '#2f6fb3', '#2f9a57'][Math.floor(rand() * 3)]);
  }
  void ry;
}

/**
 * A dead end's railing (decision 079): where a house used to close the street, concrete posts and two steel pipe rails
 * stand on the block's edge, so players look out past them into the mist and the painted mountains.
 */
function railing(k: StreetBuild, w: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
  const cx = (w.minX + w.maxX) / 2, cz = (w.minZ + w.maxZ) / 2, sx = w.maxX - w.minX, sz = w.maxZ - w.minZ;
  const along = sz > sx, L = Math.max(sx, sz);
  const n = Math.max(2, Math.round(L / 1.6));
  for (let i = 0; i <= n; i++) {
    const t = -L / 2 + (L * i) / n;
    k.solid.box(cx + (along ? 0 : t), 0.55, cz + (along ? t : 0), 0.16, 1.1, 0.16, '#a8a296'); // concrete post
  }
  for (const y of [0.55, 1.02]) k.solid.box(cx, y, cz, along ? 0.06 : L, 0.06, along ? L : 0.06, '#5d4a3a'); // rusty pipe
  k.solid.box(cx, 0.06, cz, along ? 0.3 : L, 0.12, along ? L : 0.3, '#8f8a80'); // kerb
}

const trs = (x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0, rx = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const SACK = ['#1d1f22', '#24282b', '#2c3a2e', '#3a3530'];
const BIN = ['#2f6b4a', '#2c5a8a', '#6b6f73', '#8a4b2a'];

/**
 * A pile of rubbish against an alley wall (owner, 17 Dec 2026: "Add assets like trashcans, trashes, as alley way in
 * the philippines are mostly dirty"): a lidded plastic bin, a blue drum, knotted garbage sacks, a soggy carton and
 * loose litter. Fills its collision box (about 1 m high).
 */
function trash(k: StreetBuild, cx: number, cz: number, sx: number, sz: number, rand: () => number): void {
  const along = sx >= sz, L = Math.max(sx, sz), D = Math.min(sx, sz);
  const P = (t: number, d: number) => (along ? [cx + t * L, cz + d * D] : [cx + d * D, cz + t * L]) as [number, number];
  // the bin (with a lid that does not quite close)
  { const [x, z] = P(-0.3, (rand() - 0.5) * 0.2), c = BIN[Math.floor(rand() * BIN.length)];
    k.solid.add(CYL, trs(x, 0.42, z, 0.3, 0.84, 0.3), c);
    k.solid.add(CYL, trs(x + 0.04, 0.88, z, 0.33, 0.06, 0.33, 0, 0.18, 0.1), c);
    k.solid.box(x, 0.8, z, 0.62, 0.04, 0.05, '#20231f'); }
  // a blue plastic drum
  { const [x, z] = P(0.12, 0.22); k.solid.add(CYL, trs(x, 0.45, z, 0.28, 0.9, 0.28), '#2a5d9a'); k.solid.add(CYL, trs(x, 0.91, z, 0.24, 0.03, 0.24), '#24518a'); }
  // knotted sacks slumped around them
  for (let i = 0; i < 5; i++) {
    const [x, z] = P(-0.42 + rand() * 0.84, (rand() - 0.5) * 0.7), r = 0.22 + rand() * 0.12;
    k.solid.add(SPHERE, trs(x, r * 0.75, z, r, r * 0.8, r * 1.1, rand() * 3), SACK[Math.floor(rand() * SACK.length)]);
    k.solid.add(SPHERE, trs(x, r * 1.4, z, r * 0.25, r * 0.35, r * 0.25), SACK[0]);
  }
  // a soggy carton leaning on the pile
  { const [x, z] = P(0.38, -0.25); k.solid.box(x, 0.28, z, 0.5, 0.56, 0.38, '#8a6a46', rand() * 0.6, 0, 0.2); }
  litter(k, cx - sx / 2 - 0.6, cz - sz / 2 - 0.6, cx + sx / 2 + 0.6, cz + sz / 2 + 0.6, 10, rand);
}

/**
 * Loose, flat litter (no collision, nothing taller than a few centimetres): crumpled paper, flattened cartons, sachet
 * wrappers, plastic bags, cans and bottles, scattered in a rectangle and thickest near its edges (along the walls).
 */
function litter(k: StreetBuild, x0: number, z0: number, x1: number, z1: number, n: number, rand: () => number): void {
  const W = x1 - x0, D = z1 - z0;
  for (let i = 0; i < n; i++) {
    const edge = rand() < 0.75;
    let x = x0 + rand() * W, z = z0 + rand() * D;
    if (edge) { if (W < D) x = rand() < 0.5 ? x0 + rand() * 0.35 : x1 - rand() * 0.35; else z = rand() < 0.5 ? z0 + rand() * 0.35 : z1 - rand() * 0.35; }
    if (insideSolid(x, z, 0.02)) continue;
    const ry = rand() * Math.PI, t = rand();
    if (t < 0.3) k.solid.add(SPHERE, trs(x, 0.04, z, 0.06, 0.05, 0.07, ry), rand() < 0.5 ? '#d8d2c4' : '#c9c0a8'); // crumpled paper
    else if (t < 0.5) k.solid.box(x, 0.01, z, 0.34, 0.015, 0.24, rand() < 0.5 ? '#8a6a46' : '#7a5e40', ry); // flattened carton
    else if (t < 0.68) k.solid.box(x, 0.008, z, 0.1, 0.01, 0.16, ['#d94a3a', '#e8c040', '#3a8ad0', '#e0e0e0'][Math.floor(rand() * 4)], ry); // sachet wrapper
    else if (t < 0.82) k.solid.add(SPHERE, trs(x, 0.05, z, 0.16, 0.05, 0.12, ry), ['#e6e3da', '#d0d8e0', '#2e2e30'][Math.floor(rand() * 3)]); // plastic bag
    else if (t < 0.92) k.solid.add(CYL, trs(x, 0.035, z, 0.035, 0.12, 0.035, ry, 0, Math.PI / 2), rand() < 0.5 ? '#b0b4b8' : '#c0302a'); // can on its side
    else k.solid.add(CYL, trs(x, 0.04, z, 0.04, 0.24, 0.04, ry, 0, Math.PI / 2), '#4f7a5a'); // bottle on its side
  }
}

/** Litter along the narrow alleys and dead ends (decision 079); the trash piles add their own. */
function alleyLitter(k: StreetBuild, rand: () => number): void {
  const AL = 0.8;
  const zones: [number, number, number, number, number][] = [
    [-30.5 - AL, -24.5 - AL, -18, -24.5 + AL, 14],  // the L alley behind Team B's side, east-west leg
    [-30.5 - AL, -24.5, -30.5 + AL, -16, 10],       //   and its north-south leg
    [-14, 17 - AL, -9, 17 + AL, 8],                 // the gap through the inner west row
    [-1, 16, 1, 24, 7],                             // the centre alley through the south houses
    [-47.5, -4.5, -32, -1.5, 14],                   // the west dead-end lane
    [-6, 36, 6, 39.8, 10],                          // the south dead end
  ];
  for (const [x0, z0, x1, z1, n] of zones) {
    litter(k, x0, z0, x1, z1, n, rand);
    if (x0 < -0.5 || x1 < 0.5) { if (!(x0 === -1 && x1 === 1) && !(x0 === -6 && x1 === 6)) litter(k, -x1, z0, -x0, z1, n, rand); }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Base decor (decision 050): every base looks different and less open. Each piece fills its collision box.

const WRAPS: AtlasCell[] = ['wrapA', 'wrapB', 'wrapC', 'wrapD'];

/** A pile of wrapped Christmas presents with bows (a few smaller ones stacked on top). */
function gifts(k: StreetBuild, cx: number, cz: number, sx: number, sz: number, rand: () => number): void {
  const cols = sx > sz ? 3 : 2, rows = sx > sz ? 2 : 3;
  const cw = sx / cols, cd = sz / rows;
  const tops: [number, number, number, number][] = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const s = Math.min(cw, cd) * (0.62 + rand() * 0.3), h = 0.45 + rand() * 0.45, ry = (rand() - 0.5) * 0.6;
    const x = cx - sx / 2 + cw * (i + 0.5) + (rand() - 0.5) * 0.1, z = cz - sz / 2 + cd * (j + 0.5) + (rand() - 0.5) * 0.1;
    present(k, x, h / 2, z, s, h, ry, rand);
    tops.push([x, z, h, s]);
  }
  for (let n = 0; n < 2; n++) {
    const [x, z, h, s] = tops[Math.floor(rand() * tops.length)];
    const s2 = s * 0.6, h2 = 0.3 + rand() * 0.2;
    present(k, x, h + h2 / 2 + 0.01, z, s2, h2, rand() * 1.5, rand);
    tops.push([x, z, h + h2, s2]);
  }
  // a little light string around the pile's foot
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    k.bulbs.add(cx + Math.cos(a) * (sx / 2 + 0.1), 0.12, cz + Math.sin(a) * (sz / 2 + 0.1), BULB[i % BULB.length], 0.14);
  }
  k.pools.push({ x: cx, z: cz, r: 2.2, color: '#ffcf8a' });
}

function present(k: StreetBuild, x: number, y: number, z: number, s: number, h: number, ry: number, rand: () => number): void {
  const cell = WRAPS[Math.floor(rand() * WRAPS.length)];
  k.solid.box(x, y, z, s, h, s, '#c9302c', ry);
  k.decals.skin(x, y, z, s, h, s, ry, cell, cell === 'wrapA' ? 'giftTop' : cell);
  // bow: two loops on top
  for (const o of [-1, 1]) {
    k.solid.add(SPHERE, new THREE.Matrix4().compose(new THREE.Vector3(x + Math.cos(ry) * o * s * 0.12, y + h / 2 + 0.06, z - Math.sin(ry) * o * s * 0.12), new THREE.Quaternion(), new THREE.Vector3(s * 0.12, 0.06, s * 0.07)), '#f2c24e');
  }
}

/** A picket-fenced garden with a small lit Christmas tree and presents, lights along the fence. */
function garden(k: StreetBuild, w: AgawanWall, rand: () => number): void {
  const cx = (w.minX + w.maxX) / 2, cz = (w.minZ + w.maxZ) / 2, sx = w.maxX - w.minX, sz = w.maxZ - w.minZ;
  k.solid.box(cx, 0.06, cz, sx - 0.1, 0.12, sz - 0.1, '#3d5a33'); // grass bed
  const edge = (x0: number, z0: number, x1: number, z1: number) => {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(L / 0.3)), ry = Math.atan2(-(z1 - z0), x1 - x0);
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      k.solid.box(x, 0.42, z, 0.09, 0.84, 0.05, '#ece6d6', ry);
      k.solid.add(CONE, new THREE.Matrix4().compose(new THREE.Vector3(x, 0.88, z), new THREE.Quaternion(), new THREE.Vector3(0.06, 0.1, 0.06)), '#ece6d6');
      if (i % 2 === 0) k.bulbs.add(x, 0.98, z, BULB[(i / 2) % BULB.length], 0.15);
    }
    for (const y of [0.3, 0.66]) k.solid.box((x0 + x1) / 2, y, (z0 + z1) / 2, L, 0.06, 0.04, '#d8d1c0', ry);
  };
  const x0 = w.minX + 0.05, x1 = w.maxX - 0.05, z0 = w.minZ + 0.05, z1 = w.maxZ - 0.05;
  edge(x0, z0, x1, z0); edge(x1, z0, x1, z1); edge(x1, z1, x0, z1); edge(x0, z1, x0, z0);
  // small tree
  const tx = cx + (rand() - 0.5) * 0.4, tz = cz + (rand() - 0.5) * 0.4;
  for (const [r, h, y] of [[0.75, 1.0, 0.75], [0.55, 0.85, 1.35], [0.32, 0.65, 1.85]] as const) k.solid.add(CONE, new THREE.Matrix4().compose(new THREE.Vector3(tx, y, tz), new THREE.Quaternion(), new THREE.Vector3(r, h, r)), '#225c36');
  for (let i = 0; i < 46; i++) {
    const f = i / 46, a = f * Math.PI * 2 * 4.5, rr = 0.75 * (1 - f) + 0.08;
    k.bulbs.add(tx + Math.cos(a) * rr, 0.35 + f * 1.8, tz + Math.sin(a) * rr, BULB[i % BULB.length], 0.15);
  }
  k.glow.add(SMALL_STAR, new THREE.Matrix4().compose(new THREE.Vector3(tx, 2.3, tz), new THREE.Quaternion(), new THREE.Vector3(0.8, 0.8, 0.8)), '#ffe066');
  k.halos.add(tx, 2.3, tz, '#ffd84a', 2);
  present(k, tx + 0.7, 0.32, tz + 0.5, 0.4, 0.36, 0.4, rand);
  present(k, tx - 0.6, 0.27, tz + 0.6, 0.34, 0.3, -0.3, rand);
  k.pools.push({ x: cx, z: cz, r: 2.6, color: '#ffd28a' });
}

/** Playground swing set: A-frame ends, a top bar with lights, two seats on chains. */
function swing(k: StreetBuild, cx: number, cz: number, sx: number, sz: number): void {
  const alongX = sx >= sz, L = Math.max(sx, sz) - 0.2, H = 2.2, ry = alongX ? 0 : Math.PI / 2;
  const P = (a: number, b: number) => (alongX ? [cx + a, cz + b] : [cx + b, cz + a]) as [number, number];
  for (const e of [-L / 2, L / 2]) for (const s of [-1, 1]) {
    const [x, z] = P(e, s * 0.45);
    k.solid.box(x, H / 2, z, 0.09, H + 0.1, 0.09, '#c43b3b', ry, alongX ? s * 0.38 : 0, alongX ? 0 : -s * 0.38);
  }
  { const [x, z] = P(0, 0); k.solid.box(x, H, z, alongX ? L : 0.1, 0.1, alongX ? 0.1 : L, '#e2b229'); }
  for (const t of [-L / 4, L / 4]) {
    for (const o of [-0.22, 0.22]) { const [x, z] = P(t + o, 0); k.solid.box(x, H - 0.7, z, 0.025, 1.4, 0.025, '#9aa0a6'); }
    const [x, z] = P(t, 0); k.solid.box(x, H - 1.42, z, alongX ? 0.55 : 0.22, 0.05, alongX ? 0.22 : 0.55, '#2e5d9a');
  }
  for (let i = 0; i <= 16; i++) { const [x, z] = P(-L / 2 + (L * i) / 16, 0); k.bulbs.add(x, H + 0.1, z, BULB[i % BULB.length], 0.16); }
  k.pools.push({ x: cx, z: cz, r: 2.6, color: '#ffd28a' });
}

/** Playground slide: a ladder at the north end, a platform, the chute down to the south. */
function slide(k: StreetBuild, w: AgawanWall): void {
  const cx = (w.minX + w.maxX) / 2, L = w.maxZ - w.minZ, W2 = w.maxX - w.minX;
  const z0 = w.minZ + 0.35, top = 1.6;
  for (const s of [-1, 1]) k.solid.box(cx + s * (W2 / 2 - 0.15), top / 2 + 0.2, z0, 0.08, top + 0.4, 0.08, '#2e5d9a');
  for (let y = 0.3; y < top; y += 0.3) k.solid.box(cx, y, z0, W2 - 0.3, 0.05, 0.06, '#2e5d9a');
  k.solid.box(cx, top, z0 + 0.35, W2 - 0.2, 0.08, 0.7, '#e2b229');
  for (const s of [-1, 1]) k.solid.box(cx + s * (W2 / 2 - 0.12), top + 0.4, z0 + 0.35, 0.05, 0.6, 0.7, '#c43b3b');
  const run = L - 1.1, ang = Math.atan2(top - 0.25, run);
  k.solid.box(cx, (top + 0.25) / 2, z0 + 0.7 + run / 2, W2 - 0.5, 0.06, Math.hypot(run, top - 0.25), '#ff8a3a', 0, ang);
  for (const s of [-1, 1]) k.solid.box(cx + s * (W2 / 2 - 0.27), (top + 0.25) / 2 + 0.1, z0 + 0.7 + run / 2, 0.04, 0.2, Math.hypot(run, top - 0.25), '#c43b3b', 0, ang);
  k.solid.box(cx, 0.12, w.maxZ - 0.25, W2 - 0.5, 0.24, 0.3, '#ff8a3a');
  for (let i = 0; i < 10; i++) k.bulbs.add(cx + (i % 2 ? -1 : 1) * (W2 / 2 - 0.12), top + 0.7, z0 + 0.05 + (i >> 1) * 0.16, BULB[i % BULB.length], 0.15);
}

/** Seesaw: a pivot and a tilted plank with handles. */
function seesaw(k: StreetBuild, cx: number, cz: number, sx: number): void {
  const L = sx - 0.2, tilt = 0.17;
  k.solid.box(cx, 0.25, cz, 0.3, 0.5, 0.5, '#2e5d9a');
  k.solid.box(cx, 0.52, cz, L, 0.07, 0.3, '#e2b229', 0, 0, tilt);
  for (const s of [-1, 1]) {
    const x = cx + s * (L / 2 - 0.35), y = 0.52 - s * Math.sin(tilt) * (L / 2 - 0.35);
    k.solid.box(x, y + 0.2, cz, 0.05, 0.36, 0.3, '#c43b3b');
    k.solid.box(x, y + 0.38, cz, 0.06, 0.05, 0.36, '#c43b3b');
  }
}

/** Basketball hoop against the block's wall, facing the court painted in front of it. */
function hoop(k: StreetBuild, cx: number, cz: number): void {
  k.solid.box(cx, 1.6, cz, 0.16, 3.2, 0.16, '#3a6ea5');
  k.solid.box(cx, 0.08, cz, 0.6, 0.16, 0.6, '#8c8577');
  k.solid.box(cx, 3.15, cz - 0.4, 0.1, 0.1, 0.8, '#3a6ea5');
  k.solid.box(cx, 3.15, cz - 0.82, 1.8, 1.05, 0.05, '#f2efe6');
  k.solid.box(cx, 2.98, cz - 0.85, 0.6, 0.45, 0.02, '#c43b3b');
  k.solid.box(cx, 2.98, cz - 0.86, 0.5, 0.35, 0.02, '#f2efe6');
  k.solid.add(new THREE.TorusGeometry(0.23, 0.02, 4, 16), new THREE.Matrix4().compose(new THREE.Vector3(cx, 2.75, cz - 1.12), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1)), '#ff6a1a');
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    k.solid.box(cx + Math.cos(a) * 0.18, 2.55, cz - 1.12 + Math.sin(a) * 0.18, 0.015, 0.4, 0.015, '#f4f4f4');
  }
  // lights along the backboard's edge
  for (let i = 0; i <= 10; i++) k.bulbs.add(cx - 0.9 + 0.18 * i, 3.7, cz - 0.84, BULB[i % BULB.length], 0.15);
  // the court: a painted key and three-point arc on the street
  k.decals.ground(cx, cz - 3.6, 6.8, 6.8, Math.PI, 'court', 0.014);
  k.pools.push({ x: cx, z: cz - 2.5, r: 3.5, color: '#ffd9a0' });
}

// ---------------------------------------------------------------------------------------------------------------
// More lights (decision 050, the owner's reference photos; the light-wrapped poles gave way to the utility poles on
// 2 Dec 2026): Maligayang Pasko banners across the streets near the plaza, chalk piko squares where kids play.

function banners(k: StreetBuild): void {
  for (const r of layout.routes) {
    // halfway along the route's longest segment
    let best = 0, bl = 0;
    for (let s = 0; s < r.points.length - 1; s++) {
      const l = Math.hypot(r.points[s + 1][0] - r.points[s][0], r.points[s + 1][1] - r.points[s][1]);
      if (l > bl) { bl = l; best = s; }
    }
    const [x0, z0] = r.points[best], [x1, z1] = r.points[best + 1];
    const ux = (x1 - x0) / bl, uz = (z1 - z0) / bl, px = x0 + ux * bl * 0.5, pz = z0 + uz * bl * 0.5;
    const L = rayToHouse(px, pz, -uz, ux, 16), R = rayToHouse(px, pz, uz, -ux, 16);
    const y = 4.9;
    const ry = Math.atan2(ux, uz); // the banner faces along the street
    k.lit.face(px, y, pz, 3.4, 1.2, ry, 'banner');
    k.lit.face(px, y, pz, 3.4, 1.2, ry + Math.PI, 'banner');
    k.halos.add(px, y, pz, '#ff6a5a', 3.6);
    if (L && R) {
      const ex = -uz * 1.7, ez = ux * 1.7;
      k.wires.push(L.x, y + 0.6, L.z, px + ex, y + 0.6, pz + ez, px - ex, y + 0.6, pz - ez, R.x, y + 0.6, R.z);
    }
  }
}

function groundArt(k: StreetBuild): void {
  // Chalk piko (hopscotch). Decision 079 (owner, 17 Dec 2026: "make it larger on the actual ground area of the map and
  // remove it to the center part where the christmas tree is ... each number box should have a size of a persons 2
  // feets"): none in the plaza any more; each box is 0.6 m square (the cell's box
  // is 0.3 of its width and 0.15 of its length), the round "home" end toward the railing.
  // Owner, 17 Dec 2026, on the west lane: "just use a normal ground texture. Do not add anything in the middle", so
  // none in the lanes.
  // Owner, 17 Dec 2026 (afternoon): "add the piko drawing on the ground somewhere with its accurate sizing but not in
  // the middle or anywhere that obstructs it". Real piko boxes are about two feet (0.6 m) square: the court is 2 x 4 m.
  // One stays in the south dead end; one is chalked in Team A's yard behind the spawn line, clear of every path.
  const PW = 2.0, PL = 4.0;
  k.decals.ground(0, 38.2, PW, PL, Math.PI / 2, 'piko');
  k.decals.ground(5, -38.3, PW, PL, -Math.PI / 2, 'piko');
  // drain grates along the kerbs of the main streets
  for (const [x, z] of [[-18.5, -24], [18.5, -24], [-24, 30.6], [24, 30.6], [0, 35.4], [-22.4, 2], [22.4, 2]] as const) {
    if (!insideSolid(x, z, 0.4)) k.decals.ground(x, z, 0.9, 0.5, 0, 'grate', 0.015);
  }
}

function crate(k: StreetBuild, x: number, y: number, z: number, s: number, h: number, ry = 0): void {
  k.solid.box(x, y, z, s, h, s, '#9a7348', ry);
  k.decals.skin(x, y, z, s, h, s, ry, 'planks', 'planks', '#d9c4a8');
  // darker slats on four sides
  for (const t of [-0.3, 0.3]) {
    k.solid.box(x, y + t * h, z, s + 0.02, 0.07, s + 0.02, '#6f5032', ry);
  }
}

function jeepney(k: StreetBuild, cx: number, cz: number, along: boolean): void {
  // Built along +Z (6 m long, 2.2 m wide), then turned to the box's long axis. The bonnet points north (-Z).
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, along ? 0 : Math.PI / 2, 0));
  const P = (x: number, z: number) => new THREE.Vector3(x, 0, z).applyQuaternion(q).add(new THREE.Vector3(cx, 0, cz));
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: string) => { const p = P(x, z); k.solid.box(p.x, y, p.z, sx, sy, sz, c, along ? 0 : Math.PI / 2); };
  const glow = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: string) => { const p = P(x, z); k.glow.box(p.x, y, p.z, sx, sy, sz, c, along ? 0 : Math.PI / 2); };
  box(0, 1.25, 0.6, 2.1, 1.7, 4.9, '#b8babe');            // body (the livery decals cover its sides and back)
  box(0, 2.18, 0.6, 2.25, 0.14, 5.0, '#b9b9b9');          // roof
  box(0, 2.3, 0.6, 2.0, 0.1, 4.4, '#2e5d9a');             // roof rack
  box(0, 0.9, -2.3, 1.8, 0.9, 1.4, '#c0c4c8');            // chrome bonnet
  box(0, 1.45, -1.72, 1.9, 0.75, 0.06, '#2a2f3a');        // windscreen frame
  box(0, 0.75, -3.02, 1.6, 0.6, 0.06, '#d9dde0');         // grille
  // Decision 083 ("make the textures more detailed, like the jeepney"): the painted livery on both sides (the front
  // toward the bonnet on each), the back with its open door, the windscreen and the chrome grille.
  { const ry = along ? 0 : Math.PI / 2;
    for (const s of [-1, 1]) { const p = P(s * 1.062, 0.6); k.jeep.face(p.x, 1.24, p.z, 4.9, 1.6, ry + s * Math.PI / 2, 'side', '#ffffff', s < 0); }
    { const p = P(0, 3.062); k.jeep.face(p.x, 1.24, p.z, 2.1, 1.6, ry, 'back'); }
    { const p = P(0, -1.755); k.jeep.face(p.x, 1.5, p.z, 1.9, 0.66, ry + Math.PI, 'windscreen'); }
    { const p = P(0, -3.055); k.jeep.face(p.x, 0.78, p.z, 1.8, 0.66, ry + Math.PI, 'grille'); } }
  // side mirrors on stalks, mud flaps, a row of chrome horses on the bonnet, antennas and a spare tyre on the roof
  for (const s of [-1, 1]) {
    box(s * 1.2, 1.55, -1.9, 0.04, 0.5, 0.04, '#d9dde0'); box(s * 1.24, 1.85, -1.9, 0.08, 0.22, 0.16, '#2a2f3a');
    box(s * 0.98, 0.35, -1.45, 0.12, 0.4, 0.02, '#1b1b1d'); box(s * 0.98, 0.35, 2.55, 0.12, 0.4, 0.02, '#1b1b1d');
    box(s * 0.8, 2.55, -1.5, 0.02, 0.6, 0.02, '#d9dde0');
  }
  for (const x of [-0.6, -0.3, 0.3, 0.6]) box(x, 1.42, -2.75, 0.05, 0.16, 0.2, '#e8e8e8');
  { const p = P(0, 1.8); k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(p.x, 2.45, p.z), new THREE.Quaternion(), new THREE.Vector3(0.38, 0.2, 0.38)), '#1b1b1d'); }
  glow(-0.6, 0.85, -3.06, 0.3, 0.22, 0.04, '#fff3c9'); glow(0.6, 0.85, -3.06, 0.3, 0.22, 0.04, '#fff3c9'); // headlights
  glow(0, 1.95, 2.92, 1.6, 0.18, 0.04, '#ff6b6b');        // rear sign
  // wheels: the rear pair under the livery's painted arch (0.25 of the body from the back), the front pair under the
  // bonnet with chrome fenders; tyres with chrome hubs
  for (const [x, z] of [[-0.98, -2.25], [0.98, -2.25], [-0.98, 1.83], [0.98, 1.83]]) {
    const p = P(x, z), h = P(x * 1.13, z);
    const rq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, along ? 0 : Math.PI / 2, Math.PI / 2));
    k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0.42, p.z), rq, new THREE.Vector3(0.42, 0.3, 0.42)), '#1b1b1d');
    k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(h.x, 0.42, h.z), rq, new THREE.Vector3(0.2, 0.04, 0.2)), '#d9dde0');
  }
  for (const s of [-1, 1]) box(s * 0.98, 0.9, -2.25, 0.36, 0.08, 1.1, '#d9dde0'); // front fenders
  // the little chrome horse on the bonnet
  box(0, 1.45, -2.9, 0.08, 0.25, 0.28, '#e8e8e8');
}

function tricycle(k: StreetBuild, cx: number, cz: number, along: boolean): void {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, along ? 0 : Math.PI / 2, 0));
  const P = (x: number, z: number) => new THREE.Vector3(x, 0, z).applyQuaternion(q).add(new THREE.Vector3(cx, 0, cz));
  const r = along ? 0 : Math.PI / 2;
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: string) => { const p = P(x, z); k.solid.box(p.x, y, p.z, sx, sy, sz, c, r); };
  // sidecar cab (left) + motorbike (right), 1.6 x 2.6
  box(-0.25, 0.75, 0.1, 1.0, 0.9, 1.9, '#3b7d5c');
  box(-0.25, 1.45, 0.1, 1.05, 0.5, 1.95, '#d8d2c0');
  box(-0.25, 1.78, 0.1, 1.25, 0.08, 2.3, '#2e5d9a');
  box(0.55, 0.65, 0.0, 0.25, 0.4, 1.6, '#c4473a');
  box(0.55, 1.05, -0.65, 0.5, 0.06, 0.06, '#333');
  for (const [x, z] of [[0.55, -0.9], [0.55, 0.9], [-0.55, 0.8]]) {
    const p = P(x, z);
    k.solid.add(CYL, new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0.3, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r, Math.PI / 2)), new THREE.Vector3(0.3, 0.12, 0.3)), '#1b1b1d');
  }
  const h = P(0.55, -1.0); k.glow.box(h.x, 0.9, h.z, 0.16, 0.14, 0.04, '#fff3c9', r);
}

function stall(k: StreetBuild, cx: number, cz: number, sx: number, sz: number, a: string, b: string, rand: () => number, sariSari: boolean): void {
  // Small store: walls, a lit counter opening, striped tin awning, sign, crates of bottles.
  k.solid.box(cx, 1.0, cz, sx, 2.0, sz, sariSari ? '#c9b48d' : '#b7a58a');
  k.solid.box(cx, 2.15, cz, sx + 0.1, 0.3, sz + 0.1, '#5f5a57');
  // Four sides: a lit shelf window on each (it is seen from every street).
  for (const [nx, nz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const w = nx ? sz : sx;
    // sari-sari store front on every side
    k.lit.face(cx + nx * (sx / 2 + 0.03), 1.2, cz + nz * (sz / 2 + 0.03), w * 0.86, 1.0, Math.atan2(nx, nz), 'sari');
    k.solid.box(cx + nx * (sx / 2 + 0.12), 0.8, cz + nz * (sz / 2 + 0.12), nx ? 0.24 : w * 0.8, 0.06, nx ? w * 0.8 : 0.24, '#7a5a3f');
    // striped awning
    for (let i = 0; i < 5; i++) {
      const t = -0.4 + i * 0.2;
      k.solid.box(cx + nx * (sx / 2 + 0.35) + (nx ? 0 : t * w), 1.75, cz + nz * (sz / 2 + 0.35) + (nx ? t * w : 0), nx ? 0.7 : w * 0.2, 0.05, nx ? w * 0.2 : 0.7, i % 2 ? a : b, 0, nx ? 0 : 0.3 * -nz, nx ? 0.3 * nx : 0);
    }
  }
  k.glow.box(cx, 2.55, cz, sx * 0.8, 0.35, 0.06, sariSari ? '#ffd84a' : '#ff8a5a');
  k.glow.box(cx, 2.55, cz, 0.06, 0.35, sz * 0.8, sariSari ? '#ffd84a' : '#ff8a5a');
  // a parol on the corner
  k.glow.add(SMALL_STAR, new THREE.Matrix4().compose(new THREE.Vector3(cx + sx / 2, 2.2, cz + sz / 2), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 4, 0)), new THREE.Vector3(1.2, 1.2, 1.2)), PAROL[Math.floor(rand() * PAROL.length)]);
  k.halos.add(cx + sx / 2, 2.2, cz + sz / 2, '#ffcc66', 1.8);
  k.pools.push({ x: cx, z: cz, r: 3, color: '#ffc46a' });
}

// ---------------------------------------------------------------------------------------------------------------
// Base surroundings: two posts behind each base carrying a swag of team-coloured fabric with lights (concept art),
// pen posts and rails, kerbs and road paint.

function bases(k: StreetBuild, colors: Record<TeamSlot, string>): void {
  for (const s of TEAM_SLOTS) {
    const b = layout.bases[s];
    const l = Math.hypot(b.x, b.z), ox = b.x / l, oz = b.z / l; // outward
    const px = -oz, pz = ox; // across
    // An entrance arch on the plaza side of the base: posts either side of the street, the swag high above heads
    // (and above the camera line), so it frames the base without blocking the view.
    const back = -5, half = 6.5, top = 6.0;
    const p1 = new THREE.Vector3(b.x + ox * back + px * half, 0, b.z + oz * back + pz * half);
    const p2 = new THREE.Vector3(b.x + ox * back - px * half, 0, b.z + oz * back - pz * half);
    const team = colors[s];
    for (const p of [p1, p2]) {
      if (insideSolid(p.x, p.z)) continue;
      k.solid.box(p.x, top / 2, p.z, 0.4, top, 0.4, '#d9d2c2');
      k.solid.box(p.x, top + 0.1, p.z, 0.55, 0.2, 0.55, '#efe8da');
      k.glow.box(p.x, top + 0.35, p.z, 0.3, 0.3, 0.3, team);
      k.halos.add(p.x, top + 0.35, p.z, team, 1.8);
    }
    // fabric swag: a sagging ribbon of quads
    const n = 16, sag = 0.6;
    const col = new THREE.Color(team);
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      const a = new THREE.Vector3().lerpVectors(p1, p2, t0), c = new THREE.Vector3().lerpVectors(p1, p2, t1);
      const y0 = top - 0.1 - sag * 4 * t0 * (1 - t0), y1 = top - 0.1 - sag * 4 * t1 * (1 - t1);
      const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2, my = (y0 + y1) / 2;
      const seg = Math.hypot(c.x - a.x, y1 - y0, c.z - a.z);
      const ry = Math.atan2(-(c.z - a.z), c.x - a.x);
      k.solid.box(mx, my - 0.16, mz, seg + 0.02, 0.34, 0.04, col, ry, 0, Math.atan2(y1 - y0, Math.hypot(c.x - a.x, c.z - a.z)));
      k.bulbs.add(mx, my + 0.05, mz, '#fff1cf', 0.16);
    }
    k.pools.push({ x: b.x, z: b.z, r: 6, color: team });
  }
  // Pen fences: posts every ~1.6 m and a top rail (the see-through mesh is drawn separately).
  for (const w of layout.walls) {
    if (w.kind !== 'fence') continue;
    const slot = w.id.split('_')[2] as TeamSlot;
    const sx = w.maxX - w.minX, sz = w.maxZ - w.minZ, L = Math.max(sx, sz), alongX = sx > sz;
    const n = Math.max(1, Math.round(L / 1.6));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = alongX ? w.minX + sx * t : (w.minX + w.maxX) / 2, z = alongX ? (w.minZ + w.maxZ) / 2 : w.minZ + sz * t;
      k.solid.box(x, 0.8, z, 0.09, 1.6, 0.09, i === 0 || i === n ? colors[slot] : '#9aa0a6');
    }
    k.solid.box((w.minX + w.maxX) / 2, 1.6, (w.minZ + w.maxZ) / 2, alongX ? sx : 0.07, 0.06, alongX ? 0.07 : sz, '#b0b5ba');
  }
}

function roadPaint(k: StreetBuild): void {
  // Dashed centre lines along the three main streets, kept off the bases and the plaza.
  for (const r of layout.routes) {
    for (let s = 0; s < r.points.length - 1; s++) {
      const [x0, z0] = r.points[s], [x1, z1] = r.points[s + 1];
      const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len, ry = Math.atan2(-uz, ux);
      for (let d = 0.5; d < len; d += 3) {
        const x = x0 + ux * (d + 0.75), z = z0 + uz * (d + 0.75);
        if (TEAM_SLOTS.some((t) => Math.hypot(x - layout.bases[t].x, z - layout.bases[t].z) < 8) || insideSolid(x, z, 0.3) || Math.hypot(x, z) < 9) continue;
        k.solid.box(x, 0.012, z, 1.5, 0.02, 0.14, '#cfcabd', ry);
      }
    }
  }
  // Kerbs: a pale concrete strip around every house block.
  for (const w of layout.walls) {
    if (w.kind !== 'house') continue;
    const e = 0.9;
    const cx = (w.minX + w.maxX) / 2, cz = (w.minZ + w.maxZ) / 2, sx = w.maxX - w.minX, sz = w.maxZ - w.minZ;
    k.solid.box(cx, 0.02, cz, sx + e * 2, 0.04, sz + e * 2, '#9c968a'); // concrete sidewalk
    // kerb edge line. Decision 079 (owner, 17 Dec 2026, on a dead-end lane: "just use a normal ground texture. Do not
    // add anything in the middle"): where another house stands within 3.6 m (an alley or lane), there is no kerb and
    // the pavement runs from wall to wall instead of leaving kerb lines and a strip of road down the middle.
    // Decision 083: checked every 0.5 m along each face (see faceRuns), so a side alley opening into a long face is
    // paved wall to wall too.
    for (const f of ['n', 's', 'w', 'e'] as const) {
      const along = f === 'n' || f === 's', o = f === 'n' || f === 'w' ? -1 : 1;
      const fx = f === 'w' ? w.minX : w.maxX, fz = f === 'n' ? w.minZ : w.maxZ;
      for (const r of faceRuns(w, f, e, 3.6)) {
        const L = r.b - r.a, m = (r.a + r.b) / 2;
        if (r.open) {
          if (along) k.solid.box(m, 0.03, fz + o * e, L, 0.06, 0.12, '#c2bcaf');
          else k.solid.box(fx + o * e, 0.03, m, 0.12, 0.06, L, '#c2bcaf');
        } else {
          // Owner, 17 Dec 2026 (a striped patch on an alley floor): the houses on both sides of an alley used to pave
          // the same strip at the same height, which z-fought. Only the north / west face of the pair paves it now.
          if (r.house && (f === 's' || f === 'e')) continue;
          const d = r.d + 0.1;
          // 1 cm above the two sidewalks it crosses, so it never shares their top face either
          if (along) k.solid.box(m, 0.025, fz + o * d / 2, L, 0.05, d, '#9c968a');
          else k.solid.box(fx + o * d / 2, 0.025, m, d, 0.05, L, '#9c968a');
        }
      }
    }
  }
}

/** Builds everything once (deterministic). */
export function buildStreet(opts: { colors?: Record<TeamSlot, string> } = {}): StreetBuild {
  const rand = rng(0x5ea50202);
  const k: StreetBuild = { solid: new Kit(), glow: new Kit(), decals: new Decals(), lit: new Decals(), jeep: new Decals(JEEP_CELLS), bulbs: new Dots(), halos: new Dots(), wires: [], pools: [], wet: new Kit(), poles: [] };
  houses(k, rand);
  props(k, rand);
  bases(k, opts.colors ?? TEAMS.colors);
  roadPaint(k);
  gutters(k);
  plaza(k, rand);
  k.poles = utilityPoles(k, rand);
  overhead(k, rand);
  banners(k);
  groundArt(k);
  alleyLitter(k, rand);
  debris(k);
  bakeLight(k);
  return k;
}

// ---------------------------------------------------------------------------------------------------------------
// Street debris (decision 058: "mostly dirty, rocky"): loose pebbles and broken concrete bits along the kerbs, weed
// tufts at the foot of the walls and in the gutters, a few litter scraps. All tiny and flat, so they never block or
// hide anyone; they join the merged solid mesh (no extra draw calls). Own seed, so the rest of the street is unchanged.
const PEBBLE = new THREE.IcosahedronGeometry(1, 0);
function debris(k: StreetBuild): void {
  const rand = rng(0xd1a7);
  const STONE = ['#8d877c', '#6f6a62', '#a39d90', '#7b6e5c', '#5c5852'];
  const WEED = ['#3f5e2c', '#4d6b33', '#5a7438', '#3a5228'];
  const LITTER = ['#d9d4c7', '#c94b3b', '#3b7bc9', '#e8c547', '#ececec'];
  for (const w of layout.walls) {
    if (w.kind !== 'house' && w.kind !== 'shell') continue;
    const faces = [
      { x0: w.minX, z0: w.minZ, x1: w.maxX, z1: w.minZ, nx: 0, nz: -1 },
      { x0: w.minX, z0: w.maxZ, x1: w.maxX, z1: w.maxZ, nx: 0, nz: 1 },
      { x0: w.minX, z0: w.minZ, x1: w.minX, z1: w.maxZ, nx: -1, nz: 0 },
      { x0: w.maxX, z0: w.minZ, x1: w.maxX, z1: w.maxZ, nx: 1, nz: 0 },
    ];
    for (const f of faces) {
      const L = Math.hypot(f.x1 - f.x0, f.z1 - f.z0);
      const at = (t: number, off: number) => [f.x0 + (f.x1 - f.x0) * t + f.nx * off, f.z0 + (f.z1 - f.z0) * t + f.nz * off] as const;
      const [mx, mz] = at(0.5, 2);
      if (mx < B.minX || mx > B.maxX || mz < B.minZ || mz > B.maxZ) continue; // the shell's outer side
      // pebbles in clusters just past the gutter
      for (let c = 0; c < L / 5; c++) {
        const t = rand(), off = 1.4 + rand() * 0.9;
        for (let i = 0; i < 3 + Math.floor(rand() * 5); i++) {
          const [x, z] = at(Math.min(1, Math.max(0, t + (rand() - 0.5) * 0.6 / L)), off + (rand() - 0.5) * 0.5);
          if (insideSolid(x, z, 0.05)) continue;
          const r = 0.03 + rand() * 0.06;
          k.solid.add(PEBBLE, new THREE.Matrix4().compose(new THREE.Vector3(x, r * 0.4, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 3, rand() * 3, rand() * 3)), new THREE.Vector3(r * (1 + rand() * 0.6), r * 0.6, r)), STONE[Math.floor(rand() * STONE.length)]);
        }
        if (rand() < 0.2) { // a broken bit of concrete
          const [x, z] = at(t, off);
          if (!insideSolid(x, z, 0.2)) k.solid.box(x, 0.04, z, 0.18 + rand() * 0.2, 0.08, 0.12 + rand() * 0.15, '#a7a196', rand() * Math.PI, rand() * 0.3);
        }
      }
      // weeds at the foot of the wall and along the gutter edge
      for (let c = 0; c < L / 4; c++) {
        const t = rand(), off = rand() < 0.6 ? 0.08 : 0.9;
        const [x, z] = at(t, off);
        if (insideSolid(x + f.nx * 0.1, z + f.nz * 0.1, 0.02)) continue;
        const col = WEED[Math.floor(rand() * WEED.length)];
        for (let i = 0; i < 3; i++) {
          const h = 0.12 + rand() * 0.2;
          k.solid.add(CONE, new THREE.Matrix4().compose(new THREE.Vector3(x + (rand() - 0.5) * 0.15, h / 2, z + (rand() - 0.5) * 0.15), new THREE.Quaternion().setFromEuler(new THREE.Euler((rand() - 0.5) * 0.7, 0, (rand() - 0.5) * 0.7)), new THREE.Vector3(0.025, h, 0.025)), col);
        }
      }
      // litter: flattened sachets and paper scraps, now and then
      for (let c = 0; c < L / 9; c++) {
        if (rand() < 0.5) continue;
        const [x, z] = at(rand(), 1.3 + rand() * 1.4);
        if (insideSolid(x, z, 0.1)) continue;
        k.solid.box(x, 0.006, z, 0.1 + rand() * 0.08, 0.008, 0.06 + rand() * 0.06, LITTER[Math.floor(rand() * LITTER.length)], rand() * Math.PI);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Baked lamp light (owner, 27 Nov 2026: "dimmer the whole stage and rely only on the lights"). The scene's real lights
// are dim; every wall, roof and prop vertex gets the warm light of the lamps, windows, parols and pools near it baked
// in once, as a per-vertex glow (attribute `bake`, added as emissive in the shader). No real-time point lights, so
// nothing extra per frame.

interface BakeLight { x: number; y: number; z: number; r: number; c: THREE.Color; i: number }

export function bakeLight(k: StreetBuild): void {
  const lights: BakeLight[] = [];
  for (const p of k.pools) lights.push({ x: p.x, y: 2.4, z: p.z, r: p.r * 2.3, c: new THREE.Color(p.color), i: 1.0 });
  const hp = k.halos.pos, hc = k.halos.col, hs = k.halos.size;
  for (let i = 0; i < hs.length; i++) {
    if (hs[i] < 1.4) continue;
    lights.push({ x: hp[i * 3], y: hp[i * 3 + 1], z: hp[i * 3 + 2], r: 1.3 * hs[i] + 1.2, c: new THREE.Color(hc[i * 3], hc[i * 3 + 1], hc[i * 3 + 2]), i: 0.4 });
  }
  const C = 6, grid = new Map<number, BakeLight[]>();
  const key = (gx: number, gz: number) => (gx + 500) * 1000 + (gz + 500);
  for (const l of lights) {
    for (let gx = Math.floor((l.x - l.r) / C); gx <= Math.floor((l.x + l.r) / C); gx++) {
      for (let gz = Math.floor((l.z - l.r) / C); gz <= Math.floor((l.z + l.r) / C); gz++) {
        const kk = key(gx, gz);
        let a = grid.get(kk);
        if (!a) grid.set(kk, (a = []));
        a.push(l);
      }
    }
  }
  for (const g of [k.solid.build(), k.decals.build(), k.wet.build(), k.jeep.build()]) {
    if (g.getAttribute('bake')) continue; // already baked (the build is cached)
    const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
    if (!pos || !nor) continue;
    const out = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      const nx = nor.getX(v), ny = nor.getY(v), nz = nor.getZ(v);
      const cell = grid.get(key(Math.floor(x / C), Math.floor(z / C)));
      if (!cell) continue;
      let r = 0, gg = 0, b = 0;
      for (const l of cell) {
        const dx = l.x - x, dy = l.y - y, dz = l.z - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= l.r * l.r) continue;
        const d = Math.sqrt(d2) + 1e-4;
        const fall = (1 - d / l.r) ** 2;
        const ndl = Math.max(0, (dx * nx + dy * ny + dz * nz) / d) * 0.75 + 0.25;
        const w = fall * ndl * l.i;
        r += l.c.r * w; gg += l.c.g * w; b += l.c.b * w;
      }
      out[v * 3] = Math.min(r, 1.4); out[v * 3 + 1] = Math.min(gg, 1.4); out[v * 3 + 2] = Math.min(b, 1.4);
    }
    g.setAttribute('bake', new THREE.BufferAttribute(out, 3));
  }
}

/** Adds the baked lamp light (attribute `bake`) to a standard material as emissive light on its own colour. */
export function withBakedLight(m: THREE.MeshStandardMaterial, strength = 1): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uBake = { value: strength };
    sh.vertexShader = 'attribute vec3 bake;\nvarying vec3 vBake;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vBake = bake;');
    sh.fragmentShader = 'uniform float uBake;\nvarying vec3 vBake;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vBake * diffuseColor.rgb * uBake;');
  };
  m.customProgramCacheKey = () => `baked-${strength}`;
  return m;
}
