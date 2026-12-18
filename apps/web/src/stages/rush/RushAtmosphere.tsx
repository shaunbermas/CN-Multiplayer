// Stage 03 · Jingle Rush atmosphere (decision 074; owner, 16 Dec 2026: "Add a mist effect in stage 3 to block also the
// background assets that looks plain and cheap ... See how we did in stage 1 ... Also add a bit of blizzard that is
// realistic"). Built like Stage 01's FieldMist, but clean candy-lavender instead of grey, and tiered for old laptops:
//   RushMist      soft noise mist in three kinds of sheet, all following the course:
//                   - a ground layer drifting over the road at knee height (and a second, thinner one above it)
//                   - mist banks hanging across the road every so often (things come out of the mist as you drive)
//                   - mist walls beside the course, so the painted backdrop sits behind layers of haze
//                 Each kind is ONE merged mesh (one draw call), fades out right in front of the camera and at its edges
//                 (no hard lines where a sheet starts or ends), and takes the fog colour of the evening or the night.
//   RushBlizzard  falling, wind-blown snowflakes in a box that travels with the camera: one point cloud, moved
//                 entirely in the vertex shader (no per-frame uploads), gusting wind, bigger soft flakes near the lens.
// Presentation only: nothing here touches the race.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { rng, type Track } from '@cn-trials/shared';
import { useQuality } from '../../game/quality.ts';
import type { Quality } from '../../game/quality.ts';
import { rushTrack as track } from './rushClient.ts';
import { rushNight, rushWeather } from './RushArt.tsx';

/** What the current tier turned on, for tests (window.__cn.assets().rushAtmosphere). */
export const rushAtmosphereStatus = { mistSheets: 0, mistBanks: 0, mistWalls: 0, flakes: 0 };

/** Per-tier settings: ground layers, metres between banks, wall layers, snowflakes. */
export const RUSH_ATMOSPHERE: Record<Quality, { ground: number; bankEvery: number; walls: number; flakes: number }> = {
  // decision 077 (owner: "some weird lines shown on the background"): the tall mist walls beside the course are off;
  // their folds on the inside of bends and their joins read as light columns. The exponential fog and the matte
  // layers' own fog already give the depth.
  low: { ground: 1, bankEvery: 120, walls: 0, flakes: 900 },
  medium: { ground: 1, bankEvery: 85, walls: 0, flakes: 2000 }, // decision 091: one ground layer (was 2)
  high: { ground: 2, bankEvery: 70, walls: 0, flakes: 3200 },
};

// ------------------------------------------------------------------------------------------ mist
const mistVertex = /* glsl */ `
attribute float aA; varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying float vA;
void main() { vUv = uv; vA = aA; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const mistFragment = /* glsl */ `
uniform float uTime; uniform vec3 uColor; uniform float uOpacity; uniform float uVertical; varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying float vA;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  bool vert = uVertical > 0.5;
  // Decision 091: the cheap factors first (sheet margins, near fade, edge-on fade); where they are zero the noise is
  // skipped. Two noise octaves (the third added 15% of fine grain that does not read in mist).
  float k = vert ? (1.0 - smoothstep(0.25, 1.0, vUv.y)) * smoothstep(0.0, 0.08, vUv.y) : smoothstep(0.0, 0.2, vUv.y) * (1.0 - smoothstep(0.8, 1.0, vUv.y));
  // never a hard edge: fade right in front of the camera, and wherever the sheet's own alpha says so
  k *= smoothstep(3.0, 14.0, distance(cameraPosition, vWorld)) * vA;
  // a vertical sheet seen edge-on would show as a bright seam: fade it as the view slides along it
  if (vert) { vec3 v = normalize(cameraPosition - vWorld); k *= smoothstep(0.25, 0.7, abs(dot(normalize(vN), v))); }
  if (k * uOpacity < 0.004) discard;
  // vertical sheets scroll along their own length (u, metres) and up; ground sheets drift over the world
  vec2 p = vert ? vec2(vUv.x * 0.05 + uTime * 0.05, vWorld.y * 0.16 - uTime * 0.012) : vWorld.xz * 0.045 + vec2(uTime * 0.035, uTime * 0.016);
  float n = noise(p) * 0.63 + noise(p * 2.3 + 5.0) * 0.37;
  float a = (vert ? smoothstep(0.18, 0.72, n) : smoothstep(0.22, 0.8, n)) * k;
  gl_FragColor = vec4(uColor, a * uOpacity);
  #include <colorspace_fragment>
}`;

interface Strip { pos: number[]; uv: number[]; a: number[]; idx: number[] }
const strip = (): Strip => ({ pos: [], uv: [], a: [], idx: [] });
function toGeometry(s: Strip): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uv, 2));
  g.setAttribute('aA', new THREE.Float32BufferAttribute(s.a, 1));
  g.setIndex(s.idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
/** Add a quad row: two vertices per station (a, b), joined to the previous station of the same run. */
function addPair(s: Strip, a: number[], b: number[], u: number, va: number, vb: number, alpha: number, join: boolean) {
  const n = s.pos.length / 3;
  s.pos.push(...a, ...b); s.uv.push(u, va, u, vb); s.a.push(alpha, alpha);
  if (join) s.idx.push(n - 2, n, n - 1, n - 1, n, n + 1);
}

/** Distance from a point to the nearest road edge (negative on the road), checked along the whole course. */
function roadClearance(t: Track, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < t.samples.length; i += 2) {
    const q = t.samples[i];
    best = Math.min(best, Math.hypot(q.x - x, q.z - z) - q.half);
  }
  return best;
}

export function buildMist(t: Track, q: Quality) {
  const cfg = RUSH_ATMOSPHERE[q];
  const STEP = 4;
  // ground layers: a ribbon over the road and a little past its edges, following its height
  const ground = strip();
  const layers = [[0.45, 9], [1.5, 14]].slice(0, cfg.ground);
  for (const [h, extra] of layers) {
    let first = true;
    for (let s = 0; s <= t.length; s += STEP) {
      const p = t.samples[Math.min(t.samples.length - 1, Math.round(s / 2))];
      const w = p.half + extra;
      addPair(ground, [p.x + p.lx * w, p.y + h, p.z + p.lz * w], [p.x - p.lx * w, p.y + h, p.z - p.lz * w], s, 0, 1, 1, !first);
      first = false;
    }
  }
  // banks across the road: a short vertical curtain, wider than the road, every `bankEvery` metres (not on the coaster
  // lift and drop, where the karts fly through the air anyway)
  const banks = strip();
  let nb = 0;
  for (let s = 40; s < t.length - 20; s += cfg.bankEvery) {
    if (s > t.coaster.from - 6 && s < t.coaster.to + 6) continue;
    const p = t.samples[Math.round(s / 2)];
    const w = p.half + 8, H = 8;
    for (let i = 0; i <= 8; i++) {
      const f = i / 8, lat = -w + 2 * w * f;
      const edge = Math.min(1, Math.min(f, 1 - f) * 5); // soft both ends
      addPair(banks, [p.x + p.lx * lat, p.y - 0.3, p.z + p.lz * lat], [p.x + p.lx * lat, p.y + H, p.z + p.lz * lat], s * 3 + lat, 0, 1, edge, i > 0);
    }
    nb++;
  }
  // walls beside the course: tall soft haze a little way out on both sides, faded out wherever it would stand on (or
  // close to) another part of the road
  const walls = strip();
  const wallLayers = [[16, 22], [34, 30]].slice(0, cfg.walls);
  for (const [off, H] of wallLayers) for (const side of [1, -1]) {
    let first = true;
    for (let s = 0; s <= t.length; s += STEP) {
      const p = t.samples[Math.min(t.samples.length - 1, Math.round(s / 2))];
      const d = p.half + off;
      const x = p.x + p.lx * side * d, z = p.z + p.lz * side * d;
      const clear = roadClearance(t, x, z);
      const alpha = Math.max(0, Math.min(1, (clear - 4) / 8));
      addPair(walls, [x, -0.5, z], [x, Math.max(0, p.y) + H, z], s, 0, 1, alpha, !first);
      first = false;
    }
  }
  return { ground: toGeometry(ground), banks: toGeometry(banks), walls: toGeometry(walls), counts: { ground: layers.length, banks: nb, walls: wallLayers.length * 2 } };
}

const MIST_DAY = new THREE.Color('#e8f0f8'), MIST_NIGHT = new THREE.Color('#6f8fa8');

export function RushMist() {
  const quality = useQuality();
  const { scene } = useThree();
  const group = useMemo(() => {
    const g = new THREE.Group();
    g.name = 'RUSH_MIST';
    const m = buildMist(track, quality);
    const make = (vertical: boolean, opacity: number) => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: MIST_DAY.clone() }, uOpacity: { value: opacity }, uVertical: { value: vertical ? 1 : 0 } },
      vertexShader: mistVertex, fragmentShader: mistFragment,
    });
    const parts: [string, THREE.BufferGeometry, boolean, number, number][] = [
      ['RUSH_MIST_Walls', m.walls, true, 0.5, 3],
      ['RUSH_MIST_Ground', m.ground, false, 0.32, 4],
      ['RUSH_MIST_Banks', m.banks, true, 0.36, 5],
    ];
    for (const [name, geo, vertical, op, order] of parts) {
      if (!geo.getAttribute('position')?.count) { geo.dispose(); continue; }
      const mesh = new THREE.Mesh(geo, make(vertical, op));
      mesh.name = name;
      mesh.renderOrder = order;
      mesh.frustumCulled = false; // course-long strips: always partly in view
      g.add(mesh);
    }
    rushAtmosphereStatus.mistSheets = m.counts.ground; rushAtmosphereStatus.mistBanks = m.counts.banks; rushAtmosphereStatus.mistWalls = m.counts.walls;
    return g;
  }, [quality]);
  useEffect(() => () => {
    group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    rushAtmosphereStatus.mistSheets = rushAtmosphereStatus.mistBanks = rushAtmosphereStatus.mistWalls = 0;
  }, [group]);
  const col = useMemo(() => new THREE.Color(), []);
  useFrame((state) => {
    // lighter than the fog by day; a moonlit blue haze at night
    const fog = scene.fog as THREE.FogExp2 | null;
    col.copy(MIST_DAY).lerp(MIST_NIGHT, rushNight.n);
    if (fog) col.lerp(fog.color, 0.25);
    for (const c of group.children) {
      const u = ((c as THREE.Mesh).material as THREE.ShaderMaterial).uniforms;
      u.uTime.value = state.clock.elapsedTime;
      u.uColor.value.copy(col);
    }
  });
  return <primitive object={group} />;
}

// ------------------------------------------------------------------------------------------ blizzard
const BOX = new THREE.Vector3(56, 26, 56);

const snowVertex = /* glsl */ `
attribute float aSeed; uniform vec3 uCam, uOff, uBox; uniform float uTime, uViewH, uSize; varying float vA; varying float vSoft;
void main() {
  float sp = 0.7 + 0.6 * aSeed;                                  // heavier flakes fall and drift faster
  vec3 p = position * uBox + uOff * sp;
  // a little flutter: each flake swirls on its own small circle
  float ph = aSeed * 40.0 + uTime * (1.2 + aSeed * 1.6);
  p += vec3(sin(ph), 0.0, cos(ph * 0.8)) * (0.25 + 0.35 * aSeed);
  // wrap the field into a box centred on the camera (endless snowfall with a fixed number of flakes)
  p = mod(p - uCam + 0.5 * uBox, uBox) - 0.5 * uBox + uCam;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float d = -mv.z;
  gl_Position = projectionMatrix * mv;
  float size = uSize * (0.45 + aSeed * aSeed * 1.3);
  gl_PointSize = clamp(size * projectionMatrix[1][1] * uViewH * 0.5 / max(d, 0.1), 1.0, 22.0);
  // fade in past the lens and out toward the edge of the box (the fog takes over there)
  vA = smoothstep(0.8, 3.0, d) * (1.0 - smoothstep(18.0, 27.0, length(p - uCam)));
  vSoft = smoothstep(2.0, 9.0, gl_PointSize);                     // big near flakes are softer (out of focus)
}`;
const snowFragment = /* glsl */ `
uniform vec3 uColor; uniform float uAlpha; varying float vA; varying float vSoft;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float a = mix(smoothstep(1.0, 0.45, d), pow(1.0 - d, 1.6) * 0.7, vSoft) * vA * uAlpha;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}`;

const SNOW_DAY = new THREE.Color('#ffffff'), SNOW_NIGHT = new THREE.Color('#dfe6ff');

export function RushBlizzard() {
  const quality = useQuality();
  const { camera, gl } = useThree();
  const n = RUSH_ATMOSPHERE[quality].flakes;
  const points = useMemo(() => {
    const r = rng(7303);
    const pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = r(); pos[i * 3 + 1] = r(); pos[i * 3 + 2] = r(); seed[i] = r(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uCam: { value: new THREE.Vector3() }, uOff: { value: new THREE.Vector3() }, uBox: { value: BOX.clone() }, uTime: { value: 0 }, uViewH: { value: 900 }, uSize: { value: 0.11 },
        uColor: { value: SNOW_DAY.clone() }, uAlpha: { value: 0.9 } },
      vertexShader: snowVertex, fragmentShader: snowFragment,
    });
    const p = new THREE.Points(g, mat);
    p.name = 'RUSH_BLIZZARD';
    p.frustumCulled = false; // it always surrounds the camera
    p.renderOrder = 8;
    return p;
  }, [n]);
  useEffect(() => { rushAtmosphereStatus.flakes = n; return () => { points.geometry.dispose(); (points.material as THREE.Material).dispose(); rushAtmosphereStatus.flakes = 0; }; }, [points, n]);
  const wind = useMemo(() => ({ off: new THREE.Vector3(), size: new THREE.Vector2() }), []);
  useFrame((state, dt) => {
    const u = (points.material as THREE.ShaderMaterial).uniforms;
    const t = state.clock.elapsedTime, d = Math.min(dt, 0.1);
    // gusting wind (a few slow sines): mostly sideways, sometimes a strong blow, never still
    const gust = 0.6 + 0.4 * Math.sin(t * 0.23) + 0.35 * Math.max(0, Math.sin(t * 0.61 + 1.3)) ** 3;
    // the whiteout: a gale drives the snow sideways, thicker and bigger
    const w = rushWeather.whiteout, gale = 1 + 4.5 * w;
    wind.off.x += (3.2 * gust + 0.6 * Math.sin(t * 0.9)) * gale * d;
    wind.off.z += (1.6 * gust + 0.5 * Math.cos(t * 0.7)) * gale * d;
    wind.off.y -= (2.1 + 0.8 * gust) * (1 + 0.8 * w) * d;
    u.uSize.value = 0.11 * (1 + 0.7 * w);
    u.uAlpha.value = 0.9 + 0.1 * w;
    // keep the numbers small (the shader wraps by the box anyway)
    if (Math.abs(wind.off.x) > 1e4) wind.off.x %= BOX.x * 10;
    if (Math.abs(wind.off.y) > 1e4) wind.off.y %= BOX.y * 10;
    if (Math.abs(wind.off.z) > 1e4) wind.off.z %= BOX.z * 10;
    u.uOff.value.copy(wind.off);
    u.uCam.value.copy(camera.position);
    u.uTime.value = t;
    gl.getDrawingBufferSize(wind.size);
    u.uViewH.value = wind.size.y;
    u.uColor.value.copy(SNOW_DAY).lerp(SNOW_NIGHT, rushNight.n);
  });
  return <primitive object={points} />;
}

/** The whole atmosphere (mounted by RushScene). */
export function RushAtmosphere() {
  return (
    <>
      <RushMist />
      <RushBlizzard />
    </>
  );
}
