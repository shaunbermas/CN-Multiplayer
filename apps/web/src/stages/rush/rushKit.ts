// Christmas Rush (Stage 03): a tiny modular kit for the course dressing and the moving pieces (reference pack asset
// bible: low-poly, shared materials, few draw calls, no particles). Shapes are added with a colour and a transform and
// merged into ONE vertex-coloured mesh per material, so a whole area (or Santa's sleigh team) is one draw call.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BASE = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  cyl: () => new THREE.CylinderGeometry(1, 1, 1, 10),
  cyl6: () => new THREE.CylinderGeometry(1, 1, 1, 6),
  cone: () => new THREE.ConeGeometry(1, 1, 8),
  cone4: () => new THREE.ConeGeometry(1, 1, 4),
  ball: () => new THREE.SphereGeometry(1, 10, 8),
  dome: () => new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  gem: () => new THREE.OctahedronGeometry(1, 0),
  rock: () => new THREE.DodecahedronGeometry(1, 0),
  ring: () => new THREE.TorusGeometry(1, 0.12, 6, 18),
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

export class Kit {
  private parts: THREE.BufferGeometry[] = [];
  /** Shapes so far (for tests and the performance notes). */
  count = 0;

  /** Add a shape: position, scale, rotation (radians: yaw about Y, then pitch about X, then roll about Z). */
  add(shape: Shape | THREE.BufferGeometry, color: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0, rz = 0): this {
    const src = typeof shape === 'string' ? base(shape) : shape;
    const g = src.clone();
    tmpE.set(rx, ry, rz, 'YXZ');
    tmpM.compose(tmpV.set(x, y, z), tmpQ.setFromEuler(tmpE), tmpS.set(sx, sy, sz));
    g.applyMatrix4(tmpM);
    tmpC.set(color);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.parts.push(g);
    this.count++;
    return this;
  }

  /** A shape placed in a local frame (origin ox, oz, facing yaw): `along` is forward (-Z at yaw 0), `side` is right. */
  local(shape: Shape, color: string, ox: number, oy: number, oz: number, yaw: number, side: number, up: number, along: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0, rz = 0): this {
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
export const kitLit = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.02 });
export const kitGlow = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

/** Candy-cane stripes up a post: alternating bands (a cylinder per band). */
export function candyPost(k: Kit, x: number, y: number, z: number, h: number, r: number, a = '#e8364a', b = '#fff8f0', bands = 8): void {
  const bh = h / bands;
  for (let i = 0; i < bands; i++) k.add('cyl', i % 2 ? a : b, x, y + bh * (i + 0.5), z, r, bh, r);
}
