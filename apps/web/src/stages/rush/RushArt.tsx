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
import forestUrl from '../../../../../blender/exports/stage03/MP05_Forest.webp?url';
import forestLightUrl from '../../../../../blender/exports/stage03/MP05_Forest_Lights.webp?url';
import treesUrl from '../../../../../blender/exports/stage03/T03_Trees.webp?url';
import rockUrl from '../../../../../blender/exports/stage03/T03_Rock.webp?url';
import giftAtlasUrl from '../../../../../blender/exports/stage02/T02_StreetAtlas.webp?url';
import { Kit, kitLit } from './rushKit.ts';
import { localKart, rushTrack as track } from './rushClient.ts';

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

const DAY = { top: '#14204a', mid: '#3b4f8c', low: '#f0a46e', fog: '#4a5a8a' };
const NIGHT = { top: '#02040c', mid: '#07102a', low: '#18284f', fog: '#0d1631' };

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
        uNight: { value: 0 }, uTime: { value: 0 },
        dTop: { value: c(DAY.top) }, dMid: { value: c(DAY.mid) }, dLow: { value: c(DAY.low) },
        nTop: { value: c(NIGHT.top) }, nMid: { value: c(NIGHT.mid) }, nLow: { value: c(NIGHT.low) },
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float uNight, uTime; uniform vec3 dTop, dMid, dLow, nTop, nMid, nLow; varying vec3 vP;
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
          vec3 aur = mix(vec3(0.15, 0.95, 0.55), vec3(0.2, 0.6, 1.0), smoothstep(0.2, 0.55, h));
          col += (st * 0.9 + 0.0) * uNight + aur * curtain * 0.32 * uNight;
          gl_FragColor = vec4(col, 1.0);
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
    scene.fog = new THREE.Fog(DAY.fog, 110, quality === 'low' ? 420 : 650);
    scene.background = new THREE.Color(DAY.fog);
    gl.toneMappingExposure = 1.1;
    scene.add(parts.hemi, parts.moon, parts.warm);
    return () => {
      scene.fog = prevFog; scene.background = prevBg; gl.toneMappingExposure = prevExp;
      scene.remove(parts.hemi, parts.moon, parts.warm);
    };
  }, [scene, gl, quality, parts]);
  useEffect(() => () => { parts.dome.geometry.dispose(); parts.mat.dispose(); parts.hemi.dispose(); parts.moon.dispose(); parts.warm.dispose(); }, [parts]);
  const cD = useMemo(() => ({ fogD: new THREE.Color(DAY.fog), fogN: new THREE.Color(NIGHT.fog), hD: new THREE.Color('#b6c8f5'), hN: new THREE.Color('#6d84c9'), gD: new THREE.Color('#5f5878'), gN: new THREE.Color('#1a2140'), mD: new THREE.Color('#c8d6ff'), mN: new THREE.Color('#8fa6ff') }), []);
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
    const fog = scene.fog as THREE.Fog | null;
    if (fog) fog.color.copy(cD.fogD).lerp(cD.fogN, n);
    if (scene.background instanceof THREE.Color && fog) scene.background.copy(fog.color);
    // night stays readable: a cool moonlit fill, the warm sunset light goes out
    parts.hemi.intensity = 1.45 - 0.85 * n;
    parts.hemi.color.copy(cD.hD).lerp(cD.hN, n);
    parts.hemi.groundColor.copy(cD.gD).lerp(cD.gN, n);
    parts.moon.intensity = 1.25 - 0.8 * n;
    parts.moon.color.copy(cD.mD).lerp(cD.mN, n);
    parts.warm.intensity = 0.55 * (1 - n);
  });
  return <primitive object={parts.dome} />;
}

// ------------------------------------------------------------------------------------------------ matte layers
const MATTE: Record<string, { url: string; lights: string; radius: number; height: number; bottom: number; repeat: number; fogMix: number }> = {
  // the far ranges: one painting stretched twice round the course, its foot behind the forest band
  MP04_NorthPole: { url: mountainsUrl, lights: mountainsLightUrl, radius: 0, height: 420, bottom: -60, repeat: 2, fogMix: 0.35 },
  // the forest just outside the course
  MP05_Forest: { url: forestUrl, lights: forestLightUrl, radius: 0, height: 62, bottom: -4, repeat: 7, fogMix: 0.2 },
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
    const radii: Record<string, number> = { MP04_NorthPole: half + 420, MP05_Forest: half + 25 };
    let order = 0;
    for (const id of ['MP04_NorthPole', 'MP05_Forest']) {
      const L = MATTE[id];
      const tex = rushTexture(L.url, `matte layer ${id}`);
      tex.wrapT = THREE.ClampToEdgeWrapping;
      const lights = rushTexture(L.lights, `matte lights ${id}`);
      lights.wrapT = THREE.ClampToEdgeWrapping;
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
        uniforms: { map: { value: tex }, lights: { value: lights }, uTint: { value: new THREE.Color(DAY.fog) }, uMix: { value: L.fogMix }, uNight: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform sampler2D map, lights; uniform vec3 uTint; uniform float uMix, uNight; varying vec2 vUv;
          void main(){
            vec4 c = texture2D(map, vUv);
            if (c.a < 0.02) discard;
            vec3 col = c.rgb * mix(vec3(0.78, 0.8, 0.95), vec3(0.06, 0.08, 0.16), uNight); // evening light, then moonlight (linear: dark)
            col = mix(col, uTint, uMix * (1.0 - 0.4 * uNight));
            col += texture2D(lights, vUv).rgb * (0.25 + 1.3 * uNight);
            gl_FragColor = vec4(col, c.a);
            #include <colorspace_fragment>
          }`,
      });
      const radius = radii[id];
      const mesh = new THREE.Mesh(cylinder(radius, L.height, L.bottom, L.repeat), mat);
      mesh.position.set(cx, 0, cz);
      mesh.name = id;
      mesh.renderOrder = -9 + order++;
      mesh.frustumCulled = false;
      g.add(mesh);
    }
    rushArtStatus.matte = 2;
    return g;
  }, []);
  useEffect(() => () => {
    group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); const mt = m.material as THREE.ShaderMaterial; mt.uniforms.map.value.dispose(); mt.uniforms.lights.value.dispose(); mt.dispose(); } });
  }, [group]);
  const { scene } = useThree();
  useFrame(() => {
    const fog = scene.fog as THREE.Fog | null;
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
  gifts: Decals; bows: Kit; poles: Kit;
  rock: THREE.BufferGeometry;
  kicker: Kit;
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
    const pts = [[-w / 2, 0, u0, v0], [w / 2, 0, u1, v0], [w / 2, h, u1, v1], [-w / 2, 0, u0, v0], [w / 2, h, u1, v1], [-w / 2, h, u0, v1]];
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
 * The Canyon Cliff Jump's rock: the cliff faces under both edges of the chasm and the canyon walls beside the cliff
 * road, as subdivided strips with a noisy edge, textured with the painted rock (T03_Rock), metres in UV.
 */
function cliffRock(k: ArtBuild): void {
  const parts: THREE.BufferGeometry[] = [];
  const r = rng(0xc11ff);
  const quadStrip = (pts: { x: number; y0: number; y1: number; z: number; u: number }[]) => {
    const pos: number[] = [], uv: number[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const v = [[a.x, a.y0, a.z, a.u, a.y0], [b.x, b.y0, b.z, b.u, b.y0], [b.x, b.y1, b.z, b.u, b.y1], [a.x, a.y0, a.z, a.u, a.y0], [b.x, b.y1, b.z, b.u, b.y1], [a.x, a.y1, a.z, a.u, a.y1]];
      for (const [x, y, z, u, vv] of v) { pos.push(x, y, z); uv.push(u / 6, vv / 6); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    parts.push(g);
  };
  const cliff = track.gaps.find((g) => g.cliff);
  if (cliff) {
    // the two cliff faces: across the road (and well past its edges), from the deck down below the canyon floor
    for (const [s0, dir] of [[cliff.s0, 1], [cliff.s1, -1]] as const) {
      const p = sampleAt(track, s0);
      const pts: { x: number; y0: number; y1: number; z: number; u: number }[] = [];
      for (let o = -(p.half + 16); o <= p.half + 16 + 0.01; o += 2) {
        const jag = (r() - 0.5) * 1.4;
        const top = Math.abs(o) <= p.half + 0.3 ? p.y : p.y + (Math.abs(o) - p.half) * 0.35 + r() * 1.5;
        pts.push({ x: p.x + p.lx * o + p.tx * jag * dir * 0.6, y0: -2, y1: top, z: p.z + p.lz * o + p.tz * jag * dir * 0.6, u: o });
      }
      quadStrip(pts);
    }
  }
  // canyon walls either side of the cliff jump (set back from the road, broken and uneven)
  const b = track.sections[2];
  const w0 = cliff ? cliff.s0 - 36 : b.from + 16, w1 = cliff ? cliff.s1 + 30 : b.to - 8;
  for (const side of [1, -1]) {
    let pts: { x: number; y0: number; y1: number; z: number; u: number }[] = [];
    for (let s = w0; s < w1; s += 4) {
      const p = sampleAt(track, s);
      const off = side * (p.half + 17 + Math.sin(s * 0.07) * 3 + r() * 2);
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (!clearOfRoad(x, z, 12)) { if (pts.length > 1) quadStrip(pts); pts = []; continue; }
      const fade = Math.min(1, (s - w0) / 14, (w1 - s) / 14); // the walls rise out of the snow at both ends
      pts.push({ x, y0: -2, y1: (Math.max(p.y, 4) + 2 + Math.sin(s * 0.13) * 2 + r() * 2.5) * fade, z, u: s });
    }
    if (pts.length > 1) quadStrip(pts);
  }
  k.rock = parts.length ? mergeGeometries(parts)! : new THREE.BufferGeometry();
  for (const g of parts) g.dispose();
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
    k.kicker.add('box', Math.floor(s) % 2 ? '#e8364a' : '#fff8f0', p.x, p.y + lift / 2, p.z, w, Math.max(0.1, lift), 1.02, p.yaw);
    for (const side of [1, -1]) k.kicker.add('box', '#ffd43b', p.x + p.lx * side * (p.half - 0.1), p.y + lift + 0.25, p.z + p.lz * side * (p.half - 0.1), 0.2, 0.5, 1.02, p.yaw);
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

let built: { key: string; b: ArtBuild } | null = null;
function build(low: boolean): ArtBuild {
  const key = low ? 'low' : 'full';
  if (built && built.key === key) return built.b;
  rushArtStatus.trees = 0; rushArtStatus.gifts = 0;
  const k: ArtBuild = { trees: new THREE.BufferGeometry(), bulbs: new Dots(), halos: new Dots(), wires: [], pools: [], gifts: new Decals(), bows: new Kit(), poles: new Kit({ ao: true }), rock: new THREE.BufferGeometry(), kicker: new Kit({ ao: true }) };
  const r = rng(0x7ee5);
  const [pz, m, b, c, lk, pu, f] = track.sections.map((x) => x.from);

  // ---- trees: three bands beside the road (none in the market streets, on the bridge deck or inside the factory)
  const trees: THREE.BufferGeometry[] = [];
  const sprite = ['pine', 'spruce', 'fir'];
  const decorated: { x: number; y: number; z: number; h: number }[] = [];
  for (let s = 4; s < track.length - 4; s += low ? 7 : 4.5) {
    const p = sampleAt(track, s);
    if (p.sec === 1 || p.sec === 6) continue;
    if (p.sec === 2 && p.y > 2) continue; // the canyon walls stand there
    for (const side of [1, -1]) {
      if (r() < 0.35) continue;
      const near = r() < 0.4;
      const off = side * (p.half + (near ? 3 + r() * 5 : 9 + r() * 22));
      const x = p.x + p.lx * off + (r() - 0.5) * 3, z = p.z + p.lz * off + (r() - 0.5) * 3;
      if (!clearOfRoad(x, z, 2.2)) continue;
      const h = 6 + r() * 7;
      const deco = near && (p.sec === 0 || p.sec === 4 || p.sec === 5) && r() < 0.2;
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
    k.halos.add(p.x + p.lx * side * (p.half + 0.6), p.y + 4.2, p.z + p.lz * side * (p.half + 0.6), '#ffe0a0', 2.4);
  }
  void b; void c; void lk; void pu; void f; void m;
  cliffRock(k);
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
    const rockTex = rushTexture(rockUrl, 'cliff rock');
    const rock = new THREE.Mesh(k.rock, new THREE.MeshStandardMaterial({ map: rockTex, roughness: 0.95, side: THREE.DoubleSide, color: '#ffffff', emissiveMap: rockTex, emissive: '#ffffff', emissiveIntensity: 0.22 }));
    rock.name = 'RUSH_CLIFF_ROCK';
    const kicker = k.kicker.build('RUSH_CLIFF_KICKER', kitLit());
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
    return { trees, rock, kicker, poles, bows, gifts, bulbs, halos, wires, pools, head, textures: [treeTex, rockTex, giftTex, poolTex] };
  }, [k]);
  useEffect(() => () => {
    for (const m of [o.trees, o.rock, o.kicker, o.poles, o.bows, o.gifts, o.bulbs, o.halos, o.wires, o.pools, o.head]) (m.material as THREE.Material).dispose();
    for (const m of [o.kicker, o.poles, o.bows, o.wires, o.pools, o.head]) m.geometry.dispose();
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
    (o.trees.material as THREE.MeshBasicMaterial).color.setRGB(0.86 - 0.5 * n, 0.9 - 0.48 * n, 1 - 0.38 * n);
    (o.rock.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.22 * (1 - 0.8 * n);
    const bm = o.bulbs.material as THREE.ShaderMaterial, hm = o.halos.material as THREE.ShaderMaterial;
    bm.uniforms.uScale.value = scale; hm.uniforms.uScale.value = scale;
    bm.uniforms.uMax.value = POINT_MAX[tier].bulb * dpr; hm.uniforms.uMax.value = POINT_MAX[tier].halo * dpr;
    hm.uniforms.uAlpha.value = 0.28 + 0.5 * n; // the glows carry the night
    (o.pools.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.5 * n;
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
