// Christmas Rush (Stage 03): a tiny modular kit for the course dressing and the moving pieces (reference pack asset
// bible: low-poly, shared materials, few draw calls, no particles). Shapes are added with a colour and a transform and
// merged into ONE vertex-coloured mesh per material, so a whole area (or Santa's sleigh team) is one draw call.
import * as THREE from 'three';
import { quality } from '../../game/qualityStore.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';

/**
 * Decision 067 (owner: "Lessen the edges and make everything more slightly round to have more of a candyland feel and
 * friendly, soft"): a unit box with every edge and corner chamfered (44 triangles instead of 12, far cheaper than a
 * true rounded box), so blocks read soft and sugary under the light.
 */
function softBox(c = 0.14): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const h = 0.5, i = 0.5 - c;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    pts.push(new THREE.Vector3(sx * h, sy * i, sz * i), new THREE.Vector3(sx * i, sy * h, sz * i), new THREE.Vector3(sx * i, sy * i, sz * h));
  }
  return new ConvexGeometry(pts);
}

const BASE = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  sbox: () => softBox(),
  cyl: () => new THREE.CylinderGeometry(1, 1, 1, 10),
  cyl6: () => new THREE.CylinderGeometry(1, 1, 1, 6),
  cone: () => new THREE.ConeGeometry(1, 1, 8),
  cone4: () => new THREE.ConeGeometry(1, 1, 4),
  ball: () => new THREE.SphereGeometry(1, 8, 6),
  dome: () => new THREE.SphereGeometry(1, 9, 3, 0, Math.PI * 2, 0, Math.PI / 2),
  gem: () => new THREE.OctahedronGeometry(1, 0),
  rock: () => new THREE.DodecahedronGeometry(1, 0),
  ring: () => new THREE.TorusGeometry(1, 0.12, 5, 14),
  /** Small round things (bulbs, beads, baubles under 0.35 m) use this 20-triangle ball instead of a 160-triangle sphere. */
  bead: () => new THREE.IcosahedronGeometry(1, 0),
} as const;
export type Shape = keyof typeof BASE;

const cache = new Map<Shape, THREE.BufferGeometry>();
function base(s: Shape): THREE.BufferGeometry {
  let g = cache.get(s);
  if (!g) { const raw = BASE[s](); g = raw.toNonIndexed(); raw.dispose(); g.deleteAttribute('uv'); cache.set(s, g); }
  return g;
}

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), tmpV = new THREE.Vector3(), tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();

/** Peppermint candy disc (radius 1, thickness 1 along Y): alternating red and white sectors on both faces and a
 *  white rim. Its own vertex colours (Kit.add keeps them when the colour is ''). */
function peppermintGeo(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const red = new THREE.Color('#e8364a'), white = new THREE.Color('#fff8f0');
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
    const c = Math.floor(i / 2) % 2 ? red : white;
    const x0 = Math.cos(a0), z0 = Math.sin(a0), x1 = Math.cos(a1), z1 = Math.sin(a1);
    for (const y of [0.5, -0.5]) {
      const tri = y > 0 ? [[0, y, 0], [x1, y, z1], [x0, y, z0]] : [[0, y, 0], [x0, y, z0], [x1, y, z1]];
      for (const v of tri) { pos.push(v[0], v[1], v[2]); col.push(c.r, c.g, c.b); }
    }
    for (const v of [[x0, 0.5, z0], [x1, 0.5, z1], [x1, -0.5, z1], [x0, 0.5, z0], [x1, -0.5, z1], [x0, -0.5, z0]]) { pos.push(v[0], v[1], v[2]); col.push(white.r, white.g, white.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
let pepper: THREE.BufferGeometry | null = null;
export const peppermint = () => (pepper ??= peppermintGeo());

/**
 * Baked contact shading (Phase 03, "baked or simple lighting"): a shape that stands on something gets darker toward
 * its foot, like soft ambient occlusion, so props sit on the snow instead of floating. Computed once when the kit is
 * built; nothing per frame, no shadow maps.
 */
function bakeContact(g: THREE.BufferGeometry, col: Float32Array): void {
  const pos = g.attributes.position;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (y < lo) lo = y; if (y > hi) hi = y; }
  const h = hi - lo;
  if (h < 0.5) return;
  const span = Math.min(2.2, h * 0.6);
  for (let i = 0; i < pos.count; i++) {
    const u = Math.min(1, (pos.getY(i) - lo) / span);
    const f = 0.6 + 0.4 * u * u * (3 - 2 * u);
    col[i * 3] *= f; col[i * 3 + 1] *= f; col[i * 3 + 2] *= f * 1.04 + (1 - f) * 0.12; // a cool tint in the shade
  }
}

export class Kit {
  private parts: THREE.BufferGeometry[] = [];
  /** A lean applied to every shape added inside `leaning` (playful slanted props, owner 15 Dec 2026 7:03 PM). */
  private lean: THREE.Matrix4 | null = null;
  /** Shapes so far (for tests and the performance notes). */
  count = 0;
  /** Bake contact shading into the vertex colours (lit kits; never the glowing ones). */
  constructor(private readonly opts: { ao?: boolean; soft?: boolean } = {}) {}

  /** Add a shape: position, scale, rotation (radians: yaw about Y, then pitch about X, then roll about Z). */
  add(shape: Shape | THREE.BufferGeometry, color: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0, rz = 0): this {
    // small balls are beads (a fraction of the triangles; at that size nobody sees the facets)
    const small = shape === 'ball' && Math.max(sx, sy, sz) < 0.35;
    // soft kits chamfer their boxes, except paper-thin ones (signs, lines on the road) where nobody sees an edge
    const soften = this.opts.soft && shape === 'box' && Math.min(sx, sy, sz) > 0.05;
    const src = typeof shape === 'string' ? base(small ? 'bead' : soften ? 'sbox' : shape) : shape;
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (g.attributes.uv) g.deleteAttribute('uv');
    tmpE.set(rx, ry, rz, 'YXZ');
    tmpM.compose(tmpV.set(x, y, z), tmpQ.setFromEuler(tmpE), tmpS.set(sx, sy, sz));
    g.applyMatrix4(tmpM);
    if (this.lean) g.applyMatrix4(this.lean);
    const n = g.attributes.position.count;
    let col: Float32Array;
    if (!color && src.attributes.color) col = new Float32Array(g.attributes.color.array as Float32Array); // the shape's own colours
    else {
      tmpC.set(color || '#ffffff');
      col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b; }
    }
    if (this.opts.ao) bakeContact(g, col);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.parts.push(g);
    this.count++;
    return this;
  }

  /** Everything `fn` adds leans over by `ax` and `az` radians about its foot at (x, y, z), like a toy set down crooked. */
  leaning(x: number, y: number, z: number, ax: number, az: number, fn: () => void): this {
    const prev = this.lean;
    const m = new THREE.Matrix4().makeTranslation(x, y, z)
      .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(ax, 0, az)))
      .multiply(new THREE.Matrix4().makeTranslation(-x, -y, -z));
    this.lean = prev ? prev.clone().multiply(m) : m;
    try { fn(); } finally { this.lean = prev; }
    return this;
  }

  /** A shape placed in a local frame (origin ox, oz, facing yaw): `along` is forward (-Z at yaw 0), `side` is right. */
  local(shape: Shape | THREE.BufferGeometry, color: string, ox: number, oy: number, oz: number, yaw: number, side: number, up: number, along: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0, rz = 0): this {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const x = ox + side * c - along * s, z = oz - side * s - along * c;
    return this.add(shape, color, x, oy + up, z, sx, sy, sz, yaw + ry, rx, rz);
  }

  /** Merge everything into one mesh with this material (the parts are freed). */
  build(name: string, material: THREE.Material): THREE.Mesh {
    const geo = this.parts.length ? mergeGeometries(this.parts)! : new THREE.BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, material);
    m.name = name;
    return m;
  }

  /** Merge into a bare geometry (for instancing). */
  geometry(): THREE.BufferGeometry {
    const geo = this.parts.length ? mergeGeometries(this.parts)! : new THREE.BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return geo;
  }
}

/** Shared materials: lit vertex colours, and glowing vertex colours (lights, bulbs, warnings). */
// glossy candy (owner, 15 Dec 2026: "The texture can be glossy to be more of a candyland feel and not a realistic feel")
// 7:03 PM: "Make everything more shiny, soft, and rounded": a hard-candy gloss that reflects a soft painted sky
/**
 * A lit surface material. On the Low tier (old Intel laptops start there, owner 15 Dec 2026: "oldest intel macos
 * laptop without any lag") it is a Lambert material: the same colours, textures and vertex colours with simple diffuse
 * light and no glossy reflections, a fraction of the per-pixel cost of the physically based one. Medium and High keep
 * the glossy candy look. Lambert carries every field callers read (map, color, dispose), so they need not care.
 */
export function litMaterial(p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  if (quality.tier !== 'low') return new THREE.MeshStandardMaterial(p);
  const { roughness: _r, metalness: _m, envMap: _e, envMapIntensity: _i, flatShading: _f, normalMap: _n, normalScale: _s, roughnessMap: _rm, metalnessMap: _mm, ...rest } = p;
  return new THREE.MeshLambertMaterial(rest as THREE.MeshLambertMaterialParameters) as unknown as THREE.MeshStandardMaterial;
}

export const kitLit = () => litMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.02, envMap: candyEnv(), envMapIntensity: 0.7 });

/**
 * A tiny painted environment for the candy gloss: sky blue above, a warm pink horizon, white snow below and a few soft
 * bright windows, so rounded candy shows a sugary highlight from every side. 128 x 64 pixels, made once; three turns
 * it into the blurred reflection maps itself (one-off, nothing per frame).
 */
let env: THREE.Texture | null = null;
export function candyEnv(): THREE.Texture {
  if (env) return env;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 64);
  grd.addColorStop(0, '#6f9fe8'); grd.addColorStop(0.42, '#bcd6ff'); grd.addColorStop(0.5, '#ffd9e6'); grd.addColorStop(0.56, '#fff6fb'); grd.addColorStop(1, '#e8f1ff');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 64);
  for (const [x, y, r] of [[22, 14, 9], [70, 10, 12], [108, 18, 7], [46, 24, 5]] as const) {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  env = new THREE.CanvasTexture(c);
  env.mapping = THREE.EquirectangularReflectionMapping;
  env.colorSpace = THREE.SRGBColorSpace;
  return env;
}
export const kitGlow = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

/** Candy-cane stripes up a post: alternating bands (a cylinder per band). */
export function candyPost(k: Kit, x: number, y: number, z: number, h: number, r: number, a = '#e8364a', b = '#fff8f0', bands = 8): void {
  const bh = h / bands;
  for (let i = 0; i < bands; i++) k.add('cyl', i % 2 ? a : b, x, y + bh * (i + 0.5), z, r, bh, r);
}

/**
 * Optimisation (decision 066): split one merged, non-indexed mesh into square ground cells (`cell` metres, by each
 * triangle's centre) so the camera's frustum culls the parts of the course behind and beside it. Same material,
 * same look; a few more draw calls in view, far fewer triangles drawn. Returns a group named like the mesh.
 */
export function chunked(mesh: THREE.Mesh, cell: number): THREE.Group {
  const group = new THREE.Group();
  group.name = mesh.name;
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const pos = src.attributes.position as THREE.BufferAttribute;
  const names = Object.keys(src.attributes);
  const tris = pos.count / 3;
  const buckets = new Map<string, number[]>();
  for (let t = 0; t < tris; t++) {
    const i = t * 3;
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const key = `${Math.floor(cx / cell)},${Math.floor(cz / cell)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(t);
  }
  let n = 0;
  for (const list of buckets.values()) {
    const g = new THREE.BufferGeometry();
    for (const name of names) {
      const a = src.attributes[name] as THREE.BufferAttribute;
      const out = new Float32Array(list.length * 3 * a.itemSize);
      let o = 0;
      for (const t of list) for (let v = 0; v < 3; v++) for (let c = 0; c < a.itemSize; c++) out[o++] = a.array[(t * 3 + v) * a.itemSize + c];
      g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
    }
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mesh.material);
    m.name = `${mesh.name}_${n++}`;
    m.renderOrder = mesh.renderOrder;
    group.add(m);
  }
  if (src !== mesh.geometry) src.dispose();
  mesh.geometry.dispose();
  return group;
}

/** Free every geometry under a group made by `chunked` (the shared material is freed once). */
export function disposeChunked(group: THREE.Object3D): void {
  let mat: THREE.Material | null = null;
  group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); mat = m.material as THREE.Material; } });
  (mat as THREE.Material | null)?.dispose();
}

/** A pine of unit height centred at 0.5 (base at -0.5): three green tiers with snow on each, a trunk and a star. */
export function snowyPine(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, hex: string) => {
    const c = new THREE.Color(hex), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g.index ? g.toNonIndexed() : g;
  };
  parts.push(paint(new THREE.CylinderGeometry(0.08, 0.1, 0.16, 8).translate(0, -0.42, 0), '#8a5a3c'));
  [[-0.36, 1, 0.42], [-0.08, 0.78, 0.36], [0.18, 0.55, 0.32]].forEach(([y, r, h]) => {
    parts.push(paint(new THREE.ConeGeometry(r, h, 12).translate(0, y + h / 2, 0), '#22834a'));
    parts.push(paint(new THREE.ConeGeometry(r * 0.62, h * 0.42, 12).translate(0, y + h * 0.79, 0), '#f6fbff')); // snow on the tier
  });
  parts.push(paint(new THREE.OctahedronGeometry(0.07, 0).scale(1, 1.3, 0.5).translate(0, 0.53, 0), '#ffd43b'));
  const g = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }))!;
  g.computeVertexNormals();
  return g;
}
