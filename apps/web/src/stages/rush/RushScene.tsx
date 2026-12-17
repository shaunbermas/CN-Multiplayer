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
import { projectOnTrack, rng, sampleAt, type Prop } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { rushTrack as track } from './rushClient.ts';
import { RushDressing, giantGift } from './RushDressing.tsx';
import { Kit, candyEnv, kitLit, litMaterial } from './rushKit.ts';
import { pineCutouts } from './RushMidground.tsx';
import { RushLive } from './RushLive.tsx';
import { RushAtmosphere, rushAtmosphereStatus } from './RushAtmosphere.tsx';
import { RushMidground, rushMidground } from './RushMidground.tsx';
import { RushWater } from './RushWater.tsx';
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
  /** Decision 077: the painted snowy-mountain layers drawn (Stage 01's treatment). */
  get matte() { return rushArtStatus.matte; },
  /** decision 074: mist sheets and blizzard flakes the current tier turned on. */
  get atmosphere() { return { ...rushAtmosphereStatus }; },
  /** Decision 077: the 3D midground (pines, Stage 01 tree cutouts, drifts, giant candy). */
  get midground() { return { ...rushMidground }; },
  length: Math.round(track.length),
  checkpoints: track.checkpoints.length,
  drawCalls: 0,
};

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
      // uv (decision 077, owner: "the ground texture looks distorted or stretched"): square, world-scaled tiles on
      // every surface (cobbles 4 m, peppermint deck 6 m, the rest 8 m), so nothing stretches across the wide road;
      // the road's lines are drawn as geometry below instead of being painted into the texture
      const at = (s: typeof p, off: number, dy = 0.02, k = bk) => {
        const T = k === 1 ? 4 : k === 2 ? 6 : 8;
        return [s.x + s.lx * off, s.y + dy, s.z + s.lz * off, off / T, s.s / T];
      };
      const kerb = 0.7;
      const tint = p.sec === 3 && Math.floor(p.s / 4) % 2 ? '#e4e8ee' : '#ffffff'; // coaster sleepers
      // a gap in the bridge deck is a real hole: the surface and kerbs are drawn only beside it
      const gap = track.gaps.find((g) => (p.s + q.s) / 2 >= g.s0 && (p.s + q.s) / 2 <= g.s1);
      const strip = (k: number, lo: number, hi: number, hex: string, dy = 0.02) => {
        const a = gap ? [[lo, Math.min(hi, gap.lat0)], [Math.max(lo, gap.lat1), hi]] : [[lo, hi]];
        for (const [l0, l1] of a) if (l1 > l0 + 0.01) quad(k, at(p, l1, dy, k), at(p, l0, dy, k), at(q, l0 * (q.half / p.half), dy, k), at(q, l1 * (q.half / p.half), dy, k), hex);
      };
      strip(bk, -(p.half - kerb), p.half - kerb, tint);
      // blueberry road (plaza and coaster run-out): rounded pink centre dashes and white edge lines, as geometry
      if (bk === 0 && !gap) {
        if (Math.floor(p.s / 3) % 2 === 0 && p.sec !== 3) quad(B_PLAIN, at(p, 0.22, 0.03, B_PLAIN), at(p, -0.22, 0.03, B_PLAIN), at(q, -0.22, 0.03, B_PLAIN), at(q, 0.22, 0.03, B_PLAIN), '#ff4d6d');
        for (const side of [1, -1]) {
          const e0 = side * (p.half - kerb - 0.5), e1 = side * (p.half - kerb - 0.78), r = q.half / p.half;
          quad(B_PLAIN, at(p, Math.max(e0, e1), 0.03, B_PLAIN), at(p, Math.min(e0, e1), 0.03, B_PLAIN), at(q, Math.min(e0, e1) * r, 0.03, B_PLAIN), at(q, Math.max(e0, e1) * r, 0.03, B_PLAIN), '#f6f7ff');
        }
      }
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
  // owner, 16 Dec 2026 8:36 PM ("I prefer you use actual pine tree, the ones at the back ... maybe lessen it"): the
  // roadside pines are Stage 01's realistic conifer cutouts now, about 60 % of the old count (the plaza tree is
  // RushDressing's grand tree)
  const trees = useMemo(() => pineCutouts('RUSH_PROP_TREES',
    byKind.tree.filter((p, i) => p.id !== 'PLAZA_TREE' && i % 5 < 3).map((p, i) => ({ x: p.x, y: yAt(p) - 0.2, z: p.z, h: 7.5 + (i % 4) * 1.4, yaw: i * 1.7, cell: i })), '#e2eaf3'),
  [byKind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { trees.geometry.dispose(); (trees.material as THREE.Material).dispose(); }, [trees]);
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
  useMemo(() => snowGlitter(mats.snow), [mats]);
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

/**
 * Real snow glitters (owner, 17 Dec 2026: "more realistic ... the textures"): tiny ice crystals in the snow catch the
 * light and wink as you move past them. A hash of small world cells and the camera's position picks a few sparkling
 * crystals near the camera; no textures, a few instructions in the snow's own shader.
 */
function snowGlitter(mat: THREE.Material): void {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vGlitW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vGlitW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vGlitW;\nfloat glitH(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }\n' +
      sh.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
  {
    vec2 gp = vGlitW.xz * 14.0;
    vec2 cell = floor(gp);
    vec3 cq = floor(cameraPosition * 1.6);            // the sparkle moves on as the camera moves
    float h = glitH(vec3(cell, 0.0) + cq * 0.37);
    float d = distance(cameraPosition, vGlitW);
    float dotR = 0.12 + 0.18 * smoothstep(4.0, 20.0, d);  // a tiny round crystal (a little bigger far away, so it still shows)
    float g = step(0.987, h) * smoothstep(dotR, dotR * 0.25, length(fract(gp) - 0.5)) * (1.0 - smoothstep(6.0, 30.0, d));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), g) + vec3(0.25, 0.3, 0.4) * g;
  }`);
  };
  mat.customProgramCacheKey = () => 'rush-snow-glitter';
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
      <RushMidground />
      <DrawCount />
      <Ground />
      <Road />
      <RushWater />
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
