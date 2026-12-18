// Stage 01 puddles as real standing water (decision 084; owner, 17 Dec 2026: "add more realistic feels like the
// waters you did on stage 2 and apply it on stage 1", with a screenshot of the flat, hard-edged puddle polygons).
//
// Like Stage 02's wet street, the water now lives in the ground's own material instead of on separate flat
// polygons. The approved environment's MAT_Puddle triangles are rasterised once into a soft mask over the yard
// (8 px per metre, blurred). The yard asphalt and the lane paint read it per pixel:
//   - organic shorelines: the mask's edge is broken up by world-space noise, so no puddle is a polygon any more;
//   - a damp rim: darker, glossier asphalt a little way out from every puddle, as water soaks the ground around it;
//   - the water itself: dark, near-mirror, flat, with a faint wind ripple, reflecting the sky environment (Medium
//     and High), the horizon fog at grazing angles, and every floodlight as a rippling streak (computed per pixel
//     from the lamps' positions, so it stays inside the water and costs no extra draw call or pass);
//   - lane lines under water darken and gloss with it.
// The approved GLB is unchanged: the puddle polygons are only hidden. The splash grid follows the same mask.
import * as THREE from 'three';
import lighting from '../../../../../blender/exports/STAGE_01_LIGHTING.json';
import { setWetArea } from '../../game/groundFx.ts';
import { FOG } from './fog.ts';

/** Mask area (game metres): the fenced yard and its edges, where every puddle lies. */
const RECT = { minX: -44, maxX: 44, minZ: -156, maxZ: 18 };
const PX_PER_M = 8;

export const waterStatus = { puddles: 0, maskSize: '', lamps: 0, materials: [] as string[] };

/** Shared per-frame uniforms (one object, every water material points at it). */
const shared = {
  uPudTime: { value: 0 },
  uPudLamps: { value: [] as THREE.Vector3[] },
  uPudLampCol: { value: [] as THREE.Vector3[] },
};
/**
 * Floodlight reflections per pixel (owner, 17 Dec 2026: "lessen the details of the water from 100% to 70%"): the 4
 * floodlights nearest the camera, re-picked every frame, instead of all 10. The far ones sit deep in the fog, so
 * their streaks were barely visible but every wet pixel paid for them.
 */
const MAX_LAMPS = 4;
let allLamps: THREE.Vector3[] = [];

let maskTex: THREE.DataTexture | null = null;
let field: Float32Array | null = null;
let fieldW = 0, fieldH = 0;

/** Builds the soft puddle mask from the puddle meshes (world space). Returns the number of puddles. */
export function buildPuddleMask(meshes: THREE.Mesh[]): THREE.DataTexture {
  const w = Math.round((RECT.maxX - RECT.minX) * PX_PER_M), h = Math.round((RECT.maxZ - RECT.minZ) * PX_PER_M);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff';
  const v = new THREE.Vector3();
  let puddles = 0;
  for (const m of meshes) {
    m.updateWorldMatrix(true, false);
    const pos = m.geometry.getAttribute('position');
    const idx = m.geometry.index;
    const n = idx ? idx.count : pos.count;
    // one path per triangle, grown 12 % around the puddle's centre so the blurred shore lands near the old edge
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld); pts.push([v.x, v.z]); }
    // islands: each puddle is a separate fan; group triangles by shared vertices (cheap: by centroid proximity)
    const tris: [number, number][][] = [];
    for (let i = 0; i + 2 < pts.length; i += 3) tris.push([pts[i], pts[i + 1], pts[i + 2]]);
    const islands: { cx: number; cz: number; n: number; tris: [number, number][][] }[] = [];
    for (const t of tris) {
      const cx = (t[0][0] + t[1][0] + t[2][0]) / 3, cz = (t[0][1] + t[1][1] + t[2][1]) / 3;
      let isl = islands.find((s) => Math.hypot(s.cx / s.n - cx, s.cz / s.n - cz) < 4.5);
      if (!isl) { isl = { cx: 0, cz: 0, n: 0, tris: [] }; islands.push(isl); }
      isl.cx += cx; isl.cz += cz; isl.n++; isl.tris.push(t);
    }
    for (const s of islands) {
      const ox = s.cx / s.n, oz = s.cz / s.n;
      g.beginPath();
      for (const t of s.tris) {
        t.forEach(([x, z], k) => {
          const px = (ox + (x - ox) * 1.12 - RECT.minX) * PX_PER_M, pz = (oz + (z - oz) * 1.12 - RECT.minZ) * PX_PER_M;
          if (k === 0) g.moveTo(px, pz); else g.lineTo(px, pz);
        });
        g.closePath();
      }
      g.fill();
    }
    puddles += islands.length;
  }
  // separable box blur (3 passes ~ gaussian, radius 5 px = 0.6 m): a soft field the shader cuts with noise
  const src = g.getImageData(0, 0, w, h).data;
  let a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) a[i] = src[i * 4] / 255;
  const R = 5, inv = 1 / (2 * R + 1);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) { // horizontal
      let acc = 0; const row = y * w;
      for (let x = -R; x <= R; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = acc * inv;
        acc += a[row + Math.min(w - 1, x + R + 1)] - a[row + Math.max(0, x - R)];
      }
    }
    for (let x = 0; x < w; x++) { // vertical
      let acc = 0;
      for (let y = -R; y <= R; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc * inv;
        acc += b[Math.min(h - 1, y + R + 1) * w + x] - b[Math.max(0, y - R) * w + x];
      }
    }
  }
  field = a; fieldW = w; fieldH = h;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) data[i] = Math.round(Math.min(1, a[i]) * 255);
  b = new Float32Array(0);
  maskTex?.dispose();
  const t = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 4; t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  maskTex = t;
  waterStatus.puddles = puddles;
  waterStatus.maskSize = `${w}x${h}`;
  return t;
}

/** The splash grid (footsteps splash where the shader draws water). Returns the wet cell count. */
export function puddleSplashGrid(): number {
  const f = field;
  if (!f) return 0;
  return setWetArea(RECT.minX, RECT.minZ, RECT.maxX, RECT.maxZ, (x, z) => {
    const px = Math.floor((x - RECT.minX) * PX_PER_M), pz = Math.floor((z - RECT.minZ) * PX_PER_M);
    return px >= 0 && pz >= 0 && px < fieldW && pz < fieldH && f[pz * fieldW + px] > 0.5;
  });
}

/** Floodlight heads (and their colour) mirrored in the water: from the approved lighting file. */
function lampsFromLighting(): void {
  const floods = lighting.lights.filter((l) => l.id.startsWith('LGT_STG01_Flood_'));
  const amber = new THREE.Color('#ffc98a');
  allLamps = floods.map((l) => new THREE.Vector3(...(l.position as [number, number, number])));
  shared.uPudLamps.value = [];
  shared.uPudLampCol.value = [];
  for (let i = 0; i < MAX_LAMPS; i++) {
    shared.uPudLamps.value.push(new THREE.Vector3(0, -100, 0));
    shared.uPudLampCol.value.push(i < floods.length ? new THREE.Vector3(amber.r, amber.g, amber.b).multiplyScalar(1.6) : new THREE.Vector3());
  }
  waterStatus.lamps = Math.min(MAX_LAMPS, floods.length);
}

const near: number[] = [];
/** Advances the ripples and re-picks the floodlights mirrored in the water (call once per frame). */
export function tickWater(t: number, camera?: THREE.Vector3): void {
  shared.uPudTime.value = t;
  if (!camera || !allLamps.length) return;
  near.length = 0;
  for (let i = 0; i < allLamps.length; i++) near.push(i);
  near.sort((a, b) => allLamps[a].distanceToSquared(camera) - allLamps[b].distanceToSquared(camera));
  for (let i = 0; i < MAX_LAMPS && i < near.length; i++) shared.uPudLamps.value[i].copy(allLamps[near[i]]);
}

/**
 * Standing-water shading for a ground material (the yard asphalt and the lane paint). `paint` lines keep a
 * little more of their brightness under the water, so the lanes still read.
 */
export function withPuddles(m: THREE.MeshStandardMaterial, paint = false): THREE.MeshStandardMaterial {
  if (!shared.uPudLamps.value.length) lampsFromLighting();
  if (m.userData.puddles) return m;
  m.userData.puddles = true;
  waterStatus.materials.push(m.name);
  const horizon = FOG.color.clone().multiplyScalar(1.7);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.uPud = { value: maskTex };
    sh.uniforms.uPudRect = { value: new THREE.Vector4(RECT.minX, RECT.minZ, 1 / (RECT.maxX - RECT.minX), 1 / (RECT.maxZ - RECT.minZ)) };
    sh.uniforms.uPudHorizon = { value: horizon };
    Object.assign(sh.uniforms, shared);
    sh.vertexShader = 'varying vec3 vPudP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vPudP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = `varying vec3 vPudP;
uniform sampler2D uPud; uniform vec4 uPudRect; uniform vec3 uPudHorizon; uniform float uPudTime;
uniform vec3 uPudLamps[${MAX_LAMPS}]; uniform vec3 uPudLampCol[${MAX_LAMPS}];
float pdHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float pdNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(pdHash(i), pdHash(i + vec2(1.0, 0.0)), f.x), mix(pdHash(i + vec2(0.0, 1.0)), pdHash(i + vec2(1.0, 1.0)), f.x), f.y); }
` + sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      vec2 pdUV = (vPudP.xz - uPudRect.xy) * uPudRect.zw;
      float pdM = texture2D(uPud, pdUV).r;
      // final pass (18 Dec 2026): the shoreline noise only where a puddle is near (most of the yard is dry); away
      // from them the damp rim is under 10 % anyway, so dry ground skips both noise reads
      float pdN = 0.5;
      if (pdM > 0.02) pdN = pdNoise(vPudP.xz * 1.6) * 0.62 + pdNoise(vPudP.xz * 5.1 + 7.3) * 0.38;
      float pdWater = smoothstep(0.47, 0.53, pdM + (pdN - 0.5) * 0.34);
      float pdDamp = smoothstep(0.06, 0.45, pdM + (pdN - 0.5) * 0.3);
      roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.55, pdDamp);
      roughnessFactor = mix(roughnessFactor, 0.04, pdWater);
      diffuseColor.rgb *= mix(1.0, 0.62, pdDamp);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * ${paint ? '0.2' : '0.16'} + vec3(0.004, 0.006, 0.008), pdWater);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      // water is flat: the asphalt's bumps drown, a faint wind ripple moves across the surface (one noise octave,
      // computed on water pixels only: the 70 % water detail of 17 Dec 2026)
      vec3 pdNw = vec3(0.0, 1.0, 0.0);
      if (pdWater > 0.002) {
        vec2 pdQ = vPudP.xz * 2.2 + vec2(uPudTime * 0.35, uPudTime * 0.21);
        float pdE = 0.08;
        float pdH0 = pdNoise(pdQ);
        float pdGx = (pdNoise(pdQ + vec2(pdE, 0.0)) - pdH0) / pdE;
        float pdGz = (pdNoise(pdQ + vec2(0.0, pdE)) - pdH0) / pdE;
        pdNw = normalize(vec3(-pdGx * 0.04, 1.0, -pdGz * 0.04));
        normal = normalize(mix(normal, normalize((viewMatrix * vec4(pdNw, 0.0)).xyz), pdWater));
      }`)
      .replace('#include <opaque_fragment>', `
      if (pdWater > 0.002) {
        vec3 pdV = normalize(cameraPosition - vPudP);
        vec3 pdR = reflect(-pdV, pdNw);
        float pdF = 0.02 + 0.98 * pow(1.0 - clamp(dot(pdV, pdNw), 0.0, 1.0), 5.0);
        vec3 pdAcc = uPudHorizon * pdF * 0.55; // the misty horizon at grazing angles (all tiers, no env map needed)
        for (int i = 0; i < ${MAX_LAMPS}; i++) {
          vec3 pdL = uPudLamps[i] - vPudP;
          float pdS = max(dot(pdR, normalize(pdL)), 0.0);
          float pdP = pow(pdS, 420.0); // the sharp streak is the broad glow to the 4.3rd power (one pow instead of two)
          pdAcc += uPudLampCol[i] * (pdP * pdP * pdP * pdP * 2.2 + pdP * 0.07) * (0.35 + pdF);
        }
        outgoingLight += pdAcc * pdWater;
      }
      #include <opaque_fragment>`);
  };
  const key = m.customProgramCacheKey?.() ?? '';
  m.customProgramCacheKey = () => `${key}-puddles3-${paint ? 'paint' : 'ground'}`;
  m.needsUpdate = true;
  return m;
}

export function disposeWater(): void {
  maskTex?.dispose(); maskTex = null; field = null;
  waterStatus.materials = [];
}
