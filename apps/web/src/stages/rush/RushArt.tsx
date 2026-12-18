// Christmas Rush (Stage 03): the art pass the owner asked for on 15 Dec 2026 (decision 063).
//   "make the environment outside the track a png to lessen the size of this stage similar to what we did on stage 1
//    and 2" ... "make the actual track and within the view of players more detailed in texture" ... "Add real trees or
//    at least a png of it. Use the gift boxes same as in stage 2. Add those christmas lights as well" ... "add a part of
//    the map where it became night so its more engaging".
// Everything here follows what Stages 01 and 02 already do:
//   - decision 077: Stage 01's layered matte treatment, in snow (RushMatte below, tools/stage03/snow_matte.py); the
//     real 3D midground is RushMidground.tsx.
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
import matte from '../../../../../blender/exports/stage03/STAGE_03_MATTE.json';
import cloudsUrl from '../../../../../blender/exports/stage03/RS01_Clouds.webp?url';
import peaksUrl from '../../../../../blender/exports/stage03/RS02_FarPeaks.webp?url';
import ridgesUrl from '../../../../../blender/exports/stage03/RS03_Ridges.webp?url';
import treesUrl from '../../../../../blender/exports/stage03/T03_Trees.webp?url';
import snowUrl from '../../../../../blender/exports/stage03/T03_Snow.webp?url';
import snowNUrl from '../../../../../blender/exports/stage03/T03_Snow_N.webp?url';
import giftAtlasUrl from '../../../../../blender/exports/stage02/T02_StreetAtlas.webp?url';
import { Kit, candyPost, chunked, disposeChunked, kitLit, litMaterial, peppermint } from './rushKit.ts';
import { localKart, rushTrack as track } from './rushClient.ts';
import { pineCutouts, type PinePlacement } from './RushMidground.tsx';
import { nightAt, rushLamps } from './rushLamps.ts';

/** Load problems, for the HUD's error panel and the tests. */
export const rushArtStatus = { problems: [] as string[], trees: 0, bulbs: 0, gifts: 0, pools: 0, matte: 0 };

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
export { nightAt };

/** The current night level (0 evening .. 1 night), eased; written by RushSky every frame, read by the materials. */
export const rushNight = { n: 0, target: 0 };

/**
 * The whiteout (owner, 16 Dec 2026 8:36 PM: "add a part of the track wherein the wind is strong due to the snow so it
 * should have much less visibility on the track"): the open shore past the Frozen Lake's thin ice, up to Santa's
 * Pursuit. The wind howls snow across the road and the fog closes in (fog x3.4: half gone at about 26 m), easing in and
 * out over `ramp` m. Looks only: the race rules are the same. Review hook: window.__cnWhiteout (0..1).
 */
export const RUSH_WHITEOUT = { s0: 1065, s1: 1160, ramp: 35, fog: 3.4 };
/** The current whiteout level (0..1), eased; written by RushSky, read by the matte layers and the blizzard. `mist` is
 *  the cliff fog (0..1). */
export const rushWeather = { whiteout: 0, mist: 0 };

/**
 * The cliff fog (decision 089, owner 18 Dec 2026: "add a mist/fog on the cliff part so users will be surprised when they
 * see that they need to cross that cliff"): a still, thick fog bank over the cliff road, the kicker and the chasm (no
 * wind), so the drop shows only some 20 m ahead. Looks only. Review hook: window.__cnCliffMist (0..1).
 */
const CLIFF = track.gaps.find((g) => g.cliff);
export const RUSH_CLIFF_MIST = { s0: (CLIFF?.s0 ?? 0) - 42, s1: (CLIFF?.s1 ?? 0) + 6, ramp: 28, fog: 4.2 };
export function cliffMistAt(s: number): number {
  if (!CLIFF) return 0;
  const C = RUSH_CLIFF_MIST;
  const t = Math.max(0, Math.min(1, Math.min(s - (C.s0 - C.ramp), C.s1 + C.ramp - s) / C.ramp));
  return t * t * (3 - 2 * t);
}
export function whiteoutAt(s: number): number {
  const W = RUSH_WHITEOUT;
  const t = Math.max(0, Math.min(1, Math.min(s - (W.s0 - W.ramp), W.s1 + W.ramp - s) / W.ramp));
  return t * t * (3 - 2 * t);
}

// a bright, cheerful late afternoon and a festive blue-violet Christmas night (owner, 15 Dec 2026: "more christmassy,
// more lively ... this should not feel more of a thriller"); never black
// decision 074 (owner, 16 Dec 2026: "add a mist effect ... like stage 1 ... polished, clean, there's depth"): a soft
// snowy blue-hour haze instead of a clear blue sky. Exponential fog like Stage 01's, tinted candy lavender (never grey
// or grimy); the far backdrop dissolves into it, so the course reads in layers: road, roadside, midground, mountains.
// Decision 077: day and night both read like Stage 01's misty night: a soft snowy haze that swallows the far
// mountains, a clear skylight overhead, the aurora and the snow. Day is a pale frosted blue, night a deep teal blue.
const DAY = { top: '#3d5f92', mid: '#88a6cc', low: '#c9d8e8', fog: '#b4c6da' };
// decision 081: a little darker at night ("dark but not too dark"), so the candy-cane lamps are the lights you see
/** decision 081: how much the exposure drops at night (1.1 by day). */
const NIGHT_DIM = 0.3;
const NIGHT = { top: '#071729', mid: '#132d49', low: '#2b4960', fog: '#223b50' };
/** Fog (exp2): share of the fog colour at distance d = 1 - exp(-(density * d)^2). 50 m 15 %, 100 m 49 %, 150 m 80 %. */
export const RUSH_FOG = { density: 0.0094 };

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
        uNight: { value: 0 }, uTime: { value: 0 }, uWhite: { value: 0 }, uFog: { value: c(DAY.fog) },
        dTop: { value: c(DAY.top) }, dMid: { value: c(DAY.mid) }, dLow: { value: c(DAY.low) },
        nTop: { value: c(NIGHT.top) }, nMid: { value: c(NIGHT.mid) }, nLow: { value: c(NIGHT.low) },
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float uNight, uTime, uWhite; uniform vec3 dTop, dMid, dLow, nTop, nMid, nLow, uFog; varying vec3 vP;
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
          // decision 077: the aurora shows by day too (fainter), stars only fade in at night
          col += (st * 1.2) * uNight + aur * curtain * mix(0.16, 0.34, uNight);
          // the skylight: a moon by night, a soft sun glow behind the haze by day, both up in the clear sky
          vec3 md = normalize(vec3(-0.5, 0.42, 0.62));
          float mc = max(dot(vP, md), 0.0);
          float disc = smoothstep(0.99955, 0.99975, mc);
          float halo = pow(mc, 260.0) * 0.55 + pow(mc, 24.0) * 0.16;
          col += mix(vec3(1.0, 0.96, 0.88) * (halo * 0.9 + disc * 0.35), vec3(0.88, 0.94, 1.0) * (halo + disc * 1.1), uNight);
          // decision 074: the low sky dissolves into the fog, like Stage 01's horizon
          col = mix(col, uFog, 0.94 * (1.0 - smoothstep(-0.02, 0.4, h)));
          // the whiteout: blowing snow hides the sky too (a faint glow of the aurora stays overhead)
          col = mix(col, uFog, uWhite * mix(0.97, 0.75, smoothstep(0.3, 0.9, h)));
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
    moon.position.set(-150, 170, 190); // matches the moon disc in the dome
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
  const cD = useMemo(() => ({ fogD: new THREE.Color(DAY.fog), fogN: new THREE.Color(NIGHT.fog), hD: new THREE.Color('#cfdcf2'), hN: new THREE.Color('#93b2da'), gD: new THREE.Color('#7c8aa6'), gN: new THREE.Color('#3c5270'), mD: new THREE.Color('#fff2de'), mN: new THREE.Color('#b8d2ff'), whiteD: new THREE.Color('#e4ecf5'), whiteN: new THREE.Color('#7f97ad') }), []);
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
    const wantW = (window as unknown as { __cnWhiteout?: number }).__cnWhiteout ?? whiteoutAt(s);
    rushWeather.whiteout += (wantW - rushWeather.whiteout) * (1 - Math.exp(-Math.min(dt, 0.1) * 3));
    const w = rushWeather.whiteout;
    const wantM = (window as unknown as { __cnCliffMist?: number }).__cnCliffMist ?? cliffMistAt(s);
    rushWeather.mist += (wantM - rushWeather.mist) * (1 - Math.exp(-Math.min(dt, 0.1) * 2.5));
    const mi = rushWeather.mist, haze = Math.max(w, mi);
    const fog = scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.color.copy(cD.fogD).lerp(cD.fogN, n).lerp(n > 0.5 ? cD.whiteN : cD.whiteD, haze * 0.65);
      fog.density = RUSH_FOG.density * (1 + (RUSH_WHITEOUT.fog - 1) * w) * (1 + (RUSH_CLIFF_MIST.fog - 1) * mi);
      parts.mat.uniforms.uFog.value.copy(fog.color);
    }
    parts.mat.uniforms.uWhite.value = haze;
    if (scene.background instanceof THREE.Color && fog) scene.background.copy(fog.color);
    // night stays readable: a cool moonlit fill, the warm sunset light goes out; decision 081 dims it a little more
    // so the lamps lead (like Stages 01 and 02: dark, but the course and the karts still read)
    parts.hemi.intensity = 1.55 - 0.8 * n;
    parts.hemi.color.copy(cD.hD).lerp(cD.hN, n);
    parts.hemi.groundColor.copy(cD.gD).lerp(cD.gN, n);
    parts.moon.intensity = 1.1 - 0.6 * n;
    gl.toneMappingExposure = 1.1 - NIGHT_DIM * n; // the lit world dims; the lamps, glows and sky (not tone-mapped) do not
    parts.moon.color.copy(cD.mD).lerp(cD.mN, n);
    parts.warm.intensity = 0.55 * (1 - n) + 0.18 * n; // a faint warm festive glow stays on at night
    parts.warm.color.setRGB(1, 0.76 - 0.12 * n, 0.54 + 0.25 * n);
  });
  return <primitive object={parts.dome} />;
}

// ------------------------------------------------------------------------------------------------ matte layers
// Decision 077 (owner, 16 Dec 2026: "make the same matte painting background same as stage 1 with the same fog effect
// ... Stage 3 should be snowy mountains. Let's remove unecessary png flatten images"): Stage 01's treatment. Four
// painted snowy panoramas (tools/stage03/snow_matte.py: cloud decks, high peaks, nearer ridges with pine woods, snowy
// woods at the valley edge) on cylinders at growing distances round the course, so they slide against each other as
// you drive. No buildings, no lights painted in: they dissolve into the same fog as the course (by distance, capped so
// a soft silhouette stays) and darken to a moonlit blue at night. The old candyland curtains are gone.
// Owner, 16 Dec 2026 8:36 PM: "Add more mist on the background so the trees are less visible, also remove those
// patterned horizontal line trees and just add more mist since its snowing": the striped RS04 woods are gone and every
// layer takes more of the fog.
const MATTE_URL: Record<string, string> = { RS01_Clouds: cloudsUrl, RS02_FarPeaks: peaksUrl, RS03_Ridges: ridgesUrl };
/** Most of the fog each layer takes (the far peaks fade most). */
const MATTE_CAP: Record<string, number> = { RS01_Clouds: 0.72, RS02_FarPeaks: 0.86, RS03_Ridges: 0.8 };

/** Inward-facing open cylinder; u runs once round. */
function cylinder(radius: number, height: number, bottom: number, segments = 128): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.sin(a) * radius, z = Math.cos(a) * radius;
    pos.push(x, bottom, z, x, bottom + height, z);
    uv.push(i / segments, 0, i / segments, 1);
    if (i < segments) { const j = i * 2; idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export function RushMatte() {
  const quality = useQuality();
  const group = useMemo(() => {
    const g = new THREE.Group();
    g.name = 'RUSH_MATTE_LAYERS';
    const b = track.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const half = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
    g.position.set(cx, 0, cz);
    for (const L of matte.layers) {
      const tex = rushTexture(MATTE_URL[L.id], `matte layer ${L.id}`);
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.userData.drift = (L as { drift?: number }).drift ?? 0;
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
        uniforms: { map: { value: tex }, uTint: { value: new THREE.Color(DAY.fog) }, uNight: { value: 0 }, uDensity: { value: RUSH_FOG.density }, uBase: { value: L.fog }, uCap: { value: MATTE_CAP[L.id] ?? 0.6 } },
        vertexShader: 'varying vec2 vUv; varying float vDist; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDist = length(mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: /* glsl */ `
          uniform sampler2D map; uniform vec3 uTint; uniform float uNight, uDensity, uBase, uCap; varying vec2 vUv; varying float vDist;
          void main(){
            vec4 c = texture2D(map, vUv);
            if (c.a < 0.02) discard;
            // painted in daylight; a moonlit blue at night (Stage 01's night: shapes, not detail)
            vec3 col = c.rgb * mix(vec3(0.96, 0.96, 1.0), vec3(0.24, 0.28, 0.48), uNight);
            float fd = uDensity * vDist;
            float fogF = min(uCap, max(uBase, 1.0 - exp(-fd * fd)));
            col = mix(col, uTint, fogF);
            gl_FragColor = vec4(col, c.a);
            #include <colorspace_fragment>
          }`,
      });
      const mesh = new THREE.Mesh(cylinder(half + L.past, L.height, L.bottom), mat);
      mesh.name = L.id;
      mesh.renderOrder = -9 + L.order;
      mesh.frustumCulled = false;
      g.add(mesh);
    }
    rushArtStatus.matte = matte.layers.length;
    return g;
  }, []);
  useEffect(() => () => {
    group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); const mt = m.material as THREE.ShaderMaterial; mt.uniforms.map.value.dispose(); mt.dispose(); } });
  }, [group]);
  const { scene } = useThree();
  useFrame((_, dt) => {
    const fog = scene.fog as THREE.FogExp2 | null;
    for (const o of group.children) {
      const u = ((o as THREE.Mesh).material as THREE.ShaderMaterial).uniforms;
      u.uNight.value = rushNight.n;
      if (fog) { u.uTint.value.copy(fog.color); u.uDensity.value = fog.density; }
      u.uCap.value = (MATTE_CAP[o.name] ?? 0.6) + (1 - (MATTE_CAP[o.name] ?? 0.6)) * Math.max(rushWeather.whiteout, rushWeather.mist) * 0.95; // the mountains vanish in the whiteout and the cliff fog
      const map = u.map.value as THREE.Texture;
      if (map.userData.drift && quality !== 'low') map.offset.x = (map.offset.x + map.userData.drift * Math.min(dt, 0.1)) % 1;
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
  // decision 081: a smooth bell-shaped falloff (no visible rim, no sharp circle on the road)
  for (let i = 0; i <= 16; i++) {
    const r = i / 16, a = Math.exp(-r * r * 4.2) * (1 - r * r);
    grd.addColorStop(r, `rgba(255,255,255,${a.toFixed(4)})`);
  }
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
  gifts: Decals; bows: Kit; poles: Kit;
  rock: THREE.BufferGeometry;
  kicker: Kit;
  candy: Kit;
  mtnTrees: THREE.BufferGeometry[];
  /** Plain pines as Stage 01's realistic conifer cutouts (owner, 16 Dec 2026 8:36 PM: the painted ones looked too fake). */
  pines: PinePlacement[];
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
/** The snow mountain's extent along the course (S0..S1) round the Canyon Cliff Jump, or null without one. */
function mountainSpan(): { cliff: NonNullable<ReturnType<typeof track.gaps.find>>; S0: number; S1: number } | null {
  const cliff = track.gaps.find((g) => g.cliff);
  if (!cliff) return null;
  // from just after the bridge's last deck hole (the bridge lands on the mountain) to the far side's descent
  return { cliff, S0: Math.max(cliff.s0 - 70, ...track.gaps.filter((g) => !g.cliff && g.s1 < cliff.s0).map((g) => g.s1 + 1.5)), S1: cliff.s1 + 22 };
}
const MOUNTAIN_T = [46, 40, 34, 29, 24, 20, 16.5, 13.5, 11, 8.5, 6, 4, 2.5, 1.2, 0];
const smooth01 = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
/** The snow mountain's surface height at distance s along the course and t metres out from the road's edge on `side`
 *  (t < 0: the road itself). The mesh below and the roadside props both use it. */
function mountainHeight(span: NonNullable<ReturnType<typeof mountainSpan>>, s: number, side: number, t: number): number {
  const { cliff, S0, S1 } = span, floorY = -0.6;
  const p = sampleAt(track, s);
  const inChasm = s > cliff.s0 + 0.1 && s < cliff.s1 - 0.1;
  const f = smooth01(Math.min((s - S0) / 8 + 0.15, (S1 - s) / 12, 1));
  let y: number;
  if (t < 0 || (side !== 0 && t === 0)) y = p.y - 0.3;
  else if (t < 2.5) y = p.y - 0.3 - t * 0.9;
  else {
    const peak = p.y + 3 + 4 * (0.5 + 0.5 * Math.sin(s * 0.08 + side * 1.9) * Math.cos(s * 0.035 + side));
    y = t < 14 ? p.y - 2.55 + (peak - p.y + 2.55) * smooth01((t - 2.5) / 11.5) : peak * (1 - smooth01((t - 14) / 32));
  }
  y = y * f; // the mountain rises out of the plain at both ends
  if (inChasm) y = floorY + (side === 0 ? 0 : Math.max(0, t - 20) * 0.08); // the canyon floor, rising gently at the sides
  return Math.max(floorY, y);
}
/** Decision 097 (owner, 18 Dec 2026: "floating assets/objects in stage 3 ... burry it a bit within the snow ground"):
 *  the height of the snow under a roadside point: the mountain round the cliff jump, the flat plain elsewhere (0). */
export function snowGroundY(x: number, z: number): number {
  const span = mountainSpan();
  if (!span) return 0;
  const q = projectOnTrack(track, x, z);
  if (q.s < span.S0 || q.s > span.S1) return 0;
  const w = sampleAt(track, q.s).half + 0.4, t = Math.abs(q.lat) - w;
  if (t > MOUNTAIN_T[0]) return 0;
  return mountainHeight(span, q.s, Math.sign(q.lat) || 1, Math.max(0, t));
}

function snowMountain(k: ArtBuild): void {
  const span = mountainSpan();
  if (!span) return;
  const { cliff, S0, S1 } = span;
  const rows: number[] = [];
  for (let s = S0; s < cliff.s0 - 0.5; s += 2.5) rows.push(s);
  rows.push(cliff.s0, cliff.s0 + 0.35);
  for (let s = cliff.s0 + 3; s < cliff.s1 - 2; s += 3) rows.push(s);
  rows.push(cliff.s1 - 0.35, cliff.s1);
  for (let s = cliff.s1 + 2.5; s <= S1; s += 2.5) rows.push(s);
  const T = MOUNTAIN_T;
  const cols: { side: number; t: number }[] = [...T.map((t) => ({ side: -1, t })), { side: 0, t: -1 }, ...[...T].reverse().map((t) => ({ side: 1, t }))];
  const pos: number[] = [], uv: number[] = [];
  for (const s of rows) {
    const p = sampleAt(track, s);
    const w = p.half + 0.4;
    for (const { side, t } of cols) {
      const lat = side === 0 ? 0 : side * (w + t);
      pos.push(p.x + p.lx * lat, mountainHeight(span, s, side, t), p.z + p.lz * lat);
    }
  }
  const nc = cols.length, idx: number[] = [];
  // decision 077 (owner: "fix the texture of the cliff and the snow"): texture co-ordinates by distance over the
  // surface itself (across each row and along each column), so steep faces and the chasm walls get the same texel
  // size as the flat snow instead of long vertical streaks
  {
    const P = (r: number, c: number) => (r * nc + c) * 3;
    const d3 = (a: number, b: number) => Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    const U = new Float32Array(rows.length * nc), V = new Float32Array(rows.length * nc);
    for (let r = 0; r < rows.length; r++) for (let c = 1; c < nc; c++) V[r * nc + c] = V[r * nc + c - 1] + d3(P(r, c), P(r, c - 1));
    for (let c = 0; c < nc; c++) for (let r = 1; r < rows.length; r++) U[r * nc + c] = U[(r - 1) * nc + c] + d3(P(r, c), P(r - 1, c));
    for (let i = 0; i < rows.length * nc; i++) uv.push(V[i] / 7, U[i] / 7);
  }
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
      const deco = rt() < 0.12, cell = Math.floor(rt() * 3), x = pos[vi] + (rt() - 0.5) * 2, y = pos[vi + 1] - 0.3, z = pos[vi + 2] + (rt() - 0.5) * 2, yaw = rt() * 3, sh = 0.9 + rt() * 0.1;
      if (deco) k.mtnTrees.push(treeGeo(CELLS.decorated, x, y, z, h, yaw, sh));
      else k.pines.push({ x, y, z, h: h * 1.25, yaw, cell });
    }
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  k.rock = g;
  // a candy-striped warning post at each corner of the chasm (decision 077: the icicles under the lips are gone; they
  // ran past the road's width and hung in the air beside the cliff)
  for (const [s0] of [[cliff.s0], [cliff.s1]] as const) {
    const p = sampleAt(track, s0);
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

export function giantCane(k: Kit, x: number, z: number, h: number, yaw: number, rad: number): void {
  candyPost(k, x, 0, z, h, rad, '#e8364a', '#fff8f0', Math.round(h * 1.6));
  // the hook: beads round a half circle over the top
  const R = rad * 3.2, n = 9, dx = Math.cos(yaw), dz = -Math.sin(yaw);
  for (let i = 1; i <= n; i++) {
    const a = (i / n) * Math.PI;
    k.add('ball', i % 2 ? '#e8364a' : '#fff8f0', x + dx * R * (1 - Math.cos(a)), h + R * Math.sin(a), z + dz * R * (1 - Math.cos(a)), rad * 1.05, rad * 1.05, rad * 1.05);
  }
}
export function lollipop(k: Kit, x: number, z: number, h: number, yaw: number, r: () => number): void {
  k.add('cyl', '#fffdf8', x, h / 2, z, 0.09 * h / 3, h, 0.09 * h / 3);
  const d = h * 0.32;
  if (r() < 0.5) k.add(peppermint(), '', x, h + d * 0.8, z, d, d * 0.28, d, yaw, Math.PI / 2);
  else for (let i = 0; i < 4; i++) k.add('cyl', CANDY[(i + Math.floor(r() * 6)) % 6], x, h + d * 0.8, z, d * (1 - i * 0.22), d * 0.26 + i * 0.02, d * (1 - i * 0.22), yaw, Math.PI / 2);
}
export function gumdrop(k: Kit, x: number, z: number, s: number, c: string): void {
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
let pieceY = 0;
function mixedProp(k: ArtBuild, x: number, z: number, yaw: number, r: () => number, big: boolean): void {
  // decision 069 (owner 7:03 PM: "make it slanted so its playful"): every piece leans a little, its own way
  const ax = (r() - 0.5) * 0.42, az = (r() - 0.5) * 0.42;
  // Decision 097 (owner, 18 Dec 2026: "floating assets ... burry it a bit within the snow ground then slant it. Make it
  // more natural"): each piece stands at the snow's real height (the cliff mountain rises and dips under some of them),
  // sunk into it a little, with a drift of snow banked round its foot and a few snowballs beside it, so it sits in the
  // snow instead of hovering over it
  const g = snowGroundY(x, z), sink = big ? 0.45 : 0.22;
  pieceY = g - sink;
  k.candy.leaning(x, 0, z, ax, az, () => mixedPiece(k, x, z, yaw, r, big), pieceY);
  pieceY = 0;
  // its own random numbers (seeded by the spot), so the layout of everything else stays exactly as it was
  const q = rng(((Math.round(x * 7) * 73856093) ^ (Math.round(z * 7) * 19349663)) >>> 0);
  const R = big ? 2.1 : 1.25;
  k.candy.add('dome', '#fbfdff', x, g - 0.05, z, R, R * 0.32, R * (0.85 + q() * 0.3), q() * 3);
  for (let i = 0; i < 2; i++) {
    const a = q() * Math.PI * 2, d = R * (0.95 + q() * 0.4), b = R * (0.14 + q() * 0.1);
    k.candy.add('ball', '#f4f8fb', x + Math.cos(a) * d, g + b * 0.5, z + Math.sin(a) * d, b, b * 0.85, b);
  }
}
function mixedPiece(k: ArtBuild, x: number, z: number, yaw: number, r: () => number, big: boolean): void {
  const c = CANDY[Math.floor(r() * 6)];
  const pick = Math.floor(r() * (big ? 7 : 15));
  const kit = k.candy;
  if (big) {
    if (pick === 0) giantCane(kit, x, z, 6 + r() * 4, yaw, 0.45);
    else if (pick === 1) lollipop(kit, x, z, 5 + r() * 3, yaw, r);
    else if (pick === 2) giftPile(k, x, pieceY + 0.15, z, 2.6 + r() * 1.2, r);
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
    case 5: giftPile(k, x, pieceY + 0.15, z, 1.6 + r() * 0.8, r); break;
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
  const k: ArtBuild = { trees: new THREE.BufferGeometry(), bulbs: new Dots(), halos: new Dots(), wires: [], pools: [], gifts: new Decals(), bows: new Kit(), poles: new Kit({ ao: true, soft: true }), rock: new THREE.BufferGeometry(), kicker: new Kit({ ao: true, soft: true }), candy: new Kit({ ao: true, soft: true }), mtnTrees: [], pines: [] };
  const r = rng(0x7ee5);
  const [pz, m, b, c, lk, pu, f] = track.sections.map((x) => x.from);

  // ---- trees: three bands beside the road (none in the market streets, on the bridge deck or inside the factory)
  const trees: THREE.BufferGeometry[] = [];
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
      // decision 089 (owner, 18 Dec 2026: "There should not be any normal tree in the field"): next to the road a tree
      // is always a decorated Christmas tree; plain pines only stand well back (18 m or more from the road edge)
      const far = Math.abs(off) - p.half >= 18;
      if (!near && !far) { mixedProp(k, x, z, p.yaw + (r() - 0.5) * 1.2 + (side > 0 ? Math.PI : 0), r, true); continue; }
      const deco = near;
      const pick = Math.floor(r() * 3), yaw = r() * Math.PI, sh = 0.85 + r() * 0.2;
      if (deco) { trees.push(treeGeo(CELLS.decorated, x, -0.1, z, h, yaw, sh)); decorated.push({ x, y: 0, z, h }); }
      else if (pick !== 2) k.pines.push({ x, y: -0.2, z, h: h * 1.3, yaw, cell: pick }); // about two thirds of them: fewer pines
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
    // (decision 081: no light pools in the middle of the road under these thin strings: light only where a post is)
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
  // ---- the night lamps (decision 081): a warm glow round each bulb and a big soft pool on the road under it, like
  // Stage 01's floodlights and Stage 02's street lamps; no visible cone of light any more
  for (const L of rushLamps(low)) {
    k.pools.push({ x: L.bx + L.ix * 1.2, y: L.y, z: L.bz + L.iz * 1.2, r: 6.4, color: '#ffbe74' });
    k.halos.add(L.bx, L.by, L.bz, '#ffe2a8', 2.2);
  }
  // no light pools by day (decision 081): the evening stretch is lit by the sky alone
  for (let i = k.pools.length - 1; i >= 0; i--) {
    const p = k.pools[i];
    if (nightAt(projectOnTrack(track, p.x, p.z).s) < 0.5) k.pools.splice(i, 1);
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
/** decision 081: the real lamp lights (count per tier, strength, reach in metres, falloff). */
export const LAMP_LIGHTS = { high: 4, medium: 2, intensity: 40, range: 17, decay: 1.3 };

export function RushArt() {
  const tier = useQuality();
  const low = tier === 'low';
  const { size, camera, gl, scene } = useThree();
  const k = build(low);
  const o = useMemo(() => {
    const treeTex = rushTexture(treesUrl, 'tree sprites', false);
    const trees = new THREE.Mesh(k.trees, new THREE.MeshBasicMaterial({ map: treeTex, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide }));
    trees.name = 'RUSH_TREES';
    const pines = pineCutouts('RUSH_PINES', k.pines, '#d4dde9');
    const rockTex = rushTexture(snowUrl, 'mountain snow');
    // decision 077: the snow's normal map too, so the mountain and cliff read as packed snow like the ground
    const rock = new THREE.Mesh(k.rock, litMaterial({ map: rockTex, normalMap: rushNormal(snowNUrl, 'mountain snow normals'), normalScale: new THREE.Vector2(1.2, 1.2), vertexColors: true, roughness: 0.55, metalness: 0.02, side: THREE.DoubleSide }));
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
    // your own kart's headlights at night: a soft warm pool on the road ahead
    const head = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, toneMapped: false, color: '#fff1c8' }));
    head.name = 'RUSH_HEADLIGHTS';
    head.renderOrder = 2;
    return { trees, pines, rock, kicker, candy, poles, bows, gifts, bulbs, halos, wires, pools, head, textures: [treeTex, rockTex, giftTex, poolTex] };
  }, [k]);
  useEffect(() => () => {
    disposeChunked(o.candy);
    for (const m of [o.trees, o.pines, o.rock, o.kicker, o.poles, o.bows, o.gifts, o.bulbs, o.halos, o.wires, o.pools, o.head]) (m.material as THREE.Material).dispose();
    for (const m of [o.kicker, o.poles, o.bows, o.wires, o.pools, o.head]) m.geometry.dispose();
    for (const t of o.textures) t.dispose();
    built = null; // the merged geometries were freed with the meshes above; a later mount builds them again
    o.trees.geometry.dispose(); o.pines.geometry.dispose(); o.rock.geometry.dispose(); o.gifts.geometry.dispose(); o.bulbs.geometry.dispose(); o.halos.geometry.dispose();
  }, [o]);
  // decision 081: a few real warm lights at the lamps nearest the view (like Stage 01's floodlights and Stage 02's
  // lantern), so karts and props light up as they pass under a lamp. A fixed count per tier, so no shader recompiles;
  // none on Low (old Intel Macs, decision 072), where the pools and glows carry the look alone.
  const lampLights = useMemo(() => {
    const count = tier === 'high' ? LAMP_LIGHTS.high : tier === 'medium' ? LAMP_LIGHTS.medium : 0;
    return Array.from({ length: count }, (_, i) => {
      const l = new THREE.PointLight('#ffcf94', 0, LAMP_LIGHTS.range, LAMP_LIGHTS.decay);
      l.name = `LGT_RUSH_Lamp${i}`;
      return l;
    });
  }, [tier]);
  useEffect(() => {
    for (const l of lampLights) scene.add(l);
    return () => { for (const l of lampLights) { scene.remove(l); l.dispose(); } };
  }, [lampLights, scene]);
  const near = useMemo(() => ({ dir: new THREE.Vector3(), pick: [] as { d: number; i: number }[] }), []);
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
    (o.pools.material as THREE.MeshBasicMaterial).opacity = 0.62 * n; // night only: by day there are no pools (decision 081)
    if (lampLights.length) {
      const lamps = rushLamps(low);
      cam.getWorldDirection(near.dir);
      const ax = cam.position.x + near.dir.x * 14, az = cam.position.z + near.dir.z * 14; // a little ahead of the view
      near.pick.length = 0;
      for (let i = 0; i < lamps.length; i++) near.pick.push({ d: Math.hypot(lamps[i].bx - ax, lamps[i].bz - az), i });
      near.pick.sort((a, b) => a.d - b.d);
      const fade = lampLights.length >= 4 ? 62 : 36; // past this the next lamp would take the light: fade out before it
      lampLights.forEach((l, j) => {
        const p = near.pick[j];
        if (!p || n < 0.02) { l.intensity = 0; return; }
        const L = lamps[p.i];
        l.position.set(L.bx, L.by - 0.15, L.bz);
        l.intensity = LAMP_LIGHTS.intensity * n * (1 - THREE.MathUtils.smoothstep(p.d, fade * 0.6, fade));
      });
    }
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
      <primitive object={o.pines} />
      <primitive object={o.rock} />
      <primitive object={o.kicker} />
      <primitive object={o.candy} />
      <primitive object={o.poles} />
      <primitive object={o.bows} />
      <primitive object={o.gifts} />
      <primitive object={o.wires} />
      <primitive object={o.pools} />
      <primitive object={o.head} />
      <primitive object={o.bulbs} />
      <primitive object={o.halos} />
    </>
  );
}
