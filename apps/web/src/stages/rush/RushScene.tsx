// Stage 03 · CHRISTMAS RUSH scene module (decision 060; Phase 02 environments from the reference pack): the course,
// drawn from the same track the room simulates (packages/shared/src/rush/track.ts), so what you see is exactly what
// you drive on. A Christmas evening: dusk sky, warm lamps and string lights. Cheap enough for integrated graphics:
// the road, its kerbs and the elevated skirts are one vertex-coloured mesh (with real holes where the bridge deck
// has gaps); the marked ice patches one glossy mesh; barriers one mesh; pillars, checkpoint gates, props and scenery
// are instanced; each area's dressing is merged into one lit and one glowing mesh (RushDressing.tsx); moving
// obstacles, Santa and the power-ups are in RushLive.tsx. No real-time shadows, no volumetrics, no particles.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RUSH, projectOnTrack, rng, sampleAt, type Prop } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { useQuality } from '../../game/quality.ts';
import { rushTrack as track } from './rushClient.ts';
import { RushDressing } from './RushDressing.tsx';
import { RushLive } from './RushLive.tsx';

/** Load status for tests and the HUD's loading screen (a greybox has nothing to download). */
export const rushAssets = {
  environment: 'ready' as const,
  watcher: 'ready' as const,
  problems: [] as string[],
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

/** The road surface, red and white kerbs, peppermint stripes on the bridge, and skirts under raised road. */
function Road() {
  const mesh = useMemo(() => {
    const pos: number[] = [], col: number[] = [], uv: number[] = [];
    const c = new THREE.Color();
    const quad = (a: number[], b: number[], cc: number[], d: number[], hex: string) => {
      c.set(hex);
      for (const v of [a, b, cc, a, cc, d]) { pos.push(v[0], v[1], v[2]); col.push(c.r, c.g, c.b); uv.push(v[3] ?? 0.5, v[4] ?? 0); }
    };
    const S = track.samples;
    for (let i = 0; i < S.length - 1; i++) {
      const p = S[i], q = S[i + 1];
      // uv: across the road (0 at the right edge, 1 at the left) and along it (one texture repeat per 6 m)
      const at = (s: typeof p, off: number, dy = 0.02) => [s.x + s.lx * off, s.y + dy, s.z + s.lz * off, 0.5 + off / (2 * s.half), s.s / 6];
      const kerb = 0.7;
      let base = ROAD[p.sec];
      if (p.sec === 2 && Math.floor(p.s / 3) % 2 === 0) base = '#e04a5a'; // peppermint stripes
      if (p.sec === 3) base = Math.floor(p.s / 4) % 2 ? '#8d97a3' : '#7f8995'; // coaster sleepers
      // a gap in the bridge deck is a real hole: the surface and kerbs are drawn only beside it
      const gap = track.gaps.find((g) => (p.s + q.s) / 2 >= g.s0 && (p.s + q.s) / 2 <= g.s1);
      const strip = (lo: number, hi: number, hex: string, dy = 0.02) => {
        const a = gap ? [[lo, Math.min(hi, gap.lat0)], [Math.max(lo, gap.lat1), hi]] : [[lo, hi]];
        for (const [l0, l1] of a) if (l1 > l0 + 0.01) quad(at(p, l1, dy), at(p, l0, dy), at(q, l0 * (q.half / p.half), dy), at(q, l1 * (q.half / p.half), dy), hex);
      };
      // surface (between the kerbs)
      strip(-(p.half - kerb), p.half - kerb, base);
      // Gingerbread Market: a dashed white racing line down the middle, so the line through the slalom reads
      if (p.sec === 1 && Math.floor(p.s / 3) % 2 === 0) quad(at(p, 0.18, 0.03), at(p, -0.18, 0.03), at(q, -0.18, 0.03), at(q, 0.18, 0.03), '#fff3e0');
      // the Reindeer Pursuit's snow road gets tyre tracks in each lane
      if (p.sec === 5) for (const ln of track.santaLanes) for (const o of [-0.7, 0.7]) quad(at(p, ln + o + 0.18, 0.025), at(p, ln + o - 0.18, 0.025), at(q, ln + o - 0.18, 0.025), at(q, ln + o + 0.18, 0.025), '#cfd8e2');
      // conveyor belts: dark rubber
      for (const cv of track.conveyors) if ((p.s + q.s) / 2 >= cv.s0 && (p.s + q.s) / 2 <= cv.s1) quad(at(p, cv.lat1, 0.04), at(p, cv.lat0, 0.04), at(q, cv.lat0, 0.04), at(q, cv.lat1, 0.04), i % 2 ? '#2b2f36' : '#343a40');
      // kerbs: red and white blocks every 2 m
      const kc = i % 2 ? KERB_A : KERB_B;
      strip(p.half - kerb, p.half, p.edge === 'open' ? '#ffd23f' : kc, 0.05);
      strip(-p.half, -(p.half - kerb), p.edge === 'open' ? '#ffd23f' : kc, 0.05);
      // skirts under raised road, down to the ground
      if (p.y > 0.05 || q.y > 0.05) {
        const low = 0;
        for (const side of [1, -1]) {
          const a = at(p, side * p.half, 0), b = at(q, side * q.half, 0);
          quad(a, [a[0], low, a[2]], [b[0], low, b[2]], b, p.sec === 2 ? '#f6dfe3' : '#5d6a78');
        }
      }
    }
    // start line (checks) and finish line (checks) painted across the road
    for (const [s0, tag] of [[track.startS, 'start'], [track.finishS, 'finish']] as const) {
      const p = sampleAt(track, s0);
      const n = 16;
      for (let j = 0; j < n; j++) for (let r = 0; r < 2; r++) {
        const w = (p.half * 2) / n;
        const o0 = -p.half + j * w, o1 = o0 + w;
        const a0 = r * 0.9 - 0.9, a1 = a0 + 0.9;
        const pt = (o: number, a: number) => [p.x + p.lx * o + p.tx * a, p.y + 0.06, p.z + p.lz * o + p.tz * a];
        quad(pt(o1, a0), pt(o0, a0), pt(o0, a1), pt(o1, a1), (j + r) % 2 ? '#1b1b1f' : (tag === 'finish' ? '#ffffff' : '#f2f2f2'));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide, map: detailTexture('road') }));
    m.name = 'RUSH_ROAD';
    m.receiveShadow = true;
    return m;
  }, []);
  useEffect(() => () => disposeAll(mesh), [mesh]);
  return <primitive object={mesh} />;
}

/** The Frozen Lake's marked ice patches: glossy blue over the snow-packed road (only these slide). */
function Ice() {
  const mesh = useMemo(() => {
    const pos: number[] = [], uv: number[] = [];
    for (const z of track.ice) for (let s = z.s0; s < z.s1; s += 2) {
      const p = sampleAt(track, s), q = sampleAt(track, Math.min(z.s1, s + 2));
      const l0 = Math.max(z.lat0, -p.half + 0.7), l1 = Math.min(z.lat1, p.half - 0.7);
      const at = (a: typeof p, o: number) => [a.x + a.lx * o, a.y + 0.035, a.z + a.lz * o];
      pos.push(...at(p, l1), ...at(p, l0), ...at(q, l0), ...at(p, l1), ...at(q, l0), ...at(q, l1));
      const u = (o: number) => o / 8, v0 = s / 8, v1 = (s + 2) / 8;
      uv.push(u(l1), v0, u(l0), v0, u(l0), v1, u(l1), v0, u(l0), v1, u(l1), v1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    // polished blue ice with streaks and cracks; a faint emissive keeps it bright and readable in the evening light
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#a8dcf5', roughness: 0.08, metalness: 0.3, emissive: '#2a5d80', emissiveIntensity: 0.35, side: THREE.DoubleSide, map: detailTexture('ice') }));
    m.name = 'RUSH_ICE_PATCHES';
    return m;
  }, []);
  useEffect(() => () => disposeAll(mesh), [mesh]);
  return <primitive object={mesh} />;
}

/** Candy barriers along every walled edge (0.9 m, red and white bands), one mesh. Open edges have none. */
function Barriers() {
  const mesh = useMemo(() => {
    const pos: number[] = [], col: number[] = [];
    const c = new THREE.Color();
    const S = track.samples;
    const H = 0.9, T = 0.35;
    const push = (v: number[][], hex: string) => { c.set(hex); for (const p of v) { pos.push(p[0], p[1], p[2]); col.push(c.r, c.g, c.b); } };
    for (let i = 0; i < S.length - 1; i++) {
      const p = S[i], q = S[i + 1];
      if (p.edge === 'open' && q.edge === 'open') continue;
      const hex = Math.floor(p.s / 2.5) % 2 ? '#e8364a' : '#fff8f0';
      for (const side of [1, -1]) {
        const o = (s: typeof p, extra: number) => side * (s.half + extra);
        const P = (s: typeof p, off: number, y: number) => [s.x + s.lx * off, s.y + y, s.z + s.lz * off];
        const a0 = P(p, o(p, 0), 0), a1 = P(p, o(p, 0), H), b0 = P(q, o(q, 0), 0), b1 = P(q, o(q, 0), H);
        const c0 = P(p, o(p, T), H), d0 = P(q, o(q, T), H), c1 = P(p, o(p, T), 0), d1 = P(q, o(q, T), 0);
        push([a0, b0, b1, a0, b1, a1], hex); // inner face
        push([a1, b1, d0, a1, d0, c0], hex); // top
        push([c1, c0, d0, c1, d0, d1], hex); // outer face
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
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, side: THREE.DoubleSide }));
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
    for (let s = 0; s < track.length; s += 9) {
      const p = sampleAt(track, s);
      if (p.y < 1) continue;
      const low = 0;
      for (const side of [1, -1]) out.push({ m: M(p.x + p.lx * side * (p.half - 0.6), (p.y + low) / 2, p.z + p.lz * side * (p.half - 0.6), 0.35, p.y - low, 0.35), c: p.sec === 2 ? (side > 0 ? '#e8364a' : '#fff4f4') : '#c0392b' });
    }
    return out;
  }, []);
  const mesh = useInstances('RUSH_PILLARS', () => new THREE.CylinderGeometry(1, 1, 1, 8), () => new THREE.MeshStandardMaterial({ roughness: 0.5 }), items);
  return <primitive object={mesh} />;
}

/** Checkpoint arches: two posts and a banner over the road at every gate; the finish arch is checkered and taller. */
function Arches() {
  const posts = useMemo(() => {
    const out: { m: THREE.Matrix4; c: string }[] = [];
    for (const g of track.checkpoints) {
      if (g.index === 0 || g.index === track.checkpoints.length - 1) continue; // the start and finish arches are candy canes (RushDressing)
      const p = sampleAt(track, g.s);
      const last = g.index === track.checkpoints.length - 1, first = g.index === 0;
      const h = last || first ? 6 : 4.6;
      const col = last ? '#1b1b1f' : first ? '#2f9e44' : '#2b8a3e';
      for (const side of [1, -1]) out.push({ m: M(p.x + p.lx * side * (p.half + 0.6), p.y + h / 2, p.z + p.lz * side * (p.half + 0.6), 0.5, h, 0.5, p.yaw), c: col });
      out.push({ m: M(p.x, p.y + h - 0.45, p.z, (p.half + 1.1) * 2, last || first ? 1.2 : 0.7, 0.35, p.yaw), c: last ? '#f8f8f8' : first ? '#f3c623' : '#d6336c' });
    }
    return out;
  }, []);
  const mesh = useInstances('RUSH_ARCHES', () => new THREE.BoxGeometry(1, 1, 1), () => new THREE.MeshStandardMaterial({ roughness: 0.6, emissive: '#221111', emissiveIntensity: 0.2 }), posts);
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
  const stalls = useInstances('RUSH_PROP_STALLS', () => new THREE.BoxGeometry(1, 1, 1), () => new THREE.MeshStandardMaterial({ color: '#8b5a2b', roughness: 0.8 }),
    byKind.stall.map((p) => ({ m: M(p.x, yAt(p) + 1.2, p.z, p.r * 1.6, 2.4, p.r * 1.6) })));
  const roofs = useInstances('RUSH_PROP_ROOFS', () => new THREE.ConeGeometry(1, 1, 4), () => new THREE.MeshStandardMaterial({ color: '#f5f0ea', roughness: 0.7 }),
    byKind.stall.map((p) => ({ m: M(p.x, yAt(p) + 3.0, p.z, p.r * 1.35, 1.3, p.r * 1.35, Math.PI / 4) })));
  const snow = useInstances('RUSH_PROP_SNOWMEN', () => new THREE.SphereGeometry(1, 12, 10), () => new THREE.MeshStandardMaterial({ color: '#fbfdff', roughness: 0.9 }),
    byKind.snowman.flatMap((p) => [{ m: M(p.x, 0.9, p.z, p.r, p.r * 0.95, p.r) }, { m: M(p.x, 2.15, p.z, p.r * 0.65, p.r * 0.65, p.r * 0.65) }]));
  const rocks = useInstances('RUSH_PROP_ROCKS', () => new THREE.DodecahedronGeometry(1, 0), () => new THREE.MeshStandardMaterial({ color: '#a9cbe0', roughness: 0.3, metalness: 0.1 }),
    byKind.rock.map((p) => ({ m: M(p.x, 0.6, p.z, p.r, p.r * 0.7, p.r) })));
  const trees = useInstances('RUSH_PROP_TREES', () => new THREE.ConeGeometry(1, 1, 10), () => new THREE.MeshStandardMaterial({ color: '#1f6b3a', roughness: 0.8 }),
    byKind.tree.filter((p) => p.id !== 'PLAZA_TREE').map((p) => ({ m: M(p.x, yAt(p) + 3.2, p.z, p.r * 1.6, 6.4, p.r * 1.6) }))); // the plaza tree is RushDressing's grand tree
  return <>{[stalls, roofs, snow, rocks, trees].map((m) => <primitive key={m.name} object={m} />)}</>;
}

/**
 * Scenery beside the course (no collisions, never on a road): pine forests, gingerbread houses in the market, candy
 * canes on the bridge banks, the toy factory at the end. Seeded, so every browser draws the same scene.
 */
function Scenery() {
  const quality = useQuality();
  const { pines, houses, canes } = useMemo(() => {
    const r = rng(0x5ce7e);
    const pines: { m: THREE.Matrix4; c: string }[] = [], houses: { m: THREE.Matrix4; c: string }[] = [], canes: { m: THREE.Matrix4; c: string }[] = [];
    const clear = (x: number, z: number, margin: number) => {
      const p = projectOnTrack(track, x, z);
      return Math.abs(p.lat) > p.half + margin;
    };
    for (let s = 0; s < track.length; s += 6) {
      const p = sampleAt(track, s);
      for (const side of [1, -1]) {
        const off = side * (p.half + 4 + r() * 18);
        const x = p.x + p.lx * off + (r() - 0.5) * 4, z = p.z + p.lz * off + (r() - 0.5) * 4;
        if (!clear(x, z, 3)) continue;
        if (p.sec === 1) continue; // the market's gingerbread houses and stalls are in RushDressing
        if (p.sec === 1 && r() < 0.8) houses.push({ m: M(x, 2, z, 4 + r() * 3, 4 + r() * 2, 4 + r() * 3, p.yaw), c: ['#a0613a', '#b87445', '#c98c58'][Math.floor(r() * 3)] });
        else if (p.sec === 2 && r() < 0.5) canes.push({ m: M(x, 1.5, z, 0.3, 3 + r() * 2, 0.3), c: r() < 0.5 ? '#e8364a' : '#fff4f4' });
        else if (r() < (p.sec === 0 || p.sec === 6 ? 0.25 : 0.7)) { const h = 5 + r() * 6; pines.push({ m: M(x, h / 2, z, 1.4 + r(), h, 1.4 + r()), c: r() < 0.15 ? '#2e8b57' : '#1d5e36' }); }
      }
    }
    return { pines, houses, canes };
  }, []);
  const shown = quality === 'low' ? pines.filter((_, i) => i % 2 === 0) : pines;
  const pm = useInstances(`RUSH_PINES_${quality}`, () => new THREE.ConeGeometry(1, 1, 7), () => new THREE.MeshStandardMaterial({ roughness: 0.9 }), shown);
  const hm = useInstances('RUSH_HOUSES', () => new THREE.BoxGeometry(1, 1, 1), () => new THREE.MeshStandardMaterial({ roughness: 0.85 }), houses);
  const cm = useInstances('RUSH_CANES', () => new THREE.CylinderGeometry(1, 1, 1, 8), () => new THREE.MeshStandardMaterial({ roughness: 0.4 }), canes);
  return <>{[pm, hm, cm].map((m) => <primitive key={m.name} object={m} />)}</>;
}

/** Ground: snow everywhere, the snowy canyon under the Peppermint Bridge, the frozen lake. */
function Ground() {
  const b = track.bounds;
  const br = track.sections[2], lk = track.sections[4];
  const canyon = sampleAt(track, (br.from + br.to) / 2);
  const lake = sampleAt(track, (lk.from + lk.to) / 2);
  const W = b.maxX - b.minX + 400, D = b.maxZ - b.minZ + 400;
  const snow = useMemo(() => { const t = detailTexture('snow'); t.repeat.set(W / 9, D / 9); return t; }, [W, D]);
  useEffect(() => () => snow.dispose(), [snow]);
  return (
    <group name="RUSH_GROUND">
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(b.minX + b.maxX) / 2, -0.12, (b.minZ + b.maxZ) / 2]} receiveShadow>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color="#e3ebf5" roughness={0.95} map={snow} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, canyon.yaw]} position={[canyon.x, -0.06, canyon.z]}>
        <planeGeometry args={[40, 250]} />
        <meshStandardMaterial color="#9fb6cc" roughness={0.6} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[lake.x, -0.05, lake.z]}>
        <circleGeometry args={[95, 40]} />
        <meshStandardMaterial color="#bfe3f3" roughness={0.15} metalness={0.15} />
      </mesh>
    </group>
  );
}

/** A Christmas evening (reference pack mood): a dusk sky dome (deep blue above, a warm glow at the horizon), soft blue
 *  moonlight and a sky fill bright enough to read the road; the warmth comes from the lamps and string lights. */
function Evening() {
  const { scene, gl } = useThree();
  const quality = useQuality();
  const sky = useMemo(() => {
    const g = new THREE.SphereGeometry(900, 24, 16);
    const col: number[] = [];
    const top = new THREE.Color('#14204a'), mid = new THREE.Color('#3b4f8c'), low = new THREE.Color('#f0a46e');
    const c = new THREE.Color();
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const h = p.getY(i) / 900;
      if (h > 0.25) c.copy(mid).lerp(top, Math.min(1, (h - 0.25) / 0.6)); else c.copy(low).lerp(mid, Math.max(0, (h + 0.05) / 0.3));
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    m.name = 'RUSH_SKY';
    m.renderOrder = -1;
    return m;
  }, []);
  useEffect(() => () => disposeAll(sky), [sky]);
  useEffect(() => {
    const prevFog = scene.fog, prevBg = scene.background, prevExp = gl.toneMappingExposure;
    scene.fog = new THREE.Fog('#4a5a8a', 110, quality === 'low' ? 420 : 650);
    scene.background = new THREE.Color('#1c2a55');
    gl.toneMappingExposure = 1.1;
    return () => { scene.fog = prevFog; scene.background = prevBg; gl.toneMappingExposure = prevExp; };
  }, [scene, gl, quality]);
  useFrame(({ gl: r, camera }) => { rushAssets.drawCalls = r.info.render.calls; sky.position.copy(camera.position); });
  return (
    <>
      <primitive object={sky} />
      <hemisphereLight args={['#b6c8f5', '#5f5878', 1.45]} />
      <directionalLight position={[-140, 200, 90]} intensity={1.25} color="#c8d6ff" />
      <directionalLight position={[160, 60, -120]} intensity={0.55} color="#ffc28a" />
    </>
  );
}

/**
 * Snow-covered mountains all round the North Pole (one mesh, unlit vertex colours, outside the fog): dusky violet
 * slopes and pink-lit snow caps against the evening sky. A backdrop only; no collisions.
 */
function Mountains() {
  const mesh = useMemo(() => {
    const b = track.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const R = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 380;
    const r = rng(0x30447);
    const parts: THREE.BufferGeometry[] = [];
    // the foot fades into the haze (the fog colour), the slopes are dusky violet, the caps catch the pink sunset
    const base = new THREE.Color('#56679a'), mid = new THREE.Color('#5d5a92'), cap = new THREE.Color('#f6dfe6'), c = new THREE.Color();
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + r() * 0.08, d = R + r() * 160;
      const h = 45 + r() * 70, w = 60 + r() * 50;
      const g = new THREE.ConeGeometry(w, h, 6 + Math.floor(r() * 3), 3).toNonIndexed();
      g.rotateY(r() * 6);
      g.translate(cx + Math.cos(a) * d, h / 2 - 8, cz + Math.sin(a) * d);
      const pos = g.attributes.position, col: number[] = [];
      for (let k = 0; k < pos.count; k++) {
        const u = (pos.getY(k) + 8) / h;
        if (u > 0.6) c.copy(cap); else c.copy(base).lerp(mid, Math.min(1, u / 0.6));
        col.push(c.r, c.g, c.b);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.deleteAttribute('uv'); g.deleteAttribute('normal');
      parts.push(g);
    }
    const geo = mergeGeometries(parts)!;
    for (const p of parts) p.dispose();
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    m.name = 'RUSH_MOUNTAINS';
    return m;
  }, []);
  useEffect(() => () => disposeAll(mesh), [mesh]);
  return <primitive object={mesh} />;
}

export function RushScene({ room }: { room: TrialRoom }) {
  return (
    <group name="STG03_CHRISTMAS_RUSH">
      <Evening />
      <Mountains />
      <Ground />
      <Road />
      <Ice />
      <Barriers />
      <Pillars />
      <Arches />
      <Props />
      <Scenery />
      <RushDressing />
      <RushLive room={room} />
    </group>
  );
}

export function preloadRush() { /* greybox: nothing to download */ }

/** For tests: the course length and section boundaries the scene was built from. */
export const rushLayout = { length: track.length, sections: track.sections.map((s) => ({ name: s.name, from: Math.round(s.from), to: Math.round(s.to) })), id: RUSH.id };
