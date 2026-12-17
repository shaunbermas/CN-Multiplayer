// Decision 058 (owner, 3 Dec 2026): "add some bit of dirt since the streets in the philippines are mostly dirty, rocky,
// asphalt ... research and deeply analyze the streets".
//
// What a barangay street in the Philippines looks like up close (the reference for this layer):
//  - The carriageway is portland-cement concrete slabs (PCCP) with saw-cut joints. Worn or broken slabs get patched
//    with black asphalt, and whole stretches get a thin asphalt overlay that wears through to the concrete again.
//  - Sand, silt and gravel collect along the kerbs and gutters (washed out of yards and building sites in the rain),
//    and in the corners where nobody drives. Weeds grow in the joints and at the foot of walls.
//  - Dark oil and grease blotches where jeepneys, tricycles and carts park and where food stalls stand; darker wheel
//    tracks down the middle of each lane; scattered pebbles and broken concrete bits at the edges.
//
// All of it is one small map (4 px per metre over the block, made once on the CPU from the layout) read by the ground
// and road materials, plus a high-frequency gravel speckle in the shader. No extra draw calls or textures to load.
import * as THREE from 'three';
import { AGAWAN, getStage } from '@cn-trials/shared';

const layout = getStage(AGAWAN.id).agawan!.layout;

const PX_PER_M = 4;
let cachedMap: THREE.CanvasTexture | null = null;

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * R = sand / dirt / gravel drift, G = asphalt patches and overlay, B = oil stains and wheel tracks.
 * World (x, z) maps to UV ((x - minX) / w, (z - minZ) / d) with v flipped by three's upload (flipY).
 */
export function streetDirtMap(): THREE.CanvasTexture {
  if (cachedMap) return cachedMap;
  const B = layout.bounds, W = B.maxX - B.minX, D = B.maxZ - B.minZ;
  const cw = Math.round(W * PX_PER_M), ch = Math.round(D * PX_PER_M);
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, cw, ch);
  const rand = seeded(0x58d1);
  const X = (x: number) => (x - B.minX) * PX_PER_M, Z = (z: number) => (z - B.minZ) * PX_PER_M;
  g.globalCompositeOperation = 'lighter';

  // --- R: sand and silt along every house front, the block wall and in corners (blurred bands, broken up)
  const solid = layout.walls.filter((w) => w.kind === 'house' || w.kind === 'shell');
  g.filter = 'blur(5px)';
  for (const w of solid) {
    g.strokeStyle = 'rgba(255,0,0,0.9)';
    g.lineWidth = 3.4 * PX_PER_M;
    g.strokeRect(X(w.minX), Z(w.minZ), (w.maxX - w.minX) * PX_PER_M, (w.maxZ - w.minZ) * PX_PER_M);
  }
  // Decision 079: the narrow alleys and dead-end lanes are dirty from wall to wall (the two kerb bands used to leave a
  // cleaner stripe down the middle, which the owner read as something laid in the middle of the alley).
  g.filter = 'blur(2px)';
  g.fillStyle = 'rgba(255,0,0,0.85)';
  for (const a of solid) for (const b of solid) {
    if (a === b) continue;
    const oz0 = Math.max(a.minZ, b.minZ), oz1 = Math.min(a.maxZ, b.maxZ), ox0 = Math.max(a.minX, b.minX), ox1 = Math.min(a.maxX, b.maxX);
    if (b.minX > a.maxX && b.minX - a.maxX < 3.6 && oz1 - oz0 > 1) g.fillRect(X(a.maxX), Z(oz0), (b.minX - a.maxX) * PX_PER_M, (oz1 - oz0) * PX_PER_M);
    if (b.minZ > a.maxZ && b.minZ - a.maxZ < 3.6 && ox1 - ox0 > 1) g.fillRect(X(ox0), Z(a.maxZ), (ox1 - ox0) * PX_PER_M, (b.minZ - a.maxZ) * PX_PER_M);
  }
  g.filter = 'blur(8px)';
  for (let i = 0; i < 140; i++) { // drifts: heavier patches along the kerbs and loose blotches anywhere
    const w = solid[Math.floor(rand() * solid.length)];
    const onX = rand() < 0.5;
    const x = onX ? w.minX + rand() * (w.maxX - w.minX) : (rand() < 0.5 ? w.minX - 1.4 : w.maxX + 1.4);
    const z = onX ? (rand() < 0.5 ? w.minZ - 1.4 : w.maxZ + 1.4) : w.minZ + rand() * (w.maxZ - w.minZ);
    g.fillStyle = `rgba(255,0,0,${0.35 + rand() * 0.5})`;
    g.beginPath(); g.ellipse(X(x), Z(z), (1 + rand() * 2.5) * PX_PER_M, (0.6 + rand() * 1.4) * PX_PER_M, rand() * Math.PI, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(255,0,0,${0.2 + rand() * 0.3})`;
    g.beginPath(); g.ellipse(X(B.minX + rand() * W), Z(B.minZ + rand() * D), (1.5 + rand() * 4) * PX_PER_M, (1 + rand() * 2.5) * PX_PER_M, rand() * Math.PI, 0, Math.PI * 2); g.fill();
  }

  // --- G: asphalt on the concrete streets: a worn overlay along parts of each route, and square patches
  g.filter = 'blur(1.5px)';
  for (const r of layout.routes) {
    for (let s = 0; s < r.points.length - 1; s++) {
      const [x0, z0] = r.points[s], [x1, z1] = r.points[s + 1];
      const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(z1 - z0, x1 - x0);
      // overlay stretches (half-worn: drawn at partial strength, the shader breaks it up with noise)
      for (let d = rand() * 6; d < len - 3; d += 9 + rand() * 10) {
        if (rand() < 0.45) continue;
        const L = 4 + rand() * 9, t = (d + L / 2) / len;
        g.save();
        g.translate(X(x0 + (x1 - x0) * t), Z(z0 + (z1 - z0) * t));
        g.rotate(ang);
        g.fillStyle = `rgba(0,${Math.round(120 + rand() * 80)},0,1)`;
        g.fillRect((-L / 2) * PX_PER_M, (-2.6 + rand() * 0.6) * PX_PER_M, L * PX_PER_M, (4.2 + rand() * 1.2) * PX_PER_M);
        g.restore();
      }
      // patches: small dark rectangles (fresh asphalt over broken slabs), and a few potholes
      for (let d = rand() * 4; d < len; d += 3 + rand() * 6) {
        const t = d / len, off = (rand() - 0.5) * 4.5;
        g.save();
        g.translate(X(x0 + (x1 - x0) * t - Math.sin(ang) * off), Z(z0 + (z1 - z0) * t + Math.cos(ang) * off));
        g.rotate(ang + (rand() - 0.5) * 0.15);
        g.fillStyle = 'rgba(0,255,0,1)';
        const pw = 0.6 + rand() * 1.8, pd = 0.5 + rand() * 1.4;
        g.fillRect((-pw / 2) * PX_PER_M, (-pd / 2) * PX_PER_M, pw * PX_PER_M, pd * PX_PER_M);
        g.restore();
      }
    }
  }

  // --- B: wheel tracks down each lane and oil blotches where vehicles and carts stand
  g.filter = 'blur(3px)';
  for (const r of layout.routes) {
    for (const off of [-1.9, -0.9, 0.9, 1.9]) {
      g.strokeStyle = `rgba(0,0,255,${0.22 + rand() * 0.12})`;
      g.lineWidth = 0.32 * PX_PER_M;
      g.beginPath();
      r.points.forEach(([x, z], i) => {
        const [nx, nz] = r.points[Math.min(i + 1, r.points.length - 1)], [px, pz] = r.points[Math.max(i - 1, 0)];
        const dx = nx - px, dz = nz - pz, l = Math.hypot(dx, dz) || 1;
        const sx = X(x - (dz / l) * off), sz = Z(z + (dx / l) * off);
        if (i === 0) g.moveTo(sx, sz); else g.lineTo(sx, sz);
      });
      g.stroke();
    }
  }
  g.filter = 'blur(4px)';
  const parked = layout.walls.filter((w) => ['jeepney', 'tricycle', 'cart', 'stall', 'kiosk', 'crate'].includes(w.kind));
  for (const w of parked) {
    const cx = (w.minX + w.maxX) / 2, cz = (w.minZ + w.maxZ) / 2;
    for (let i = 0; i < 4; i++) {
      g.fillStyle = `rgba(0,0,255,${0.35 + rand() * 0.4})`;
      g.beginPath(); g.ellipse(X(cx + (rand() - 0.5) * (w.maxX - w.minX + 2)), Z(cz + (rand() - 0.5) * (w.maxZ - w.minZ + 2)), (0.4 + rand() * 0.9) * PX_PER_M, (0.3 + rand() * 0.6) * PX_PER_M, rand() * Math.PI, 0, Math.PI * 2); g.fill();
    }
  }
  for (let i = 0; i < 60; i++) { // stray drips along the streets
    const r = layout.routes[i % layout.routes.length], s = Math.floor(rand() * (r.points.length - 1));
    const [x0, z0] = r.points[s], [x1, z1] = r.points[s + 1], t = rand();
    g.fillStyle = `rgba(0,0,255,${0.25 + rand() * 0.35})`;
    g.beginPath(); g.ellipse(X(x0 + (x1 - x0) * t + (rand() - 0.5) * 4), Z(z0 + (z1 - z0) * t + (rand() - 0.5) * 4), (0.2 + rand() * 0.5) * PX_PER_M, (0.15 + rand() * 0.35) * PX_PER_M, rand() * Math.PI, 0, Math.PI * 2); g.fill();
  }
  g.filter = 'none';
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  cachedMap = t;
  return t;
}

/**
 * Street dirt on a ground material (yard cement or concrete road). `amount` scales the whole effect. Applied before
 * the wet shading, so damp dirt and asphalt still go dark and glossy where the wet mask says so.
 */
export function withStreetDirt(m: THREE.MeshStandardMaterial, amount = 1): THREE.MeshStandardMaterial {
  const prev = m.onBeforeCompile;
  const B = layout.bounds;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.uDirt = { value: streetDirtMap() };
    sh.uniforms.uDirtRect = { value: new THREE.Vector4(B.minX, B.minZ, 1 / (B.maxX - B.minX), 1 / (B.maxZ - B.minZ)) };
    sh.vertexShader = 'varying vec2 vDirtP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vDirtP = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = `uniform sampler2D uDirt; uniform vec4 uDirtRect; varying vec2 vDirtP;
float dHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dHash(i), dHash(i + vec2(1, 0)), f.x), mix(dHash(i + vec2(0, 1)), dHash(i + vec2(1, 1)), f.x), f.y); }
` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 uvD = (vDirtP - uDirtRect.xy) * uDirtRect.zw;
        uvD.y = 1.0 - uvD.y;
        vec3 dm = texture2D(uDirt, uvD).rgb;
        float n1 = dNoise(vDirtP * 0.9), n2 = dNoise(vDirtP * 3.7 + 11.0), grain = dHash(floor(vDirtP * 28.0));
        // asphalt: patches solid, the overlay worn through in places (noise), with fine aggregate
        float asph = smoothstep(0.35, 0.6, dm.g * (0.55 + n1 * 0.7));
        vec3 asphC = vec3(0.16, 0.155, 0.15) * (0.85 + grain * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, asphC, asph * ${(0.92 * amount).toFixed(3)});
        // sand, silt and gravel: brown-grey with pebbles (bright and dark specks)
        float dirt = clamp(dm.r * (0.7 + n2 * 0.7) + smoothstep(0.6, 0.9, n1) * 0.25, 0.0, 1.0) * ${amount.toFixed(3)};
        vec3 dirtC = vec3(0.58, 0.48, 0.35) * (0.8 + n2 * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, dirtC, smoothstep(0.05, 0.55, dirt) * 0.92);
        // gravel: small round stones (not square pixels), a few light, most a little darker than the ground;
        // sparse on the road, thick in the dirt
        vec2 gc = vDirtP * 16.0, gi = floor(gc), gf = fract(gc) - 0.5;
        float gh = dHash(gi + 7.0);
        vec2 go = vec2(dHash(gi + 1.3), dHash(gi + 9.1)) - 0.5;
        float stone = 1.0 - smoothstep(0.12, 0.2, length(gf - go * 0.5) / (0.6 + gh * 0.6));
        stone *= step(0.86 - dirt * 0.3, gh);
        vec3 stoneC = diffuseColor.rgb * (dHash(gi + 4.7) > 0.7 ? 1.45 : 0.62);
        diffuseColor.rgb = mix(diffuseColor.rgb, stoneC, stone * 0.8);
        // oil and wheel tracks: darken, a little uneven
        float oil = dm.b * (0.6 + n2 * 0.6) * ${amount.toFixed(3)};
        diffuseColor.rgb *= 1.0 - clamp(oil, 0.0, 1.0) * 0.55;
        // general grime everywhere: no flat, clean concrete
        diffuseColor.rgb *= 0.86 + n1 * 0.16 + (grain - 0.5) * 0.06;
      }`);
  };
  const key = m.customProgramCacheKey?.() ?? '';
  m.customProgramCacheKey = () => `${key}-dirt-${amount}`;
  return m;
}
