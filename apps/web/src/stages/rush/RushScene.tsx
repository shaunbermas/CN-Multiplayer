// Stage 03 · CHRISTMAS RUSH scene module (decision 060; Phase 02 environments from the reference pack): the course,
// drawn from the same track the room simulates (packages/shared/src/rush/track.ts), so what you see is exactly what
// you drive on. A Christmas evening: dusk sky, warm lamps and string lights. Cheap enough for integrated graphics:
// the road, its kerbs and the elevated skirts are one vertex-coloured mesh (with real holes where the bridge deck
// has gaps); the marked ice patches one glossy mesh; barriers one mesh; pillars, checkpoint gates, props and scenery
// are instanced; each area's dressing is merged into one lit and one glowing mesh (RushDressing.tsx); moving
// obstacles, Santa and the power-ups are in RushLive.tsx. No real-time shadows, no volumetrics, no particles.
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RUSH, projectOnTrack, rng, sampleAt, type Prop } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { rushTrack as track } from './rushClient.ts';
import { RushDressing, giantGift } from './RushDressing.tsx';
import { Kit, candyEnv, kitLit, litMaterial } from './rushKit.ts';
import { RushLive } from './RushLive.tsx';
import { RushAtmosphere, rushAtmosphereStatus } from './RushAtmosphere.tsx';
import { RushArt, RushMatte, RushSky, rushArtStatus, rushNormal, rushTexture } from './RushArt.tsx';
import asphaltUrl from '../../../../../blender/exports/stage03/T03_Asphalt.webp?url';
import cobbleUrl from '../../../../../blender/exports/stage03/T03_Cobble.webp?url';
import planksUrl from '../../../../../blender/exports/stage03/T03_Planks.webp?url';
import snowRoadUrl from '../../../../../blender/exports/stage03/T03_SnowRoad.webp?url';
import metalUrl from '../../../../../blender/exports/stage03/T03_Metal.webp?url';
import snowUrl from '../../../../../blender/exports/stage03/T03_Snow.webp?url';
import iceUrl from '../../../../../blender/exports/stage03/T03_Ice.webp?url';
// decision 074: every surface texture has a normal map (icing, bricks, stripes and drifts catch the light)
import asphaltN from '../../../../../blender/exports/stage03/T03_Asphalt_N.webp?url';
import cobbleN from '../../../../../blender/exports/stage03/T03_Cobble_N.webp?url';
import planksN from '../../../../../blender/exports/stage03/T03_Planks_N.webp?url';
import snowRoadN from '../../../../../blender/exports/stage03/T03_SnowRoad_N.webp?url';
import metalN from '../../../../../blender/exports/stage03/T03_Metal_N.webp?url';
import snowNUrl from '../../../../../blender/exports/stage03/T03_Snow_N.webp?url';
import iceNUrl from '../../../../../blender/exports/stage03/T03_Ice_N.webp?url';
import glazeUrl from '../../../../../blender/exports/stage03/T03_Glaze.webp?url';

/** Load status for tests and the HUD's loading screen (a greybox has nothing to download). */
export const rushAssets = {
  environment: 'ready' as const,
  watcher: 'ready' as const,
  /** Texture or backdrop load failures (from RushArt). */
  get problems(): string[] { return rushArtStatus.problems; },
  /** Decision 066: where the midground curtains stand (outer hull and the infield). */
  get matte() { return { curtain: rushArtStatus.curtain, infield: rushArtStatus.infield }; },
  /** decision 074: mist sheets and blizzard flakes the current tier turned on. */
  get atmosphere() { return { ...rushAtmosphereStatus }; },
  length: Math.round(track.length),
  checkpoints: track.checkpoints.length,
  drawCalls: 0,
};

/** Road colour per section (blockout palette: each section reads at a glance). */
const ROAD: string[] = ['#c9b8a3', '#b07a4e', '#f3eeee', '#8d97a3', '#e9f1f7', '#e6ecf1', '#9b7a5f'];
const KERB_A = '#d8283b', KERB_B = '#fbf7f2';

function disposeAll(...objs: (THREE.Mesh | THREE.InstancedMesh)[]) {
  for (const o of objs) { o.geometry.dispose(); const m = o.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose(); }
}

/**
 * Small tiling detail textures drawn on a canvas once (no downloads, a few KB of video memory): they multiply the
 * vertex colours, so the road and the snow get grain, wear and sparkle without extra geometry or draw calls.
 */
function detailTexture(kind: 'road' | 'snow' | 'ice', size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const r = rng(kind === 'road' ? 11 : kind === 'snow' ? 23 : 37);
  // value noise: a coarse grid, smoothly interpolated, plus fine grain
  const G = 8, grid = Array.from({ length: (G + 1) * (G + 1) }, () => r());
  const at = (gx: number, gy: number) => grid[(gy % G) * (G + 1) + (gx % G)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = (x / size) * G, fy = (y / size) * G, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const n = (at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy;
    let v: number;
    if (kind === 'road') {
      // grain and blotches, darker toward both edges of the road (u = across the road)
      const u = x / size, edge = Math.min(u, 1 - u);
      v = 0.84 + n * 0.1 + r() * 0.06 - Math.max(0, 0.12 - edge) * 1.2;
    } else if (kind === 'snow') v = 0.9 + n * 0.08 + r() * 0.02 + (r() < 0.004 ? 0.1 : 0);
    else {
      // ice: pale streaks along the patch and the odd crack line
      v = 0.86 + n * 0.1 + Math.sin(y * 0.35 + n * 6) * 0.03 + r() * 0.02;
    }
    const k = (y * size + x) * 4, b = Math.max(0, Math.min(255, Math.round(v * 255)));
    img.data[k] = b; img.data[k + 1] = b; img.data[k + 2] = Math.min(255, b + (kind === 'road' ? 0 : 4)); img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (kind === 'ice') {
    g.strokeStyle = 'rgba(70,110,150,0.55)'; g.lineWidth = 1.2;
    for (let i = 0; i < 7; i++) { g.beginPath(); let px = r() * size, py = r() * size; g.moveTo(px, py); for (let j = 0; j < 5; j++) { px += (r() - 0.5) * 40; py += (r() - 0.5) * 40; g.lineTo(px, py); } g.stroke(); }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Road surface texture per section (decision 063: painted textures like Stages 01/02): plaza and coaster asphalt,
 *  market cobbles, bridge peppermint planks, lake and pursuit packed snow road, factory steel plate. */
const SEC_TEX = [0, 1, 2, 0, 3, 3, 4];
const TEX_URLS = [asphaltUrl, cobbleUrl, planksUrl, snowRoadUrl, metalUrl];
const NRM_URLS = [asphaltN, cobbleN, planksN, snowRoadN, metalN];
/** decision 074: the glaze roughness map, one texture for every road material (tiled about every 9 m of road). */
let glazeTex: THREE.Texture | null = null;
function glaze(): THREE.Texture {
  if (!glazeTex) { glazeTex = rushNormal(glazeUrl, 'road glaze'); glazeTex.repeat.set(0.45, 0.45); }
  return glazeTex;
}
const B_PLAIN = 5, B_ROCK = 6;

/** The road surface (textured by section), red and white kerbs, and rock or snow skirts under raised road. */
function Road() {
  const mesh = useMemo(() => {
    const buckets = Array.from({ length: 7 }, () => ({ pos: [] as number[], col: [] as number[], uv: [] as number[] }));
    const c = new THREE.Color();
    const quad = (bk: number, a: number[], b: number[], cc: number[], d: number[], hex: string) => {
      c.set(hex);
      const B = buckets[bk];
      for (const v of [a, b, cc, a, cc, d]) { B.pos.push(v[0], v[1], v[2]); B.col.push(c.r, c.g, c.b); B.uv.push(v[3] ?? 0.5, v[4] ?? 0); }
    };
    const S = track.samples;
    for (let i = 0; i < S.length - 1; i++) {
      const p = S[i], q = S[i + 1];
      const bk = SEC_TEX[p.sec] ?? 0;
      // uv: across the road (0 at the right edge, 1 at the left, one tile across, so tyre lanes and hazard edges line
      // up with the lanes) and along it; cobbles tile every 4 m both ways
      const at = (s: typeof p, off: number, dy = 0.02, k = bk) => k === 1
        ? [s.x + s.lx * off, s.y + dy, s.z + s.lz * off, off / 4, s.s / 4]
        : [s.x + s.lx * off, s.y + dy, s.z + s.lz * off, 0.5 + off / (2 * s.half), s.s / (k === 2 ? 6 : 9)];
      const kerb = 0.7;
      const tint = p.sec === 3 && Math.floor(p.s / 4) % 2 ? '#e4e8ee' : '#ffffff'; // coaster sleepers
      // a gap in the bridge deck is a real hole: the surface and kerbs are drawn only beside it
      const gap = track.gaps.find((g) => (p.s + q.s) / 2 >= g.s0 && (p.s + q.s) / 2 <= g.s1);
      const strip = (k: number, lo: number, hi: number, hex: string, dy = 0.02) => {
        const a = gap ? [[lo, Math.min(hi, gap.lat0)], [Math.max(lo, gap.lat1), hi]] : [[lo, hi]];
        for (const [l0, l1] of a) if (l1 > l0 + 0.01) quad(k, at(p, l1, dy, k), at(p, l0, dy, k), at(q, l0 * (q.half / p.half), dy, k), at(q, l1 * (q.half / p.half), dy, k), hex);
      };
      strip(bk, -(p.half - kerb), p.half - kerb, tint);
      // Gingerbread Market: a dashed white racing line down the middle, so the line through the slalom reads
      if (p.sec === 1 && Math.floor(p.s / 3) % 2 === 0) quad(B_PLAIN, at(p, 0.18, 0.03, B_PLAIN), at(p, -0.18, 0.03, B_PLAIN), at(q, -0.18, 0.03, B_PLAIN), at(q, 0.18, 0.03, B_PLAIN), '#fff3e0');
      // conveyor belts: dark rubber
      for (const cv of track.conveyors) if ((p.s + q.s) / 2 >= cv.s0 && (p.s + q.s) / 2 <= cv.s1) quad(B_PLAIN, at(p, cv.lat1, 0.04, B_PLAIN), at(p, cv.lat0, 0.04, B_PLAIN), at(q, cv.lat0, 0.04, B_PLAIN), at(q, cv.lat1, 0.04, B_PLAIN), i % 2 ? '#2b2f36' : '#343a40');
      // kerbs: red and white blocks every 2 m (yellow where an edge is open)
      const kc = i % 2 ? KERB_A : KERB_B;
      strip(B_PLAIN, p.half - kerb, p.half, p.edge === 'open' ? '#ffd23f' : kc, 0.05);
      strip(B_PLAIN, -p.half, -(p.half - kerb), p.edge === 'open' ? '#ffd23f' : kc, 0.05);
      // skirts under raised road, down to the ground: packed snow (world-scaled uv)
      const chasm = gap && gap.lat0 <= -p.half && gap.lat1 >= p.half; // the cliff jump: nothing under the gap
      if ((p.y > 0.05 || q.y > 0.05) && !chasm) {
        for (const side of [1, -1]) {
          const a = at(p, side * p.half, 0), b = at(q, side * q.half, 0);
          const v0 = p.s / 6, v1 = q.s / 6;
          quad(B_ROCK, [a[0], a[1], a[2], v0, a[1] / 6], [a[0], 0, a[2], v0, 0], [b[0], 0, b[2], v1, 0], [b[0], b[1], b[2], v1, b[1] / 6], '#ffffff');
        }
      }
    }
    // start line (checks) and finish line (checks) painted across the road
    for (const [s0] of [[track.startS], [track.finishS]] as const) {
      const p = sampleAt(track, s0);
      const n = 16;
      for (let j = 0; j < n; j++) for (let r = 0; r < 2; r++) {
        const w = (p.half * 2) / n;
        const o0 = -p.half + j * w, o1 = o0 + w;
        const a0 = r * 0.9 - 0.9, a1 = a0 + 0.9;
        const pt = (o: number, a: number) => [p.x + p.lx * o + p.tx * a, p.y + 0.06, p.z + p.lz * o + p.tz * a];
        quad(B_PLAIN, pt(o1, a0), pt(o0, a0), pt(o0, a1), pt(o1, a1), (j + r) % 2 ? '#1b1b1f' : '#f2f2f2');
      }
    }
    const pos: number[] = [], col: number[] = [], uv: number[] = [];
    const g = new THREE.BufferGeometry();
    buckets.forEach((B, k) => { g.addGroup(pos.length / 3, B.pos.length / 3, k); pos.push(...B.pos); col.push(...B.col); uv.push(...B.uv); });
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    // dry candy roads: a satin finish, no wet glare (owner 7:03 PM: "this is not a wet surface")
    const mats = [
      // decision 074: glossier candy surfaces (peppermint and the wafer floor shine most, snow stays soft)
      // and a shared sugar-glaze roughness map at a larger scale, so the sheen breaks up into soft patches (Stage 01's
      // ground reads as real because its shine varies; ours stays dry and clean)
      ...TEX_URLS.map((u, k) => litMaterial({ vertexColors: true, roughness: [0.6, 0.52, 0.36, 0.8, 0.46][k], metalness: 0.02, side: THREE.DoubleSide, map: rushTexture(u, `road texture ${k}`), normalMap: rushNormal(NRM_URLS[k], `road normals ${k}`), normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: glaze(), envMap: candyEnv(), envMapIntensity: k === 3 ? 0.1 : 0.28 })),
      litMaterial({ vertexColors: true, roughness: 0.62, side: THREE.DoubleSide, map: detailTexture('road') }),
      litMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide, map: rushTexture(snowUrl, 'skirt snow'), color: '#d8e8f8' }),
    ];
    const m = new THREE.Mesh(g, mats);
    m.name = 'RUSH_ROAD';
    m.receiveShadow = true;
    return m;
  }, []);
  useEffect(() => () => { mesh.geometry.dispose(); for (const m of mesh.material as THREE.MeshStandardMaterial[]) { m.map?.dispose(); m.dispose(); } }, [mesh]);
  return <primitive object={mesh} />;
}

// The Frozen Lake's marked ice patches are drawn by RushIce.tsx (Stage 01-style ice plates that crack and break).

/** Candy barriers along every walled edge (0.9 m, red and white bands), one mesh. Open edges have none. */
function Barriers() {
  const mesh = useMemo(() => {
    const pos: number[] = [], col: number[] = [];
    const c = new THREE.Color();
    const S = track.samples;
    const H = 0.9, T = 0.35;
    // cross-section (out from the road edge, height): up the inner face, over a half-round top, down the outer face
    const R = T / 2;
    const PROFILE: [number, number][] = [[0, 0], [0, H - R]];
    for (let k = 1; k < 6; k++) { const a = Math.PI - (k / 6) * Math.PI; PROFILE.push([R + Math.cos(a) * R, H - R + Math.sin(a) * R]); }
    PROFILE.push([T, H - R], [T, 0]);
    const push = (v: number[][], hex: string) => { c.set(hex); for (const p of v) { pos.push(p[0], p[1], p[2]); col.push(c.r, c.g, c.b); } };
    for (let i = 0; i < S.length - 1; i++) {
      const p = S[i], q = S[i + 1];
      if (p.edge === 'open' && q.edge === 'open') continue;
      const hex = Math.floor(p.s / 2.5) % 2 ? '#e8364a' : '#fff8f0';
      for (const side of [1, -1]) {
        const o = (s: typeof p, extra: number) => side * (s.half + extra);
        const P = (s: typeof p, off: number, y: number) => [s.x + s.lx * off, s.y + y, s.z + s.lz * off];
        // decision 067: a soft, rounded candy top (a half-round cap) instead of a square edge
        for (let k = 0; k < PROFILE.length - 1; k++) {
          const [u0, y0] = PROFILE[k], [u1, y1] = PROFILE[k + 1];
          const a0 = P(p, o(p, u0), y0), a1 = P(p, o(p, u1), y1), b0 = P(q, o(q, u0), y0), b1 = P(q, o(q, u1), y1);
          push([a0, b0, b1, a0, b1, a1], hex);
        }
      }
    }
    // the back wall behind the grid and the factory's end wall
    for (const s0 of [0.5, track.length - 0.5]) {
      const p = sampleAt(track, s0);
      const P = (off: number, y: number, a: number) => [p.x + p.lx * off + p.tx * a, p.y + y, p.z + p.lz * off + p.tz * a];
      const hx = p.half + 0.4, a = s0 < 1 ? -0.4 : 0.4;
      push([P(hx, 0, 0), P(-hx, 0, 0), P(-hx, 1.6, 0), P(hx, 0, 0), P(-hx, 1.6, 0), P(hx, 1.6, 0)], '#e8364a');
      push([P(hx, 0, a), P(-hx, 0, a), P(-hx, 1.6, a), P(hx, 0, a), P(-hx, 1.6, a), P(hx, 1.6, a)], '#e8364a');
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, side: THREE.DoubleSide }));
    m.name = 'RUSH_BARRIERS';
    return m;
  }, []);
  useEffect(() => () => disposeAll(mesh), [mesh]);
  return <primitive object={mesh} />;
}

/** One instanced mesh from a list of matrices (and optional colours). */
function useInstances(name: string, geo: () => THREE.BufferGeometry, mat: () => THREE.Material, items: { m: THREE.Matrix4; c?: string }[]) {
  const mesh = useMemo(() => {
    const im = new THREE.InstancedMesh(geo(), mat(), Math.max(1, items.length));
    im.name = name;
    items.forEach((it, i) => { im.setMatrixAt(i, it.m); if (it.c) im.setColorAt(i, new THREE.Color(it.c)); });
    im.count = items.length;
    im.computeBoundingSphere();
    return im;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => disposeAll(mesh), [mesh]);
  return mesh;
}

/** A pine of unit height centred at 0.5 (base at -0.5): three green tiers with snow on each, a trunk and a star. */
function snowyPine(): THREE.BufferGeometry {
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

const M = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(sx, sy, sz));

/** Support pillars under the bridge and the coaster (candy canes / steel posts), one draw call. */
function Pillars() {
  const items = useMemo(() => {
    const out: { m: THREE.Matrix4; c: string }[] = [];
    const cliff = track.gaps.find((g) => g.cliff);
    for (let s = 0; s < track.length; s += 9) {
      const p = sampleAt(track, s);
      if (p.y < 1) continue;
      if (cliff && s > cliff.s0 - 30 && s < cliff.s1 + 22) continue; // the snow mountain carries the cliff road
      const low = 0;
      for (const side of [1, -1]) out.push({ m: M(p.x + p.lx * side * (p.half - 0.6), (p.y + low) / 2, p.z + p.lz * side * (p.half - 0.6), 0.35, p.y - low, 0.35), c: p.sec === 2 ? (side > 0 ? '#e8364a' : '#fff4f4') : '#c0392b' });
    }
    return out;
  }, []);
  const mesh = useInstances('RUSH_PILLARS', () => new THREE.CylinderGeometry(1, 1, 1, 8), () => new THREE.MeshStandardMaterial({ roughness: 0.3 }), items);
  return <primitive object={mesh} />;
}

/** Layout props that collide (stall islands, snowmen, ice rocks, the plaza tree), drawn by kind. */
function Props() {
  const byKind = useMemo(() => {
    // poles, snow mounds and ice crystals are drawn by the dressing (RushDressing.tsx)
    const k: Record<Prop['kind'], Prop[]> = { stall: [], tree: [], snowman: [], rock: [], present: [], pole: [], mound: [], crystal: [] };
    for (const p of track.props) k[p.kind].push(p);
    return k;
  }, []);
  const yAt = (p: Prop) => sampleAt(track, projectOnTrack(track, p.x, p.z).s).y;
  // owner 7:03 PM: "Instead of house being an obstacle, make it a large gift box": each stall island is a giant
  // wrapped present (same collision circle), set down a little crooked
  const stalls = useMemo(() => {
    const k = new Kit({ ao: true, soft: true }), r = rng(0x9f7);
    const cols = [['#e8364a', '#ffd43b'], ['#2f9e44', '#fff8f0'], ['#4dabf7', '#ff8fb8'], ['#ae3ec9', '#ffd43b']];
    byKind.stall.forEach((p, i) => {
      const y = yAt(p), w = p.r * 1.75, h = 2.3 + r() * 0.7, [c, rib] = cols[i % cols.length];
      k.leaning(p.x, y, p.z, (r() - 0.5) * 0.14, (r() - 0.5) * 0.14, () => {
        giantGift(k, p.x, y, p.z, w, h, r() * 1.5, c, rib);
        if (r() < 0.6) giantGift(k, p.x + (r() - 0.5) * 0.6, y + h, p.z + (r() - 0.5) * 0.6, w * 0.55, w * 0.45, r() * 1.5, cols[(i + 1) % cols.length][0], '#fff8f0');
      });
    });
    return k.build('RUSH_PROP_GIFTS', kitLit());
  }, [byKind]);
  useEffect(() => () => { stalls.geometry.dispose(); (stalls.material as THREE.Material).dispose(); }, [stalls]);
  const snow = useInstances('RUSH_PROP_SNOWMEN', () => new THREE.SphereGeometry(1, 12, 10), () => new THREE.MeshStandardMaterial({ color: '#fbfdff', roughness: 0.9 }),
    byKind.snowman.flatMap((p) => [{ m: M(p.x, 0.9, p.z, p.r, p.r * 0.95, p.r) }, { m: M(p.x, 2.15, p.z, p.r * 0.65, p.r * 0.65, p.r * 0.65) }]));
  const rocks = useInstances('RUSH_PROP_ROCKS', () => new THREE.DodecahedronGeometry(1, 0), () => new THREE.MeshStandardMaterial({ color: '#a9cbe0', roughness: 0.3, metalness: 0.1 }),
    byKind.rock.map((p) => ({ m: M(p.x, 0.6, p.z, p.r, p.r * 0.7, p.r) })));
  // decision 074: a layered, snow-dusted candy pine with a gold star instead of the blockout cone (one instanced mesh)
  const trees = useInstances('RUSH_PROP_TREES', snowyPine, kitLit,
    byKind.tree.filter((p) => p.id !== 'PLAZA_TREE').map((p) => ({ m: M(p.x, yAt(p) + 3.2, p.z, p.r * 1.6, 6.4, p.r * 1.6) }))); // the plaza tree is RushDressing's grand tree
  return <>{[stalls, snow, rocks, trees].map((m) => <primitive key={m.name} object={m} />)}</>;
}

/** Ground: painted snow everywhere, the canyon floor under the cliff jump, the frozen lake (painted ice). */
function Ground() {
  const b = track.bounds;
  const br = track.sections[2], lk = track.sections[4];
  const canyon = sampleAt(track, (br.from + br.to) / 2);
  const lake = sampleAt(track, (lk.from + lk.to) / 2);
  const W = b.maxX - b.minX + 400, D = b.maxZ - b.minZ + 400;
  const tex = useMemo(() => {
    const snow = rushTexture(snowUrl, 'snow'); snow.repeat.set(W / 14, D / 14);
    const ice = rushTexture(iceUrl, 'lake ice'); ice.repeat.set(12, 12);
    const rock = rushTexture(snowUrl, 'canyon floor'); rock.repeat.set(4, 22);
    const snowN = rushNormal(snowNUrl, 'snow normals'); snowN.repeat.copy(snow.repeat);
    const iceN = rushNormal(iceNUrl, 'lake ice normals'); iceN.repeat.copy(ice.repeat);
    return { snow, ice, rock, snowN, iceN };
  }, [W, D]);
  // Low tier: diffuse-only ground (the snow fills most of the screen)
  const mats = useMemo(() => ({
    snow: litMaterial({ color: '#ffffff', roughness: 0.9, map: tex.snow, normalMap: tex.snowN }),
    rock: litMaterial({ color: '#e6f0fa', roughness: 0.6, map: tex.rock }),
    ice: litMaterial({ color: '#e6f4fb', roughness: 0.08, metalness: 0.15, map: tex.ice, normalMap: tex.iceN, normalScale: new THREE.Vector2(0.6, 0.6), envMap: candyEnv(), envMapIntensity: 0.6 }),
  }), [tex]);
  useEffect(() => () => { tex.snow.dispose(); tex.ice.dispose(); tex.rock.dispose(); tex.snowN.dispose(); tex.iceN.dispose(); mats.snow.dispose(); mats.rock.dispose(); mats.ice.dispose(); }, [tex, mats]);
  return (
    <group name="RUSH_GROUND">
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(b.minX + b.maxX) / 2, -0.12, (b.minZ + b.maxZ) / 2]} receiveShadow>
        <planeGeometry args={[W, D]} />
        <primitive object={mats.snow} attach="material" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, canyon.yaw]} position={[canyon.x, -0.06, canyon.z]}>
        <planeGeometry args={[40, 250]} />
        <primitive object={mats.rock} attach="material" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[lake.x, -0.05, lake.z]}>
        <circleGeometry args={[95, 40]} />
        <primitive object={mats.ice} attach="material" />
      </mesh>
    </group>
  );
}

/** Keeps the draw-call count for the performance tests. */
function DrawCount() {
  useFrame(({ gl }) => { rushAssets.drawCalls = gl.info.render.calls; });
  return null;
}

export function RushScene({ room }: { room: TrialRoom }) {
  return (
    <group name="STG03_CHRISTMAS_RUSH">
      <RushSky />
      <RushMatte />
      <DrawCount />
      <Ground />
      <Road />
      <Barriers />
      <Pillars />
      <Props />
      <RushDressing />
      <RushArt />
      <RushLive room={room} />
      <RushAtmosphere />
    </group>
  );
}

export function preloadRush() { /* greybox: nothing to download */ }

/** For tests: the course length and section boundaries the scene was built from. */
export const rushLayout = { length: track.length, sections: track.sections.map((s) => ({ name: s.name, from: Math.round(s.from), to: Math.round(s.to) })), id: RUSH.id };
