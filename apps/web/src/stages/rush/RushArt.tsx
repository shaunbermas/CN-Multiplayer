// Christmas Rush (Stage 03): the art pass the owner asked for on 15 Dec 2026 (decision 063).
//   "make the environment outside the track a png to lessen the size of this stage similar to what we did on stage 1
//    and 2" ... "make the actual track and within the view of players more detailed in texture" ... "Add real trees or
//    at least a png of it. Use the gift boxes same as in stage 2. Add those christmas lights as well" ... "add a part of
//    the map where it became night so its more engaging".
// Everything here follows what Stages 01 and 02 already do:
//   - painted panoramas on inward cylinders round the course (Stage 02 MatteLayers): the North Pole ranges and the
//     forest outside the course, painted by tools/stage03/generate_rush_art.py. They replace the 3D mountain cones
//     and the forest of cone pines: two draw calls and a few hundred triangles instead of thousands.
//   - tree images on three crossed planes (Stage 01 MidgroundTrees), alpha-clipped, one draw call for every tree.
//   - Christmas lights as soft point sprites with glows (Stage 02 string lights) and warm light pools on the road.
//   - Stage 02's gift boxes: the same wrapping-paper atlas cells and bows, in piles along the course.
//   - a night section: from the coaster tunnel to the finish the evening turns to night (stars, an aurora, darker
//     scenery, the lights brighter), and back to the evening at the start plaza.
// Decorative only: nothing here collides.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { jumpLift, projectOnTrack, rng, sampleAt } from '@cn-trials/shared';
import { useQuality } from '../../game/quality.ts';
import { Decals, Dots, type AtlasCell } from '../agawan/streetKit.ts';
import art from '../../../../../blender/exports/stage03/STAGE_03_ART.json';
import mountainsUrl from '../../../../../blender/exports/stage03/MP04_NorthPole.webp?url';
import mountainsLightUrl from '../../../../../blender/exports/stage03/MP04_NorthPole_Lights.webp?url';
import forestUrl from '../../../../../blender/exports/stage03/MP05_Candyland.webp?url';
import forestLightUrl from '../../../../../blender/exports/stage03/MP05_Candyland_Lights.webp?url';
import treesUrl from '../../../../../blender/exports/stage03/T03_Trees.webp?url';
import snowUrl from '../../../../../blender/exports/stage03/T03_Snow.webp?url';
import giftAtlasUrl from '../../../../../blender/exports/stage02/T02_StreetAtlas.webp?url';
import { Kit, candyPost, chunked, disposeChunked, kitLit, peppermint } from './rushKit.ts';
import { localKart, rushTrack as track } from './rushClient.ts';

/** Load problems, for the HUD's error panel and the tests. */
export const rushArtStatus = { problems: [] as string[], trees: 0, bulbs: 0, gifts: 0, pools: 0, matte: 0, curtain: null as null | { repeat: number; length: number; min: number; max: number }, infield: null as null | { x: number; z: number; clear: number; repeat: number; min: number; max: number } };

const loader = new THREE.TextureLoader();
export function rushTexture(url: string, label: string, repeat = true): THREE.Texture {
  const t = loader.load(url, undefined, undefined, () => rushArtStatus.problems.push(`${label} failed to load`));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** A normal map (linear data, not colour); decision 074 surface textures come with one each. */
export function rushNormal(url: string, label: string): THREE.Texture {
  const t = rushTexture(url, label);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// ------------------------------------------------------------------------------------------------ day and night
/**
 * How dark it is at a distance along the course: the evening (0) through the plaza, market, bridge and coaster; the
 * coaster tunnel turns it to night (1), which lasts over the Frozen Lake, Santa's Pursuit and the Toy Factory.
 */
export function nightAt(s: number): number {
  const tun = track.coaster.parts.find((p) => p.key === 'tunnel')!;
  const a = tun.from - 6, b = tun.to + 14;
  const t = Math.max(0, Math.min(1, (s - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** The current night level (0 evening .. 1 night), eased; written by RushSky every frame, read by the materials. */
export const rushNight = { n: 0, target: 0 };

// a bright, cheerful late afternoon and a festive blue-violet Christmas night (owner, 15 Dec 2026: "more christmassy,
// more lively ... this should not feel more of a thriller"); never black
// decision 074 (owner, 16 Dec 2026: "add a mist effect ... like stage 1 ... polished, clean, there's depth"): a soft
// snowy blue-hour haze instead of a clear blue sky. Exponential fog like Stage 01's, tinted candy lavender (never grey
// or grimy); the far backdrop dissolves into it, so the course reads in layers: road, roadside, midground, mountains.
const DAY = { top: '#34479e', mid: '#8a90d4', low: '#f0bfd6', fog: '#b7b3df' };
const NIGHT = { top: '#0d1a4a', mid: '#283c8c', low: '#6a52aa', fog: '#36408a' };
/** Fog (exp2): share of the fog colour at distance d = 1 - exp(-(density * d)^2). 50 m 15 %, 100 m 49 %, 150 m 80 %. */
export const RUSH_FOG = { density: 0.0082 };

/**
 * The sky, fog and lights for the evening and the night. The sky is one gradient dome; at night it fades to deep blue
 * with stars and a slow green aurora (a few lines of shader, no textures). Fog, background and the three lights follow
 * the same level, so the whole course darkens together and the Christmas lights carry the night.
 */
export function RushSky() {
  const { scene, gl, camera } = useThree();
  const quality = useQuality();
  const parts = useMemo(() => {
    const g = new THREE.SphereGeometry(900, 32, 16);
    const c = (h: string) => new THREE.Color(h);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uNight: { value: 0 }, uTime: { value: 0 }, uFog: { value: c(DAY.fog) },
        dTop: { value: c(DAY.top) }, dMid: { value: c(DAY.mid) }, dLow: { value: c(DAY.low) },
        nTop: { value: c(NIGHT.top) }, nMid: { value: c(NIGHT.mid) }, nLow: { value: c(NIGHT.low) },
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float uNight, uTime; uniform vec3 dTop, dMid, dLow, nTop, nMid, nLow, uFog; varying vec3 vP;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){
          float h = vP.y;
          vec3 top = mix(dTop, nTop, uNight), mid = mix(dMid, nMid, uNight), low = mix(dLow, nLow, uNight);
          vec3 col = h > 0.25 ? mix(mid, top, smoothstep(0.25, 0.85, h)) : mix(low, mid, smoothstep(-0.05, 0.25, h));
          // stars (fixed in the dome), twinkling a little
          vec2 sp = vec2(atan(vP.z, vP.x) * 160.0, h * 260.0);
          vec2 cell = floor(sp);
          float st = step(0.985, h21(cell)) * smoothstep(0.08, 0.3, h);
          float d = length(fract(sp) - 0.5);
          st *= smoothstep(0.35, 0.0, d) * (0.6 + 0.4 * sin(uTime * 2.0 + h21(cell + 3.1) * 30.0));
          // aurora: soft green and teal curtains low in the north-west sky
          float a = atan(vP.z, vP.x);
          float band = smoothstep(0.12, 0.3, h) * smoothstep(0.62, 0.32, h);
          float wave = sin(a * 3.0 + uTime * 0.07) * 0.5 + sin(a * 7.0 - uTime * 0.11) * 0.3 + sin(a * 13.0 + uTime * 0.05) * 0.2;
          float curtain = band * smoothstep(0.1, 0.9, wave * 0.5 + 0.5) * (0.6 + 0.4 * sin(a * 40.0 + h * 30.0 + uTime * 0.3));
          vec3 aur = mix(vec3(0.15, 0.95, 0.55), vec3(1.0, 0.45, 0.85), 0.5 + 0.5 * sin(a * 2.0 + uTime * 0.05));
          col += (st * 1.2) * uNight + aur * curtain * 0.22 * uNight;
          // decision 074: the low sky dissolves into the fog, like Stage 01's horizon
          col = mix(col, uFog, 0.94 * (1.0 - smoothstep(-0.02, 0.4, h)));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const dome = new THREE.Mesh(g, mat);
    dome.name = 'RUSH_SKY';
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    const hemi = new THREE.HemisphereLight('#b6c8f5', '#5f5878', 1.45);
    const moon = new THREE.DirectionalLight('#c8d6ff', 1.25);
    moon.position.set(-140, 200, 90);
    const warm = new THREE.DirectionalLight('#ffc28a', 0.55);
    warm.position.set(160, 60, -120);
    hemi.name = 'LGT_RUSH_Sky'; moon.name = 'LGT_RUSH_Moon'; warm.name = 'LGT_RUSH_Sunset';
    return { dome, mat, hemi, moon, warm };
  }, []);
  useEffect(() => {
    const prevFog = scene.fog, prevBg = scene.background, prevExp = gl.toneMappingExposure;
    scene.fog = new THREE.FogExp2(DAY.fog, RUSH_FOG.density);
    scene.background = new THREE.Color(DAY.fog);
    gl.toneMappingExposure = 1.1;
    scene.add(parts.hemi, parts.moon, parts.warm);
    return () => {
      scene.fog = prevFog; scene.background = prevBg; gl.toneMappingExposure = prevExp;
      scene.remove(parts.hemi, parts.moon, parts.warm);
    };
  }, [scene, gl, quality, parts]);
  useEffect(() => () => { parts.dome.geometry.dispose(); parts.mat.dispose(); parts.hemi.dispose(); parts.moon.dispose(); parts.warm.dispose(); }, [parts]);
  const cD = useMemo(() => ({ fogD: new THREE.Color(DAY.fog), fogN: new THREE.Color(NIGHT.fog), hD: new THREE.Color('#b6c8f5'), hN: new THREE.Color('#aab9ff'), gD: new THREE.Color('#7a7398'), gN: new THREE.Color('#4a4f8e'), mD: new THREE.Color('#c8d6ff'), mN: new THREE.Color('#8fa6ff') }), []);
  useFrame((state, dt) => {
    // where the view is: your kart's distance along the course, or the camera's when you are not driving
    const fixedView = (window as unknown as { __cnView?: unknown }).__cnView;
    const s = localKart.active && localKart.s > 0 && !fixedView ? localKart.s : projectOnTrack(track, camera.position.x, camera.position.z).s;
    const want = (window as unknown as { __cnNight?: number }).__cnNight ?? nightAt(s);
    rushNight.target = want;
    rushNight.n += (want - rushNight.n) * (1 - Math.exp(-Math.min(dt, 0.1) * 2.5));
    if (Math.abs(want - rushNight.n) < 0.002) rushNight.n = want;
    const n = rushNight.n;
    parts.mat.uniforms.uNight.value = n;
    parts.mat.uniforms.uTime.value = state.clock.elapsedTime;
    parts.dome.position.copy(camera.position);
    const fog = scene.fog as THREE.FogExp2 | null;
    if (fog) { fog.color.copy(cD.fogD).lerp(cD.fogN, n); parts.mat.uniforms.uFog.value.copy(fog.color); }
    if (scene.background instanceof THREE.Color && fog) scene.background.copy(fog.color);
    // night stays readable: a cool moonlit fill, the warm sunset light goes out
    parts.hemi.intensity = 1.6 - 0.5 * n;
    parts.hemi.color.copy(cD.hD).lerp(cD.hN, n);
    parts.hemi.groundColor.copy(cD.gD).lerp(cD.gN, n);
    parts.moon.intensity = 1.25 - 0.5 * n;
    parts.moon.color.copy(cD.mD).lerp(cD.mN, n);
    parts.warm.intensity = 0.55 * (1 - n) + 0.3 * n; // a warm festive glow stays on at night
    parts.warm.color.setRGB(1, 0.76 - 0.12 * n, 0.54 + 0.25 * n);
  });
  return <primitive object={parts.dome} />;
}

// ------------------------------------------------------------------------------------------------ matte layers
const MATTE: Record<string, { url: string; lights: string; radius: number; height: number; bottom: number; repeat: number; fogMix: number; fogCap: number }> = {
  // the far ranges: one painting stretched twice round the course, its foot behind the forest band
  MP04_NorthPole: { url: mountainsUrl, lights: mountainsLightUrl, radius: 0, height: 420, bottom: -60, repeat: 2, fogMix: 0.2, fogCap: 0.76 },
  // decision 066: the candyland midground just outside the course (village, lake, lollipop forest, city, river, pines)
  MP05_Candyland: { url: forestUrl, lights: forestLightUrl, radius: 0, height: 74, bottom: -4, repeat: 3, fogMix: 0.06, fogCap: 0.78 },
};

/** Inward-facing open cylinder; u runs `repeat` times round. */
function cylinder(radius: number, height: number, bottom: number, repeat: number, segments = 96): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.sin(a) * radius, z = Math.cos(a) * radius;
    pos.push(x, bottom, z, x, bottom + height, z);
    uv.push((i / segments) * repeat, 0, (i / segments) * repeat, 1);
    if (i < segments) { const j = i * 2; idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Decision 066: the midground curtain hugs the course instead of a big circle, so the candyland village, lake,
 * city and river stand about 70 m past the roadside everywhere (on the old circle they were up to 300 m away and
 * looked tiny). For each direction from the centre it takes the farthest bit of road, adds `margin`, smooths the
 * outline, and runs u by arc length so the painting keeps its proportions (`pxPerM` of the painting per metre).
 */
function hullCurtain(cx: number, cz: number, margin: number, height: number, bottom: number, texW: number, pxPerM: number, segments = 144): THREE.BufferGeometry {
  const r = new Float32Array(segments);
  for (const p of track.samples) {
    const d = Math.hypot(p.x - cx, p.z - cz) + p.half + margin;
    const a = Math.atan2(p.x - cx, p.z - cz);
    const i = ((Math.round((a / (Math.PI * 2)) * segments) % segments) + segments) % segments;
    r[i] = Math.max(r[i], d);
  }
  // spread each bin's reach over its neighbours (a road passing at an angle), then smooth twice
  let cur = Array.from(r);
  const spread = 4;
  cur = cur.map((_, i) => { let m = 0; for (let k = -spread; k <= spread; k++) m = Math.max(m, cur[(i + k + segments) % segments]); return m; });
  for (let pass = 0; pass < 2; pass++) cur = cur.map((_, i) => { let m = 0; for (let k = -2; k <= 2; k++) m += cur[(i + k + segments) % segments]; return m / 5; });
  // smoothing can pull a bin inside a nearby road: never closer than the raw reach
  cur = cur.map((v, i) => Math.max(v, r[i], 60));
  const xs: number[] = [], zs: number[] = [];
  for (let i = 0; i <= segments; i++) { const a = (i / segments) * Math.PI * 2, rr = cur[i % segments]; xs.push(cx + Math.sin(a) * rr); zs.push(cz + Math.cos(a) * rr); }
  const len: number[] = [0];
  for (let i = 1; i <= segments; i++) len.push(len[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]));
  const repeat = Math.max(1, Math.round(len[segments] / (texW / pxPerM)));
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    pos.push(xs[i], bottom, zs[i], xs[i], bottom + height, zs[i]);
    const u = (len[i] / len[segments]) * repeat;
    uv.push(u, 0, u, 1);
    if (i < segments) { const j = i * 2; idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  rushArtStatus.curtain = { repeat, length: Math.round(len[segments]), min: Math.round(Math.min(...cur)), max: Math.round(Math.max(...cur)) };
  return g;
}

/**
 * Decision 066: the course is a loop round a wide empty infield. A second, inner curtain of the same painting stands
 * in the infield facing out (u reversed so it reads the right way round from the road), `margin` metres in from the
 * nearest road in every direction, so the view across the loop shows the candyland town, lake and city close up
 * instead of bare snow. Returns null when no infield is wide enough.
 */
function innerCurtain(margin: number, height: number, bottom: number, texW: number, pxPerM: number, segments = 96): THREE.BufferGeometry | null {
  const b = track.bounds;
  const pts = track.samples.filter((_, i) => i % 3 === 0);
  // the infield's centre: the enclosed point farthest from any road
  let best = { x: 0, z: 0, d: 0 };
  for (let x = b.minX + 40; x < b.maxX - 40; x += 10) for (let z = b.minZ + 40; z < b.maxZ - 40; z += 10) {
    let d = Infinity;
    const seen = new Set<number>();
    for (const p of pts) {
      const dd = Math.hypot(p.x - x, p.z - z);
      d = Math.min(d, dd - p.half);
      if (dd < 320) seen.add(Math.floor(((Math.atan2(p.x - x, p.z - z) + Math.PI) / (Math.PI * 2)) * 24) % 24);
    }
    if (seen.size >= 23 && d > best.d) best = { x, z, d };
  }
  if (best.d < margin + 30) return null;
  const r = new Float32Array(segments).fill(Infinity);
  for (const p of track.samples) {
    const d = Math.hypot(p.x - best.x, p.z - best.z) - p.half - margin;
    const a = Math.atan2(p.x - best.x, p.z - best.z);
    const i = ((Math.round((a / (Math.PI * 2)) * segments) % segments) + segments) % segments;
    r[i] = Math.min(r[i], d);
  }
  let cur = Array.from(r);
  const spread = 5;
  cur = cur.map((_, i) => { let m = Infinity; for (let k = -spread; k <= spread; k++) m = Math.min(m, cur[(i + k + segments) % segments]); return m; });
  cur = cur.map((v) => Math.max(20, Math.min(v, 170)));
  for (let pass = 0; pass < 2; pass++) cur = cur.map((_, i) => { let m = 0; for (let k = -2; k <= 2; k++) m += cur[(i + k + segments) % segments]; return m / 5; });
  const raw = cur.slice();
  cur = cur.map((v, i) => Math.min(v, raw[i], Number.isFinite(r[i]) ? r[i] : Infinity));
  const xs: number[] = [], zs: number[] = [];
  for (let i = 0; i <= segments; i++) { const a = (i / segments) * Math.PI * 2, rr = cur[i % segments]; xs.push(best.x + Math.sin(a) * rr); zs.push(best.z + Math.cos(a) * rr); }
  const len: number[] = [0];
  for (let i = 1; i <= segments; i++) len.push(len[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]));
  const repeat = Math.max(1, Math.round(len[segments] / (texW / pxPerM)));
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    pos.push(xs[i], bottom, zs[i], xs[i], bottom + height, zs[i]);
    const u = 0.37 - (len[i] / len[segments]) * repeat; // reversed: read from outside; starts in a different area
    uv.push(u, 0, u, 1);
    if (i < segments) { const j = i * 2; idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  rushArtStatus.infield = { x: best.x, z: best.z, clear: Math.round(best.d), repeat, min: Math.round(Math.min(...cur)), max: Math.round(Math.max(...cur)) };
  return g;
}

/**
 * The painted backgrounds round the whole course: two textured cylinders (no fog of their own: they are tinted toward
 * the fog colour instead, like Stage 02), darkened at night with the painting's own window and string lights added.
 */
export function RushMatte() {
  const group = useMemo(() => {
    const g = new THREE.Group();
    g.name = 'RUSH_MATTE_LAYERS';
    const b = track.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const half = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
    const radii: Record<string, number> = { MP04_NorthPole: half + 420, MP05_Candyland: half + 25 };
    let order = 0;
    for (const id of ['MP04_NorthPole', 'MP05_Candyland']) {
      const L = MATTE[id];
      const tex = rushTexture(L.url, `matte layer ${id}`);
      tex.wrapT = THREE.ClampToEdgeWrapping;
      const lights = rushTexture(L.lights, `matte lights ${id}`);
      lights.wrapT = THREE.ClampToEdgeWrapping;
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
        uniforms: { map: { value: tex }, lights: { value: lights }, uTint: { value: new THREE.Color(DAY.fog) }, uMix: { value: L.fogMix }, uNight: { value: 0 }, uDensity: { value: RUSH_FOG.density }, uCap: { value: L.fogCap } },
        vertexShader: 'varying vec2 vUv; varying float vDist; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDist = length(mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: /* glsl */ `
          uniform sampler2D map, lights; uniform vec3 uTint; uniform float uMix, uNight, uDensity, uCap; varying vec2 vUv; varying float vDist;
          void main(){
            vec4 c = texture2D(map, vUv);
            if (c.a < 0.02) discard;
            vec3 col = c.rgb * mix(vec3(0.95, 0.95, 1.0), vec3(0.3, 0.32, 0.55), uNight); // afternoon light, then a bright moonlit night
            col = mix(col, uTint, uMix * (1.0 - 0.4 * uNight));
            // owner 15 Dec 2026 ("looks too much of a cutout"): the upper part of the painting is farther and higher,
            // so it takes a little more of the air colour (aerial perspective), and the night lights are crisper and
            // less blown out than before (they glowed into big blobs under the bloom)
            col = mix(col, uTint, smoothstep(0.25, 0.85, vUv.y) * 0.18 * (1.0 - 0.5 * uNight));
            // decision 074: the same exp2 fog as the 3D course by distance, capped so a faint silhouette stays (depth
            // layers like Stage 01: the midground half lost in the mist, the mountains a pale shape behind it)
            float fd = uDensity * vDist;
            float fogF = min(uCap, 1.0 - exp(-fd * fd));
            col += texture2D(lights, vUv).rgb * (0.18 + 0.95 * uNight) * (1.0 - fogF * 0.6);
            col = mix(col, uTint, fogF);
            gl_FragColor = vec4(col, c.a);
            #include <colorspace_fragment>
          }`,
      });
      const radius = radii[id];
      const curtain = id === 'MP05_Candyland';
      const mesh = new THREE.Mesh(curtain ? hullCurtain(cx, cz, 95, L.height, L.bottom, 8192, 9.5) : cylinder(radius, L.height, L.bottom, L.repeat), mat);
      if (!curtain) mesh.position.set(cx, 0, cz);
      mesh.name = id;
      mesh.renderOrder = -9 + order++;
      mesh.frustumCulled = false;
      g.add(mesh);
    }
    rushArtStatus.matte = 2;
    // decision 066: the same painting in the infield, facing out; it writes depth so roadside props across the loop
    // are hidden behind it like real buildings
    const inner = innerCurtain(72, 64, -4, 8192, 9.5);
    const outer = g.getObjectByName('MP05_Candyland') as THREE.Mesh | undefined;
    if (inner && outer) {
      const m = (outer.material as THREE.ShaderMaterial).clone();
      // blended like the outer one (its soft misty top edge needs alpha) but still writing depth, drawn after it
      m.transparent = true; m.depthWrite = true; m.side = THREE.DoubleSide;
      m.uniforms.map.value = (outer.material as THREE.ShaderMaterial).uniforms.map.value;
      m.uniforms.lights.value = (outer.material as THREE.ShaderMaterial).uniforms.lights.value;
      const mesh = new THREE.Mesh(inner, m);
      mesh.name = 'MP05_Candyland_Infield';
      mesh.renderOrder = -6;
      g.add(mesh);
    }
    return g;
  }, []);
  useEffect(() => () => {
    group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); const mt = m.material as THREE.ShaderMaterial; mt.uniforms.map.value.dispose(); mt.uniforms.lights.value.dispose(); mt.dispose(); } });
  }, [group]);
  const { scene } = useThree();
  useFrame(() => {
    const fog = scene.fog as THREE.FogExp2 | null;
    for (const o of group.children) {
      const u = ((o as THREE.Mesh).material as THREE.ShaderMaterial).uniforms;
      u.uNight.value = rushNight.n;
      if (fog) u.uTint.value.copy(fog.color);
    }
  });
  return <primitive object={group} />;
}

// ------------------------------------------------------------------------------------------------ helpers
/** Is a point clear of every part of the road (by `margin` m past its edge)? */
function clearOfRoad(x: number, z: number, margin: number): boolean {
  const p = projectOnTrack(track, x, z);
  if (Math.abs(p.lat) < p.half + margin) return false;
  // a second check far from the hint catches a neighbouring part of the course across the scenery
  for (let i = 0; i < track.samples.length; i += 6) {
    const q = track.samples[i];
    if (Math.hypot(q.x - x, q.z - z) < q.half + margin) return false;
  }
  return true;
}

/** Soft round sprites with per-point size (bulbs, glows), faded by the linear fog, brighter at night. */
function pointsMaterial(halo: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 400 }, uMax: { value: 140 }, uNear: { value: 110 }, uFar: { value: 650 }, uAlpha: { value: halo ? 0.3 : 1 } },
    vertexShader: /* glsl */ `
      attribute float size; varying vec3 vColor; varying float vFog; uniform float uScale, uMax, uNear, uFar;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * uScale / -mv.z, 1.5, uMax);
        vFog = smoothstep(uNear, uFar, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor; varying float vFog; uniform float uAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        ${halo ? 'float a = pow(1.0 - d, 2.2) * uAlpha;' : 'float a = smoothstep(1.0, 0.35, d); vec3 core = mix(vColor, vec3(1.0), smoothstep(0.5, 0.0, d) * 0.6);'}
        a *= 1.0 - vFog * ${halo ? '0.5' : '0.6'};
        gl_FragColor = vec4(${halo ? 'vColor' : 'core'} * a, a);
      }`,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: halo ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

function radialTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const BULB = ['#ffd27a', '#ff6b6b', '#6be2ff', '#9dff7a', '#ff9ef0', '#fff4d6'];
const WRAPS: AtlasCell[] = ['wrapA', 'wrapB', 'wrapC', 'wrapD'];
/** Largest bulb and glow sprite in CSS pixels, per tier (as Stage 02). */
const POINT_MAX = { high: { bulb: 44, halo: 100 }, medium: { bulb: 36, halo: 76 }, low: { bulb: 28, halo: 54 } } as const;

// ------------------------------------------------------------------------------------------------ the build
interface ArtBuild {
  trees: THREE.BufferGeometry;
  bulbs: Dots; halos: Dots;
  wires: number[];
  pools: { x: number; y: number; z: number; r: number; color: string }[];
  /** decision 074: soft beams of lamp light through the mist (apex at the lamp, foot on the road). */
  beams: { x: number; y: number; z: number; h: number; r: number }[];
  gifts: Decals; bows: Kit; poles: Kit;
  rock: THREE.BufferGeometry;
  kicker: Kit;
  candy: Kit;
  mtnTrees: THREE.BufferGeometry[];
}

const CELLS = art.sprites.T03_Trees.cells as Record<string, number[]>;
/** Three crossed planes for one tree (Stage 01's impostors): feet at y 0, h tall, atlas cell, turned by `rot`. */
function treeGeo(cell: number[], x: number, y: number, z: number, h: number, rot: number, tint: number): THREE.BufferGeometry {
  const [u0, v0, u1, v1] = cell;
  const w = h * 0.5;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [];
  for (let p = 0; p < 3; p++) {
    const a = rot + (p * Math.PI) / 3;
    const cx = Math.cos(a), cz = Math.sin(a);
    // cells are in image rows (v0 = top of the picture): the trunk (v1) at the feet, the tip (v0) on top
    const pts = [[-w / 2, 0, u0, v1], [w / 2, 0, u1, v1], [w / 2, h, u1, v0], [-w / 2, 0, u0, v1], [w / 2, h, u1, v0], [-w / 2, h, u0, v0]];
    for (const [o, yy, u, v] of pts) {
      pos.push(x + cx * o, y + yy, z + cz * o);
      // normals bent up and out, so the tree is lit softly from every side
      nor.push(cx * Math.sign(o) * 0.4, 0.8, cz * Math.sign(o) * 0.4);
      uv.push(u, 1 - v);
      col.push(tint, tint, tint);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** Sagging string of bulbs between two points (Stage 02's strands): the wire in the line set, bulbs along it. */
function strand(k: ArtBuild, a: THREE.Vector3, b: THREE.Vector3, sag: number, step: number, phase: number): void {
  const n = Math.max(4, Math.round(a.distanceTo(b) / step));
  let prev = a.clone();
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const p = a.clone().lerp(b, t);
    p.y -= Math.sin(t * Math.PI) * sag;
    k.wires.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
    if (i < n) {
      k.bulbs.add(p.x, p.y - 0.06, p.z, BULB[(i + phase) % BULB.length], 0.2);
      if (i % 3 === 0) k.halos.add(p.x, p.y - 0.06, p.z, BULB[(i + phase) % BULB.length], 0.9);
    }
    prev = p;
  }
}

/** A Stage 02 gift: wrapping-paper box (atlas decals on its sides and top) with a bow. */
function present(k: ArtBuild, x: number, y: number, z: number, s: number, h: number, ry: number, r: () => number): void {
  const cell = WRAPS[Math.floor(r() * WRAPS.length)];
  k.gifts.skin(x, y, z, s, h, s, ry, cell, cell === 'wrapA' ? 'giftTop' : cell);
  for (const o of [-1, 1]) k.bows.add('ball', '#f2c24e', x + Math.cos(ry) * o * s * 0.12, y + h / 2 + 0.06, z - Math.sin(ry) * o * s * 0.12, s * 0.13, 0.07, s * 0.08, ry);
  rushArtStatus.gifts++;
}

/** A pile of Stage 02 presents with a little string of lights round its foot. */
function giftPile(k: ArtBuild, cx: number, cy: number, cz: number, size: number, r: () => number): void {
  const n = 3 + Math.floor(r() * 3);
  const tops: [number, number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r(), d = size * (0.2 + r() * 0.35);
    const s = size * (0.32 + r() * 0.2), h = s * (0.7 + r() * 0.6);
    const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
    present(k, x, cy + h / 2, z, s, h, r() * 1.5, r);
    tops.push([x, z, h, s]);
  }
  const [x, z, h, s] = tops[Math.floor(r() * tops.length)];
  const s2 = s * 0.6, h2 = s2 * (0.8 + r() * 0.4);
  present(k, x, cy + h + h2 / 2 + 0.01, z, s2, h2, r() * 1.5, r);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    k.bulbs.add(cx + Math.cos(a) * size * 0.75, cy + 0.12, cz + Math.sin(a) * size * 0.75, BULB[i % BULB.length], 0.13);
  }
  k.pools.push({ x: cx, y: cy, z: cz, r: size * 1.1, color: '#ffcf8a' });
}

/**
 * The Canyon Cliff Jump's snowy mountain (owner, 15 Dec 2026: "an actual cliff of snow and a textured mountain ...
 * It should have an elevation and a ramp"): one smooth snow terrain round the cliff road. The road runs along a
 * ridge cut through two snowy peaks; beside it the snow dips into a shoulder (the edges are open: leave the road and
 * you fall), then rises into rounded peaks higher than the road and rolls down to the plain. The chasm cuts straight
 * across the whole mountain with sheer icy-blue cliff faces down to the canyon floor. Vertex-coloured snow (white on
 * top, icy blue on steep faces), glossy, painted-snow texture in world metres.
 */
function snowMountain(k: ArtBuild): void {
  const cliff = track.gaps.find((g) => g.cliff);
  if (!cliff) return;
  // from just after the bridge's last deck hole (the bridge lands on the mountain) to the far side's descent
  const S0 = Math.max(cliff.s0 - 70, ...track.gaps.filter((g) => !g.cliff && g.s1 < cliff.s0).map((g) => g.s1 + 1.5)), S1 = cliff.s1 + 22;
  const rows: number[] = [];
  for (let s = S0; s < cliff.s0 - 0.5; s += 2.5) rows.push(s);
  rows.push(cliff.s0, cliff.s0 + 0.35);
  for (let s = cliff.s0 + 3; s < cliff.s1 - 2; s += 3) rows.push(s);
  rows.push(cliff.s1 - 0.35, cliff.s1);
  for (let s = cliff.s1 + 2.5; s <= S1; s += 2.5) rows.push(s);
  const T = [46, 40, 34, 29, 24, 20, 16.5, 13.5, 11, 8.5, 6, 4, 2.5, 1.2, 0];
  const cols: { side: number; t: number }[] = [...T.map((t) => ({ side: -1, t })), { side: 0, t: -1 }, ...[...T].reverse().map((t) => ({ side: 1, t }))];
  const ss = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
  const floorY = -0.6;
  const pos: number[] = [], uv: number[] = [];
  for (const s of rows) {
    const p = sampleAt(track, s);
    const inChasm = s > cliff.s0 + 0.1 && s < cliff.s1 - 0.1;
    const f = ss(Math.min((s - S0) / 8 + 0.15, (S1 - s) / 12, 1));
    const w = p.half + 0.4;
    for (const { side, t } of cols) {
      const lat = side === 0 ? 0 : side * (w + t);
      let y: number;
      if (t < 0 || (side !== 0 && t === 0)) y = p.y - 0.3;
      else if (t < 2.5) y = p.y - 0.3 - t * 0.9;
      else {
        const peak = p.y + 3 + 4 * (0.5 + 0.5 * Math.sin(s * 0.08 + side * 1.9) * Math.cos(s * 0.035 + side));
        y = t < 14 ? p.y - 2.55 + (peak - p.y + 2.55) * ss((t - 2.5) / 11.5) : peak * (1 - ss((t - 14) / 32));
      }
      y = y * f; // the mountain rises out of the plain at both ends
      if (inChasm) y = floorY + (side === 0 ? 0 : Math.max(0, t - 20) * 0.08); // the canyon floor, rising gently at the sides
      y = Math.max(floorY, y);
      pos.push(p.x + p.lx * lat, y, p.z + p.lz * lat);
      uv.push(lat / 7, s / 7);
    }
  }
  const nc = cols.length, idx: number[] = [];
  for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < nc - 1; c++) {
    const a = r * nc + c, b2 = a + 1, d = a + nc, e = d + 1;
    idx.push(a, d, b2, b2, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // snow on gentle slopes, icy blue on the cliff faces, a soft blue in the shoulders
  const nor = g.attributes.normal, col: number[] = [];
  const snow = new THREE.Color('#f7fbff'), drift = new THREE.Color('#dce9fb'), ice = new THREE.Color('#8fc4ee'), c = new THREE.Color();
  for (let i = 0; i < nor.count; i++) {
    const steep = 1 - Math.abs(nor.getY(i));
    const px = pos[i * 3], pz = pos[i * 3 + 2];
    c.copy(snow).lerp(drift, 0.5 + 0.5 * Math.sin(px * 0.21 + Math.cos(pz * 0.17) * 2)); // soft drifts
    c.lerp(ice, Math.min(1, Math.max(0, (steep - 0.25) * 1.6)));
    col.push(c.r, c.g, c.b);
  }
  // snowy pines on the mountain slopes (sprite trees standing on the terrain)
  const rt = rng(0x5ea1);
  for (let ri = 2; ri < rows.length - 2; ri++) {
    const s = rows[ri];
    if (s > cliff.s0 - 2 && s < cliff.s1 + 2) continue;
    for (const side of [1, -1]) {
      if (rt() < 0.55) continue;
      const ci = side < 0 ? Math.floor(rt() * 7) + 1 : nc - 2 - Math.floor(rt() * 7); // t between about 13 and 40
      const vi = (ri * nc + ci) * 3;
      const h = 4 + rt() * 4;
      k.mtnTrees.push(treeGeo(CELLS[rt() < 0.12 ? 'decorated' : ['pine', 'spruce', 'fir'][Math.floor(rt() * 3)]], pos[vi] + (rt() - 0.5) * 2, pos[vi + 1] - 0.3, pos[vi + 2] + (rt() - 0.5) * 2, h, rt() * 3, 0.9 + rt() * 0.1));
    }
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  k.rock = g;
  // icicles hanging under both cliff lips, and a candy-striped warning post at each corner of the chasm
  for (const [s0, dir] of [[cliff.s0, 1], [cliff.s1, -1]] as const) {
    const p = sampleAt(track, s0);
    const r = rng(Math.floor(s0 * 7));
    for (let o = -p.half - 6; o <= p.half + 6; o += 0.8) {
      const len = 0.6 + r() * 1.4;
      k.kicker.add('cone', '#d9f1ff', p.x + p.lx * o + p.tx * dir * 0.15, p.y - 0.4 - len / 2, p.z + p.lz * o + p.tz * dir * 0.15, 0.16, len, 0.16, 0, Math.PI);
    }
    for (const side of [1, -1]) candyPost(k.kicker, p.x + p.lx * side * (p.half + 0.6), p.y - 0.3, p.z + p.lz * side * (p.half + 0.6), 2.2, 0.14, '#e8364a', '#fff8f0', 8);
  }
}

/** The Canyon Cliff Jump's kicker: a candy-striped ramp that follows the jump arc up to the lip, with side walls. */
function kickerRamp(k: ArtBuild): void {
  const cliff = track.gaps.find((g) => g.cliff);
  if (!cliff) return;
  const j = track.jumps.find((x) => x.s < cliff.s0 && x.s + x.len > cliff.s0);
  if (!j) return;
  for (let s = j.s; s < cliff.s0 - 0.01; s += 1) {
    const p = sampleAt(track, s + 0.5);
    const lift = jumpLift(track, s + 0.5);
    const w = p.half * 2 - 0.4;
    k.kicker.add('box', Math.floor(s / 2) % 2 ? '#ffb020' : '#ffd84d', p.x, p.y + lift / 2, p.z, w, Math.max(0.1, lift), 1.02, p.yaw); // a golden ramp: it must read apart from the peppermint road
    if (Math.floor(s) % 3 === 0) for (const o of [-w / 4, w / 4]) { const a = sampleAt(track, s + 0.5); k.kicker.add('cone4', '#ffffff', a.x + a.lx * o, a.y + lift + 0.06, a.z + a.lz * o, 0.7, 0.08, 0.9, a.yaw + Math.PI / 4); }
    for (const side of [1, -1]) k.kicker.add('box', '#2fb344', p.x + p.lx * side * (p.half - 0.1), p.y + lift + 0.25, p.z + p.lz * side * (p.half - 0.1), 0.2, 0.5, 1.02, p.yaw);
  }
  // the lip: a gold edge and a row of lights
  const p = sampleAt(track, cliff.s0 - 0.2);
  const lift = jumpLift(track, cliff.s0 - 0.2);
  k.kicker.add('box', '#ffd43b', p.x, p.y + lift + 0.04, p.z, p.half * 2, 0.12, 0.3, p.yaw);
  for (let o = -p.half + 0.4; o <= p.half - 0.4; o += 0.7) { k.bulbs.add(p.x + p.lx * o, p.y + lift + 0.2, p.z + p.lz * o, '#ffd27a', 0.22); k.halos.add(p.x + p.lx * o, p.y + lift + 0.2, p.z + p.lz * o, '#ffb347', 1.1); }
  // the far lip: green "landing" lights
  const q = sampleAt(track, cliff.s1 + 0.3);
  for (let o = -q.half + 0.4; o <= q.half - 0.4; o += 0.7) { k.bulbs.add(q.x + q.lx * o, q.y + 0.15, q.z + q.lz * o, '#9dff7a', 0.2); k.halos.add(q.x + q.lx * o, q.y + 0.15, q.z + q.lz * o, '#69db7c', 1.0); }
}


// ------------------------------------------------------------------------------------------------ candyland props
// (owner, 15 Dec 2026: "maybe also add some candy canes, any candies, chocolates, etc"): giant glossy sweets beside
// the road, all merged into one mesh. Bright, clean colours; no collisions (scenery only, off the road).
export const CANDY = ['#ff5c8a', '#ffd43b', '#51cf66', '#4dabf7', '#b197fc', '#ff922b'];

function giantCane(k: Kit, x: number, z: number, h: number, yaw: number, rad: number): void {
  candyPost(k, x, 0, z, h, rad, '#e8364a', '#fff8f0', Math.round(h * 1.6));
  // the hook: beads round a half circle over the top
  const R = rad * 3.2, n = 9, dx = Math.cos(yaw), dz = -Math.sin(yaw);
  for (let i = 1; i <= n; i++) {
    const a = (i / n) * Math.PI;
    k.add('ball', i % 2 ? '#e8364a' : '#fff8f0', x + dx * R * (1 - Math.cos(a)), h + R * Math.sin(a), z + dz * R * (1 - Math.cos(a)), rad * 1.05, rad * 1.05, rad * 1.05);
  }
}
function lollipop(k: Kit, x: number, z: number, h: number, yaw: number, r: () => number): void {
  k.add('cyl', '#fffdf8', x, h / 2, z, 0.09 * h / 3, h, 0.09 * h / 3);
  const d = h * 0.32;
  if (r() < 0.5) k.add(peppermint(), '', x, h + d * 0.8, z, d, d * 0.28, d, yaw, Math.PI / 2);
  else for (let i = 0; i < 4; i++) k.add('cyl', CANDY[(i + Math.floor(r() * 6)) % 6], x, h + d * 0.8, z, d * (1 - i * 0.22), d * 0.26 + i * 0.02, d * (1 - i * 0.22), yaw, Math.PI / 2);
}
function gumdrop(k: Kit, x: number, z: number, s: number, c: string): void {
  k.add('dome', c, x, 0, z, s, s * 1.25, s);
  k.add('ball', '#ffffff', x, s * 1.15, z, s * 0.18, s * 0.1, s * 0.18); // a sugary highlight
}
/** decision 074: a giant glossy Christmas bauble resting in the snow (gold cap and loop, a white sheen). */
function bauble(k: Kit, x: number, z: number, s: number, c: string): void {
  k.add('ball', c, x, s * 0.92, z, s, s * 0.96, s);
  k.add('ball', '#ffffff', x - s * 0.35, s * 1.35, z - s * 0.35, s * 0.16, s * 0.1, s * 0.16); // window glint
  k.add('cyl', '#f2c94c', x, s * 1.92, z, s * 0.26, s * 0.22, s * 0.26);
  k.add('ring', '#f2c94c', x, s * 2.1, z, s * 0.16, s * 0.16, s * 0.16, 0, Math.PI / 2);
}
/** decision 074: a stack of three pastel macarons with cream between. */
function macarons(k: Kit, x: number, z: number, s: number, r: () => number): void {
  let y = 0;
  for (let i = 0; i < 3; i++) {
    const c = CANDY[Math.floor(r() * 6)];
    k.add('dome', c, x, y, z, s, s * 0.38, s);
    k.add('cyl', '#fff6ea', x, y + s * 0.44, z, s * 0.9, s * 0.14, s * 0.9);
    k.add('dome', c, x, y + s * 0.9, z, s, -s * 0.38, s);
    y += s * 0.98;
  }
}
/** decision 074: soft marshmallows (rounded pastel cylinders), one leaning on the other. */
function marshmallows(k: Kit, x: number, z: number, s: number, yaw: number): void {
  k.add('cyl', '#fff3f8', x, s * 0.55, z, s * 0.6, s * 1.1, s * 0.6);
  k.add('ball', '#fff3f8', x, s * 1.1, z, s * 0.6, s * 0.12, s * 0.6);
  k.add('cyl', '#ffd6e8', x + Math.cos(yaw) * s * 0.95, s * 0.42, z - Math.sin(yaw) * s * 0.95, s * 0.5, s * 0.9, s * 0.5, yaw, 0, 0.5);
}
function chocolate(k: Kit, x: number, z: number, s: number, yaw: number, tilt: number): void {
  const L = 3 * s, W = 1.6 * s, T = 0.45 * s;
  const y = T / 2 + Math.abs(Math.sin(tilt)) * L * 0.45;
  k.add('box', '#5b3420', x, y, z, W, T, L, yaw, tilt);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) k.local('box', '#6e4128', x, y + T * 0.55, z, yaw, (i - 0.5) * W * 0.5, Math.sin(tilt) * ((j - 1) * L * 0.25), (j - 1) * L * 0.25 * Math.cos(tilt) - L * 0.12, W * 0.42, T * 0.25, L * 0.2, 0, tilt);
  // the wrapper over the back half: red with a gold band
  k.local('box', '#d6283d', x, y - Math.sin(tilt) * L * 0.25, z, yaw, 0, 0, L * 0.25 * Math.cos(tilt) + L * 0.02, W * 1.06, T * 1.15, L * 0.48, 0, tilt);
  k.local('box', '#ffd43b', x, y - Math.sin(tilt) * L * 0.06, z, yaw, 0, 0, L * 0.06 * Math.cos(tilt), W * 1.08, T * 1.2, L * 0.06, 0, tilt);
}
function wrapped(k: Kit, x: number, z: number, s: number, yaw: number, c: string): void {
  k.add('ball', c, x, s * 0.6, z, s * 1.1, s * 0.7, s * 0.7, yaw);
  for (const side of [1, -1]) k.add('cone', c, x + Math.cos(yaw) * side * s * 1.45, s * 0.6, z - Math.sin(yaw) * side * s * 1.45, s * 0.5, s * 0.6, s * 0.5, yaw, 0, side * Math.PI / 2);
}

export function cupcake(k: Kit, x: number, z: number, s: number, c: string, r: () => number): void {
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; k.add('box', i % 2 ? '#fff0f6' : '#ffd6e7', x + Math.cos(a) * s * 0.62, s * 0.45, z + Math.sin(a) * s * 0.62, s * 0.4, s * 0.9, s * 0.12, -a + Math.PI / 2); }
  k.add('cyl', '#ffe3ec', x, s * 0.45, z, s * 0.62, s * 0.9, s * 0.62);
  k.add('dome', c, x, s * 0.9, z, s * 0.78, s * 0.55, s * 0.78);
  k.add('dome', c, x, s * 1.3, z, s * 0.5, s * 0.45, s * 0.5);
  k.add('ball', '#e03131', x, s * 1.78, z, s * 0.16, s * 0.16, s * 0.16);
  for (let i = 0; i < 10; i++) { const a = r() * 6.28, d = r() * s * 0.6; k.add('box', CANDY[i % 6], x + Math.cos(a) * d, s * 1.05 + (s * 0.6 - d) * 0.5, z + Math.sin(a) * d, s * 0.06, s * 0.06, s * 0.18, r() * 3); }
}
export function donut(k: Kit, x: number, z: number, s: number, yaw: number, icing: string): void {
  // standing on its edge: a ring of dough beads, an icing ring on the front with sprinkles
  const R = s, n = 16, cx = Math.cos(yaw), cz = -Math.sin(yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, px = Math.cos(a) * R, py = Math.sin(a) * R + R * 1.45;
    k.add('ball', '#d9a066', x + cx * px, py, z + cz * px, s * 0.48, s * 0.48, s * 0.48);
    k.add('ball', icing, x + cx * px * 0.98 + fx * s * 0.16, py, z + cz * px * 0.98 + fz * s * 0.16, s * 0.4, s * 0.42, s * 0.36);
    k.add('box', CANDY[i % 6], x + cx * px + fx * s * 0.52, py + s * 0.12, z + cz * px + fz * s * 0.52, s * 0.06, s * 0.18, s * 0.06, yaw, 0, i);
  }
}
export function gingerbread(k: Kit, x: number, z: number, s: number, yaw: number): void {
  const B = '#b8682e';
  k.local('box', B, x, 0, z, yaw, 0, s * 1.05, 0, s * 0.95, s * 1.1, s * 0.3);
  k.local('ball', B, x, 0, z, yaw, 0, s * 1.95, 0, s * 0.5, s * 0.5, s * 0.22);
  for (const sd of [-1, 1]) {
    k.local('box', B, x, 0, z, yaw, sd * s * 0.72, s * 1.3, 0, s * 0.75, s * 0.3, s * 0.28, 0, 0, sd * 0.35);
    k.local('box', B, x, 0, z, yaw, sd * s * 0.3, s * 0.3, 0, s * 0.32, s * 0.75, s * 0.28, 0, 0, sd * 0.15);
    k.local('ball', '#ffffff', x, 0, z, yaw, sd * s * 0.17, s * 2.02, -s * 0.2, s * 0.06, s * 0.06, s * 0.04);
  }
  for (let i = 0; i < 3; i++) k.local('ball', CANDY[i * 2], x, 0, z, yaw, 0, s * (0.75 + i * 0.25), -s * 0.17, s * 0.08, s * 0.08, s * 0.05);
  k.local('box', '#ffffff', x, 0, z, yaw, 0, s * 1.82, -s * 0.21, s * 0.22, s * 0.04, s * 0.02);
}
function iceCream(k: Kit, x: number, z: number, s: number, r: () => number): void {
  k.add('cone', '#e0a458', x, s * 0.75, z, s * 0.45, s * 1.5, s * 0.45, 0, Math.PI);
  k.add('ball', CANDY[Math.floor(r() * 6)], x, s * 1.65, z, s * 0.5, s * 0.45, s * 0.5);
  k.add('ball', ['#fff5e6', '#ffc9de', '#6b3d25'][Math.floor(r() * 3)], x, s * 2.15, z, s * 0.42, s * 0.4, s * 0.42);
  k.add('ball', '#e03131', x, s * 2.6, z, s * 0.13, s * 0.13, s * 0.13);
}
export function stocking(k: Kit, x: number, z: number, s: number, yaw: number, c: string): void {
  // a giant Christmas stocking hung on a candy post
  candyPost(k, x, 0, z, s * 3.2, s * 0.09);
  k.local('box', c, x, 0, z, yaw, 0, s * 2.05, s * 0.05, s * 0.62, s * 1.3, s * 0.4);
  k.local('box', c, x, 0, z, yaw, s * 0.28, s * 1.25, s * 0.05, s * 1.1, s * 0.5, s * 0.42);
  k.local('box', '#2f9e44', x, 0, z, yaw, s * 0.72, s * 1.25, s * 0.05, s * 0.26, s * 0.52, s * 0.44);
  k.local('box', '#fffdf8', x, 0, z, yaw, 0, s * 2.78, s * 0.05, s * 0.74, s * 0.32, s * 0.5);
  for (let i = 0; i < 3; i++) k.local('box', '#ffffff', x, 0, z, yaw, 0, s * (1.55 + i * 0.3), s * 0.05, s * 0.64, s * 0.06, s * 0.42);
}
function snowman(k: Kit, x: number, z: number, s: number, yaw: number): void {
  k.add('ball', '#fbfdff', x, s * 0.75, z, s * 0.85, s * 0.8, s * 0.85);
  k.add('ball', '#fbfdff', x, s * 1.75, z, s * 0.6, s * 0.58, s * 0.6);
  k.add('ball', '#fbfdff', x, s * 2.5, z, s * 0.42, s * 0.42, s * 0.42);
  k.local('cone', '#f08c00', x, 0, z, yaw, 0, s * 2.5, s * 0.5, s * 0.07, s * 0.35, s * 0.07, 0, Math.PI / 2);
  k.add('box', '#e8364a', x, s * 2.08, z, s * 0.78, s * 0.16, s * 0.78, yaw);
  k.add('cyl', '#1b1b1f', x, s * 3.0, z, s * 0.3, s * 0.45, s * 0.3); k.add('cyl', '#1b1b1f', x, s * 2.8, z, s * 0.45, s * 0.06, s * 0.45);
  k.add('box', '#e8364a', x, s * 2.86, z, s * 0.62, s * 0.08, s * 0.62);
}
export function reindeer(k: Kit, x: number, z: number, s: number, yaw: number): void {
  // a friendly brown reindeer (brown nose: the original Christmas Rush reindeer, decision 061)
  const B = '#9a6a43', D = '#6e4a2c';
  k.local('ball', B, x, 0, z, yaw, 0, s * 1.35, 0, s * 0.5, s * 0.45, s * 0.85);
  for (const [sx, sz] of [[-0.25, -0.5], [0.25, -0.5], [-0.25, 0.5], [0.25, 0.5]]) k.local('cyl', D, x, 0, z, yaw, sx * s, s * 0.5, sz * s, s * 0.08, s * 1.0, s * 0.08);
  k.local('cyl', B, x, 0, z, yaw, 0, s * 1.85, s * 0.62, s * 0.16, s * 0.7, s * 0.16, 0, -0.5);
  k.local('ball', B, x, 0, z, yaw, 0, s * 2.25, s * 0.9, s * 0.26, s * 0.26, s * 0.36);
  k.local('ball', '#5b3420', x, 0, z, yaw, 0, s * 2.2, s * 1.22, s * 0.09, s * 0.09, s * 0.09);
  k.local('ball', '#fff8f0', x, 0, z, yaw, 0, s * 1.65, -s * 0.85, s * 0.14, s * 0.14, s * 0.14);
  for (const sd of [-1, 1]) {
    k.local('cyl', '#d9b98c', x, 0, z, yaw, sd * s * 0.16, s * 2.62, s * 0.82, s * 0.04, s * 0.5, s * 0.04, 0, 0, sd * -0.5);
    k.local('cyl', '#d9b98c', x, 0, z, yaw, sd * s * 0.3, s * 2.8, s * 0.86, s * 0.035, s * 0.25, s * 0.035, 0, 0.6, sd * -1.1);
    k.local('ball', '#1b1b1f', x, 0, z, yaw, sd * s * 0.12, s * 2.32, s * 1.08, s * 0.04, s * 0.04, s * 0.04);
  }
  k.local('box', '#e8364a', x, 0, z, yaw, 0, s * 1.88, s * 0.62, s * 0.4, s * 0.1, s * 0.4); // a red collar with a bell
  k.local('ball', '#ffd43b', x, 0, z, yaw, 0, s * 1.75, s * 0.82, s * 0.08, s * 0.08, s * 0.08);
}

/** One roadside piece, mixed (owner, 15 Dec 2026: "Do not just use trees on the sides mix it in with different
 *  assets"): sweets, desserts and Christmas things; `big` for the far band (things that read from a distance). */
const BAUBLE = ['#e8364a', '#2f9e44', '#f2c94c', '#4dabf7', '#cc5de8', '#ff8fbf'];
function mixedProp(k: ArtBuild, x: number, z: number, yaw: number, r: () => number, big: boolean): void {
  // decision 069 (owner 7:03 PM: "make it slanted so its playful"): every piece leans a little, its own way
  const ax = (r() - 0.5) * 0.42, az = (r() - 0.5) * 0.42;
  k.candy.leaning(x, 0, z, ax, az, () => mixedPiece(k, x, z, yaw, r, big));
}
function mixedPiece(k: ArtBuild, x: number, z: number, yaw: number, r: () => number, big: boolean): void {
  const c = CANDY[Math.floor(r() * 6)];
  const pick = Math.floor(r() * (big ? 7 : 15));
  const kit = k.candy;
  if (big) {
    if (pick === 0) giantCane(kit, x, z, 6 + r() * 4, yaw, 0.45);
    else if (pick === 1) lollipop(kit, x, z, 5 + r() * 3, yaw, r);
    else if (pick === 2) giftPile(k, x, 0, z, 2.6 + r() * 1.2, r);
    else if (pick === 3) reindeer(kit, x, z, 1.8 + r() * 0.6, yaw);
    else if (pick === 4) donut(kit, x, z, 1.6 + r() * 0.6, yaw, c);
    else if (pick === 5) cupcake(kit, x, z, 2 + r() * 0.8, c, r);
    else bauble(kit, x, z, 1.6 + r() * 0.6, BAUBLE[Math.floor(r() * BAUBLE.length)]);
    return;
  }
  switch (pick) {
    case 0: giantCane(kit, x, z, 3.5 + r() * 2.5, yaw, 0.28); break;
    case 1: lollipop(kit, x, z, 3 + r() * 1.8, yaw, r); break;
    case 2: for (let j = 0; j < 3; j++) gumdrop(kit, x + (r() - 0.5) * 4, z + (r() - 0.5) * 4, 0.9 + r() * 0.8, CANDY[Math.floor(r() * 6)]); break;
    case 3: chocolate(kit, x, z, 1.3 + r() * 0.6, yaw, r() < 0.5 ? 0 : 0.35); break;
    case 4: for (let j = 0; j < 3; j++) wrapped(kit, x + (r() - 0.5) * 4.5, z + (r() - 0.5) * 4.5, 0.8 + r() * 0.4, r() * 6, CANDY[Math.floor(r() * 6)]); break;
    case 5: giftPile(k, x, 0, z, 1.6 + r() * 0.8, r); break;
    case 6: cupcake(kit, x, z, 1.1 + r() * 0.5, c, r); break;
    case 7: donut(kit, x, z, 0.9 + r() * 0.4, yaw, c); break;
    case 8: gingerbread(kit, x, z, 1.3 + r() * 0.5, yaw); break;
    case 9: iceCream(kit, x, z, 1.1 + r() * 0.4, r); break;
    case 10: stocking(kit, x, z, 1.1 + r() * 0.3, yaw, r() < 0.7 ? '#e8364a' : '#2f9e44'); break;
    case 12: bauble(kit, x, z, 0.9 + r() * 0.4, BAUBLE[Math.floor(r() * BAUBLE.length)]); break;
    case 13: macarons(kit, x, z, 0.8 + r() * 0.3, r); break;
    case 14: marshmallows(kit, x, z, 0.9 + r() * 0.3, yaw); break;
    default: if (r() < 0.5) snowman(kit, x, z, 1 + r() * 0.3, yaw); else reindeer(kit, x, z, 1.2 + r() * 0.3, yaw); break;
  }
}

let built: { key: string; b: ArtBuild } | null = null;
function build(low: boolean): ArtBuild {
  const key = low ? 'low' : 'full';
  if (built && built.key === key) return built.b;
  rushArtStatus.trees = 0; rushArtStatus.gifts = 0;
  const k: ArtBuild = { trees: new THREE.BufferGeometry(), bulbs: new Dots(), halos: new Dots(), wires: [], pools: [], beams: [], gifts: new Decals(), bows: new Kit(), poles: new Kit({ ao: true, soft: true }), rock: new THREE.BufferGeometry(), kicker: new Kit({ ao: true, soft: true }), candy: new Kit({ ao: true, soft: true }), mtnTrees: [] };
  const r = rng(0x7ee5);
  const [pz, m, b, c, lk, pu, f] = track.sections.map((x) => x.from);

  // ---- trees: three bands beside the road (none in the market streets, on the bridge deck or inside the factory)
  const trees: THREE.BufferGeometry[] = [];
  const sprite = ['pine', 'spruce', 'fir'];
  const decorated: { x: number; y: number; z: number; h: number }[] = [];
  // decision 069 (owner 7:03 PM: "Use more png backgrounds to lessen the load ... use just any element of candies,
  // etc. ... But lesser"): about half the old density; the painted candyland panorama carries the distance
  for (let s = 4; s < track.length - 4; s += low ? 11 : 7.5) {
    const p = sampleAt(track, s);
    if (p.sec === 1 || p.sec === 6) continue;
    if (p.sec === 2 && p.y > 2) continue; // the canyon walls stand there
    for (const side of [1, -1]) {
      if (r() < 0.45) continue;
      const near = r() < 0.55;
      const off = side * (p.half + (near ? 3 + r() * 5 : 9 + r() * 22));
      const x = p.x + p.lx * off + (r() - 0.5) * 3, z = p.z + p.lz * off + (r() - 0.5) * 3;
      if (!clearOfRoad(x, z, 2.2)) continue;
      // mixed roadside: near the road mostly sweets, desserts and Christmas things, further out a forest with
      // the odd giant sweet standing in it
      if (r() < (near ? 0.72 : 0.22)) { mixedProp(k, x, z, p.yaw + (r() - 0.5) * 1.2 + (side > 0 ? Math.PI : 0), r, !near); continue; }
      const h = 6 + r() * 7;
      const deco = near && (p.sec === 0 || p.sec === 4 || p.sec === 5) && r() < 0.35;
      const cell = CELLS[deco ? 'decorated' : sprite[Math.floor(r() * 3)]];
      trees.push(treeGeo(cell, x, -0.1, z, h, r() * Math.PI, 0.85 + r() * 0.2));
      if (deco) decorated.push({ x, y: 0, z, h });
    }
  }
  // the plaza's village and the finish: a few decorated trees in front of the houses
  for (let i = 0; i < 8; i++) {
    const s = pz + 15 + i * 22;
    const p = sampleAt(track, s), side = i % 2 ? 1 : -1;
    const x = p.x + p.lx * side * (p.half + 5.5), z = p.z + p.lz * side * (p.half + 5.5);
    if (!clearOfRoad(x, z, 2.5)) continue;
    trees.push(treeGeo(CELLS.decorated, x, -0.1, z, 7.5, r() * Math.PI, 1));
    decorated.push({ x, y: 0, z, h: 7.5 });
  }
  snowMountain(k);
  trees.push(...k.mtnTrees);
  k.trees = trees.length ? mergeGeometries(trees)! : new THREE.BufferGeometry();
  for (const g of trees) g.dispose();
  rushArtStatus.trees = trees.length;
  // their lights: a spiral of bulbs round each decorated tree
  for (const t of decorated) {
    const n = low ? 18 : 30;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const rad = t.h * 0.22 * (1 - u * 0.85);
      const a = u * Math.PI * 7;
      const x = t.x + Math.cos(a) * rad, z = t.z + Math.sin(a) * rad, y = t.y + t.h * (0.12 + u * 0.78);
      k.bulbs.add(x, y, z, BULB[i % BULB.length], 0.2);
      if (i % 3 === 0) k.halos.add(x, y, z, BULB[i % BULB.length], 1.0);
    }
    k.bulbs.add(t.x, t.y + t.h * 0.97, t.z, '#ffe066', 0.55);
    k.halos.add(t.x, t.y + t.h * 0.97, t.z, '#ffd43b', 2.6);
    k.pools.push({ x: t.x, y: 0, z: t.z, r: 3.2, color: '#ffcf8a' });
  }

  // ---- Christmas lights along the top of every candy barrier (Stage 02's string lights), both sides
  const every = low ? 2.4 : 1.3;
  for (let s = 1; s < track.length - 1; s += every) {
    const p = sampleAt(track, s);
    if (p.edge === 'open') continue;
    const i = Math.round(s / every);
    for (const side of [1, -1]) {
      const sag = 0.08 * Math.abs(Math.sin((s / 6) * Math.PI));
      const x = p.x + p.lx * side * (p.half + 0.17), z = p.z + p.lz * side * (p.half + 0.17), y = p.y + 1.02 - sag;
      const col = BULB[(i + (side > 0 ? 0 : 3)) % BULB.length];
      k.bulbs.add(x, y, z, col, 0.17);
      if (i % 4 === 0) k.halos.add(x, y, z, col, 0.8);
    }
  }
  // ---- strings of lights across the road between candy poles (plaza, lake, pursuit, factory) and warm light pools
  for (let s = 10; s < track.length - 10; s += low ? 60 : 38) {
    const p = sampleAt(track, s);
    if (p.sec === 2 || p.sec === 3 || p.edge === 'open') continue;
    const hgt = p.sec === 6 ? 6.4 : 5.6;
    const a = new THREE.Vector3(p.x + p.lx * (p.half + 0.9), p.y + hgt, p.z + p.lz * (p.half + 0.9));
    const b2 = new THREE.Vector3(p.x - p.lx * (p.half + 0.9), p.y + hgt, p.z - p.lz * (p.half + 0.9));
    for (const q of [a, b2]) {
      for (let i = 0; i < 6; i++) k.poles.add('cyl', i % 2 ? '#e8364a' : '#fff8f0', q.x, p.y + (hgt / 6) * (i + 0.5), q.z, 0.11, hgt / 6, 0.11);
      k.poles.add('ball', '#ffd43b', q.x, p.y + hgt + 0.15, q.z, 0.2, 0.2, 0.2);
    }
    strand(k, a, b2, 1.1, 0.55, Math.floor(s));
    for (const t of [0.25, 0.5, 0.75]) k.pools.push({ x: p.x + p.lx * (p.half * (1 - 2 * t)), y: p.y, z: p.z + p.lz * (p.half * (1 - 2 * t)), r: 3.6, color: t === 0.5 ? '#ffd8a0' : '#ffb8c8' });
  }

  // ---- Stage 02 gift piles: beside the start grid, round the course, at the finish
  for (let i = 0; i < 6; i++) {
    const p = sampleAt(track, track.startS - 6 - i * 6);
    for (const side of [1, -1]) {
      const x = p.x + p.lx * side * (p.half + 1.7), z = p.z + p.lz * side * (p.half + 1.7);
      if (clearOfRoad(x, z, 0.9)) giftPile(k, x, p.y, z, 1.5, r);
    }
  }
  for (let s = pz + 90; s < track.length - 20; s += low ? 70 : 42) {
    const p = sampleAt(track, s);
    if (p.edge === 'open' || p.sec === 3) continue;
    const side = r() < 0.5 ? 1 : -1;
    const x = p.x + p.lx * side * (p.half + 1.8 + r()), z = p.z + p.lz * side * (p.half + 1.8 + r());
    if (clearOfRoad(x, z, 1)) giftPile(k, x, p.y, z, 1.4 + r() * 0.5, r);
  }
  {
    const p = sampleAt(track, track.finishS - 3);
    for (const side of [1, -1]) for (let i = 0; i < 2; i++) {
      const x = p.x + p.lx * side * (p.half + 4.5) - p.tx * i * 3, z = p.z + p.lz * side * (p.half + 4.5) - p.tz * i * 3;
      if (clearOfRoad(x, z, 1)) giftPile(k, x, p.y, z, 1.8, r);
    }
  }
  // ---- warm pools under the existing lamp posts (RushDressing puts one every 36 m)
  for (let s = 20; s < track.length; s += low ? 60 : 36) {
    const p = sampleAt(track, s);
    if (p.edge === 'open' || p.sec === 3) continue;
    const side = Math.floor(s / 36) % 2 ? 1 : -1;
    const x = p.x + p.lx * side * (p.half + 0.6), z = p.z + p.lz * side * (p.half + 0.6);
    k.pools.push({ x, y: p.y, z, r: 4.2, color: '#ffd9a0' });
    k.beams.push({ x, y: p.y + 4.1, z, h: 4.1, r: 3.4 });
    k.halos.add(p.x + p.lx * side * (p.half + 0.6), p.y + 4.2, p.z + p.lz * side * (p.half + 0.6), '#ffe0a0', 2.4);
  }
  void b; void c; void lk; void pu; void f; void m;

  // ---- giant sweets beside the road (not in the market streets, on the cliff mountain or inside the factory)
  {
    const rc = rng(0xca4d1);
    const cliffGap = track.gaps.find((g) => g.cliff);
    for (let s = 10, i = 0; s < track.length - 10; s += low ? 56 : 36, i++) {
      const p = sampleAt(track, s);
      if (p.sec === 1 || p.sec === 6) continue;
      if (cliffGap && s > cliffGap.s0 - 80 && s < cliffGap.s1 + 30) continue;
      const side = rc() < 0.5 ? 1 : -1;
      const off = side * (p.half + 2.5 + rc() * 7);
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (!clearOfRoad(x, z, 2)) continue;
      const kind = i % 5, yaw = rc() * Math.PI * 2;
      k.candy.leaning(x, 0, z, (rc() - 0.5) * 0.45, (rc() - 0.5) * 0.45, () => {
      if (kind === 0) giantCane(k.candy, x, z, 3.5 + rc() * 2.5, yaw, 0.28);
      else if (kind === 1) lollipop(k.candy, x, z, 3.2 + rc() * 1.8, p.yaw + Math.PI / 2 + (rc() - 0.5) * 0.6, rc);
      else if (kind === 2) for (let j = 0; j < 3; j++) gumdrop(k.candy, x + (rc() - 0.5) * 4, z + (rc() - 0.5) * 4, 1 + rc() * 0.8, CANDY[Math.floor(rc() * 6)]);
      else if (kind === 3) chocolate(k.candy, x, z, 1.4 + rc() * 0.6, yaw, rc() < 0.5 ? 0 : 0.35);
      else for (let j = 0; j < 3; j++) wrapped(k.candy, x + (rc() - 0.5) * 4.5, z + (rc() - 0.5) * 4.5, 0.8 + rc() * 0.4, rc() * 6, CANDY[Math.floor(rc() * 6)]);
      });
    }
  }
  kickerRamp(k);
  rushArtStatus.bulbs = k.bulbs.size.length;
  rushArtStatus.pools = k.pools.length;
  built = { key, b: k };
  return k;
}

/** Everything above, drawn: trees, cliff rock, kicker, poles and bows, gift papers, wires, pools, bulbs, glows. */
export function RushArt() {
  const tier = useQuality();
  const low = tier === 'low';
  const { size, camera, gl } = useThree();
  const k = build(low);
  const o = useMemo(() => {
    const treeTex = rushTexture(treesUrl, 'tree sprites', false);
    const trees = new THREE.Mesh(k.trees, new THREE.MeshBasicMaterial({ map: treeTex, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide }));
    trees.name = 'RUSH_TREES';
    const rockTex = rushTexture(snowUrl, 'mountain snow');
    const rock = new THREE.Mesh(k.rock, new THREE.MeshStandardMaterial({ map: rockTex, vertexColors: true, roughness: 0.42, metalness: 0.02, side: THREE.DoubleSide }));
    rock.name = 'RUSH_SNOW_MOUNTAIN';
    const kicker = k.kicker.build('RUSH_CLIFF_KICKER', kitLit());
    const candy = chunked(k.candy.build('RUSH_CANDY', kitLit()), 80); // decision 066: culled by area
    const poles = k.poles.build('RUSH_LIGHT_POLES', kitLit());
    const bows = k.bows.build('RUSH_GIFT_BOWS', kitLit());
    const giftTex = rushTexture(giftAtlasUrl, 'gift wrap atlas', false);
    const gifts = new THREE.Mesh(k.gifts.build(), new THREE.MeshStandardMaterial({ map: giftTex, vertexColors: true, roughness: 0.7, alphaTest: 0.5 }));
    gifts.name = 'RUSH_GIFTS';
    const bulbs = new THREE.Points(k.bulbs.build(), pointsMaterial(false));
    bulbs.name = 'RUSH_STRING_LIGHTS';
    bulbs.renderOrder = 3;
    const halos = new THREE.Points(k.halos.build(), pointsMaterial(true));
    halos.name = 'RUSH_GLOWS';
    halos.renderOrder = 4;
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(k.wires, 3));
    const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: '#1c1a22' }));
    wires.name = 'RUSH_WIRES';
    const poolTex = radialTexture();
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.3, toneMapped: false, fog: false }), Math.max(1, k.pools.length));
    pools.name = 'RUSH_LIGHT_POOLS';
    const mm = new THREE.Matrix4(), cc = new THREE.Color();
    k.pools.forEach((p, i) => { pools.setMatrixAt(i, mm.makeScale(p.r * 2.6, 1, p.r * 2.6).setPosition(p.x, p.y + 0.07 + i * 0.0002, p.z)); pools.setColorAt(i, cc.set(p.color)); });
    pools.count = k.pools.length;
    pools.instanceMatrix.needsUpdate = true;
    if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
    pools.computeBoundingSphere();
    pools.renderOrder = 2;
    // decision 074 (owner: "the lighting (See image 2)"): Stage 01's soft light cones, warm and candy-coloured, under
    // every lamp post; additive, view-softened edges, one merged mesh; they show most at night and in the mist
    const beamGeo = mergeGeometries(k.beams.map((b) => {
      const g = new THREE.ConeGeometry(b.r, b.h, 14, 1, true);
      g.translate(0, -b.h / 2, 0); // apex at the lamp
      g.translate(b.x, b.y, b.z);
      g.deleteAttribute('normal'); // rebuilt below (cones only, no shading needed beyond the view angle)
      return g;
    })) ?? new THREE.BufferGeometry();
    beamGeo.computeVertexNormals();
    const beams = new THREE.Mesh(beamGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uColor: { value: new THREE.Color('#ffd7a3') }, uStrength: { value: 0.06 } },
      vertexShader: /* glsl */ `
        varying float vAlong; varying vec3 vN; varying vec3 vView;
        void main() {
          vAlong = 1.0 - uv.y;                                     // 0 at the lamp, 1 on the road
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uStrength; varying float vAlong; varying vec3 vN; varying vec3 vView;
        void main() {
          float edge = pow(abs(dot(normalize(vN), normalize(vView))), 2.0);
          float fall = (1.0 - 0.55 * vAlong) * smoothstep(0.0, 0.1, vAlong) * (1.0 - smoothstep(0.85, 1.0, vAlong));
          gl_FragColor = vec4(uColor * edge * fall * uStrength, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    beams.name = 'RUSH_LAMP_BEAMS';
    beams.renderOrder = 6;
    // your own kart's headlights at night: a soft warm pool on the road ahead
    const head = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, toneMapped: false, color: '#fff1c8' }));
    head.name = 'RUSH_HEADLIGHTS';
    head.renderOrder = 2;
    return { trees, rock, kicker, candy, poles, bows, gifts, bulbs, halos, wires, pools, beams, head, textures: [treeTex, rockTex, giftTex, poolTex] };
  }, [k]);
  useEffect(() => () => {
    disposeChunked(o.candy);
    for (const m of [o.trees, o.rock, o.kicker, o.poles, o.bows, o.gifts, o.bulbs, o.halos, o.wires, o.pools, o.beams, o.head]) (m.material as THREE.Material).dispose();
    for (const m of [o.kicker, o.poles, o.bows, o.wires, o.pools, o.beams, o.head]) m.geometry.dispose();
    for (const t of o.textures) t.dispose();
    built = null; // the merged geometries were freed with the meshes above; a later mount builds them again
    o.trees.geometry.dispose(); o.rock.geometry.dispose(); o.gifts.geometry.dispose(); o.bulbs.geometry.dispose(); o.halos.geometry.dispose();
  }, [o]);
  useFrame(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const dpr = gl.getPixelRatio();
    const scale = (size.height * dpr) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const n = rushNight.n;
    // painted trees are unlit (like Stage 01's impostors): evening blue-grey, deep moonlit blue at night
    (o.trees.material as THREE.MeshBasicMaterial).color.setRGB(1 - 0.45 * n, 1 - 0.42 * n, 1 - 0.2 * n);
    const bm = o.bulbs.material as THREE.ShaderMaterial, hm = o.halos.material as THREE.ShaderMaterial;
    bm.uniforms.uScale.value = scale; hm.uniforms.uScale.value = scale;
    bm.uniforms.uMax.value = POINT_MAX[tier].bulb * dpr; hm.uniforms.uMax.value = POINT_MAX[tier].halo * dpr;
    hm.uniforms.uAlpha.value = 0.28 + 0.5 * n; // the glows carry the night
    (o.pools.material as THREE.MeshBasicMaterial).opacity = 0.22 + 0.5 * n;
    (o.beams.material as THREE.ShaderMaterial).uniforms.uStrength.value = 0.018 + 0.05 * n;
    // the headlight pool, ahead of your kart, at night only
    const hmat = o.head.material as THREE.MeshBasicMaterial;
    hmat.opacity = localKart.active && localKart.fallT < 0 && localKart.flipT < 0 ? 0.55 * n : 0;
    if (hmat.opacity > 0) {
      const h = localKart.render.h;
      const fx = -Math.sin(h), fz = -Math.cos(h);
      const g = sampleAt(track, localKart.s);
      o.head.position.set(localKart.render.x + fx * 6.5, g.y + jumpLift(track, localKart.s) + 0.09, localKart.render.z + fz * 6.5);
      o.head.rotation.set(0, h, 0);
      o.head.scale.set(6, 1, 11);
    }
  });
  return (
    <>
      <primitive object={o.trees} />
      <primitive object={o.rock} />
      <primitive object={o.kicker} />
      <primitive object={o.candy} />
      <primitive object={o.poles} />
      <primitive object={o.bows} />
      <primitive object={o.gifts} />
      <primitive object={o.wires} />
      <primitive object={o.pools} />
      <primitive object={o.beams} />
      <primitive object={o.head} />
      <primitive object={o.bulbs} />
      <primitive object={o.halos} />
    </>
  );
}
