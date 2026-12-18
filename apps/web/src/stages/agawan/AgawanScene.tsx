// Stage 02 · AGAWAN BASE scene module: a Philippine Christmas street at night (handoff pack 05 and the three
// reference photos), built in code from the same layout the server simulates (packages/shared/src/agawan/layout.ts),
// so what you see is exactly what collides. Team colours come from the room (dealt per match, decision 047). See streetKit.ts for how the
// street is put together in a handful of draw calls.
import { setShadowLights } from '../../game/shadowLights.ts';
import { useFrame, useThree } from '@react-three/fiber';
import { CONTESTANT_RIM } from '../../game/contestant';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AGAWAN, TEAM_SLOTS, getStage, type TeamSlot } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { useQuality } from '../../game/quality.ts';
import { buildStreet, insideSolid, starGeometry, withBakedLight, type StreetBuild } from './streetKit.ts';
import { colorOf, useTeamColors, type TeamColors } from '../../game/teamColors.ts';
import art from '../../../../../blender/exports/stage02/STAGE_02_ART.json';
import mountainsUrl from '../../../../../blender/exports/stage01/matte/MP02_FarLandscape.webp?url';
import forestUrl from '../../../../../blender/exports/stage01/matte/MP03_ForestSilhouettes.webp?url';
import stage01Matte from '../../../../../blender/exports/stage01/matte/STAGE_01_MATTE_LAYERS.json';
import atlasUrl from '../../../../../blender/exports/stage02/T02_StreetAtlas.webp?url';
import roadUrl from '../../../../../blender/exports/stage02/T02_ConcreteRoad.webp?url';
import yardUrl from '../../../../../blender/exports/stage02/T02_CementYard.webp?url';
import mosaicUrl from '../../../../../blender/exports/stage02/T02_PlazaMosaic.webp?url';
import wetUrl from '../../../../../blender/exports/stage02/T02_WetMask.webp?url';
import detailUrl from '../../../../../blender/exports/stage02/T02_SurfaceDetail.webp?url';
import jeepUrl from '../../../../../blender/exports/stage02/T02_Jeepney.webp?url';
import { clearWet, setWetArea } from '../../game/groundFx.ts';
import { FOG as STAGE01_FOG } from '../stage01/fog.ts';
import { withStreetDirt } from './streetDirt.ts';
import { withWeathering } from '../../game/weathering.ts';

const def = getStage(AGAWAN.id);
const layout = def.agawan!.layout;

/** Load status for tests and the HUD's loading screen (everything is built in code: nothing to download). */
export const agawanAssets = {
  environment: 'ready' as const,
  watcher: 'ready' as const,
  problems: [] as string[],
  walls: layout.walls.length,
  drawCalls: 0,
  parts: { solid: 0, glow: 0, decals: 0, lit: 0, bulbs: 0, halos: 0, wires: 0, pools: 0, wet: 0, poles: 0, reflections: 0 },
  /** Vertices in the street meshes of the current mount (tests: a stage switch must not leave them empty). */
  verts: { solid: 0, glow: 0, decals: 0 },
  /** Decision 055: ground cells that splash underfoot (from the wet mask). */
  wetCells: 0,
  /** Painted background layers drawn (decision 050). */
  matte: 0,
  /** How many times the street has mounted since the page loaded. */
  mounts: 0,
};

/**
 * Decision 057 (owner, 3 Dec 2026: "add the fog effect in stage 2, exactly the same as stage 1 ... so users cannot see
 * right away the opponents"; "thrilling, mysterious yet Christmas vibes"). Stage 01's mist colour and the same
 * exponential-squared fog, made denser for the smaller street: about 10 % at 10 m, 37 % at 20 m, 64 % at 30 m and
 * 84 % at 40 m, so a rival two blocks away is only a shape in the mist until they come close. The Christmas lights
 * fade less than the houses (as Stage 01's floodlights do), so they glow through it.
 */
const FOG = { color: '#' + STAGE01_FOG.color.clone().multiplyScalar(0.72).getHexString(), density: 0.038 }; // decision 079: 0.032 -> 0.038 (bases harder to read from afar). Stage 01's mist hue, a shade darker for the lamp-lit street
/** Largest bulb and glow sprite, in CSS pixels, per tier (performance pass, 26 Nov 2026). */
export const POINT_MAX = { high: { bulb: 48, halo: 112 }, medium: { bulb: 40, halo: 84 }, low: { bulb: 32, halo: 60 } } as const;

let cached: { key: string; k: StreetBuild } | null = null;
function street(colors: TeamColors): StreetBuild {
  // Team colours are baked into the merged street mesh (arches, pen posts), so a new colour deal rebuilds it once.
  const key = TEAM_SLOTS.map((t) => colors[t]).join(',');
  if (!cached || cached.key !== key) cached = { key, k: buildStreet({ colors }) };
  return cached.k;
}

const loader = new THREE.TextureLoader();
function texture(url: string, label: string, repeat?: number[]): THREE.Texture {
  const t = loader.load(url, undefined, undefined, () => agawanAssets.problems.push(`${label} failed to load`));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

// ---- Wet street (decision 055, owner 2 Dec 2026: "a wet surface similar to stage 1"). One tileable mask
// (T02_WetMask, 16 m per tile, from tools/stage02/generate_street_art.py) says where the ground is damp or under
// standing water. Every ground material reads it for its gloss and darkening, the light reflections read it for
// their strength, and the footstep splashes read it on the CPU, so all three agree. No extra lights or passes.
const WET_TILE = art.ground.T02_WetMask.repeat[0];
let wetTex: THREE.Texture | null = null;
function wetMask(): THREE.Texture {
  if (wetTex) return wetTex;
  const t = loader.load(wetUrl, (tx) => wetGrid(tx.image as CanvasImageSource & { width: number; height: number }), undefined, () => agawanAssets.problems.push('wet mask failed to load'));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  wetTex = t;
  return t;
}
/** Standing water (mask > 0.55) on open ground becomes the splash grid for footsteps. */
let wetPixels: { w: number; h: number; d: Uint8ClampedArray } | null = null;
function wetGrid(img?: CanvasImageSource & { width: number; height: number }): void {
  if (img && !wetPixels) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    g.drawImage(img, 0, 0);
    wetPixels = { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data };
  }
  const px = wetPixels;
  if (!px || !mountedStreets) return;
  const B = layout.bounds;
  const frac = (v: number) => v - Math.floor(v);
  // UV = world xz / tile; the texture is flipped on upload, so v = 0 is the image's bottom row.
  const at = (x: number, z: number) => px.d[(Math.min(px.h - 1, Math.floor((1 - frac(z / WET_TILE)) * px.h)) * px.w + Math.min(px.w - 1, Math.floor(frac(x / WET_TILE) * px.w))) * 4] / 255;
  agawanAssets.wetCells = setWetArea(B.minX, B.minZ, B.maxX, B.maxZ, (x, z) => at(x, z) > 0.55 && !insideSolid(x, z, 0.2));
}
let mountedStreets = 0;

/** Wet-ground shading for a standard material: gloss and darkening from the mask (base = dampness everywhere). */
function withWet(m: THREE.MeshStandardMaterial, base: number, gloss = 1): THREE.MeshStandardMaterial {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.uWet = { value: wetMask() };
    sh.uniforms.uWetTile = { value: 1 / WET_TILE };
    sh.vertexShader = 'varying vec2 vWetP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vWetP = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = 'uniform sampler2D uWet; uniform float uWetTile; varying vec2 vWetP;\n' + sh.fragmentShader.replace('#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      float wetK = clamp(${base.toFixed(3)} + texture2D(uWet, vWetP * uWetTile).r * ${(1 - base).toFixed(3)}, 0.0, 1.0) * ${gloss.toFixed(3)};
      roughnessFactor = mix(roughnessFactor, 0.07, wetK);
      diffuseColor.rgb *= mix(1.0, 0.5, wetK);`);
  };
  const key = m.customProgramCacheKey?.() ?? '';
  m.customProgramCacheKey = () => `${key}-wet-${base}-${gloss}`;
  return m;
}

// ---- Surface detail (decision 079, owner 17 Dec 2026: the textures on the houses "and every part of the map ... looks
// low quality, stretched"). One seamless 512 px tile (tools/stage02/generate_surface_detail.py: normal in RGB, albedo
// detail in A) is box-mapped in world space onto every surface that uses this, 1.6 m per tile (320 px per metre),
// with a second, 3.3x larger sample of the albedo to break up the repeat. Nothing is stretched, the walls get
// cement-render grain, trowel marks, cracks and chips that catch the lamp light, and it costs two texture reads.
const DETAIL_TILE = 1.6;
let detailTex: THREE.Texture | null = null;
function detailMap(): THREE.Texture {
  if (detailTex) return detailTex;
  const t = loader.load(detailUrl, undefined, undefined, () => agawanAssets.problems.push('surface detail failed to load'));
  t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  detailTex = t;
  return t;
}
function withSurfaceDetail(m: THREE.MeshStandardMaterial, albedo = 1, bump = 1, tile = DETAIL_TILE): THREE.MeshStandardMaterial {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.uSd = { value: detailMap() };
    sh.vertexShader = 'varying vec3 vSdP; varying vec3 vSdN;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n  vSdP = (modelMatrix * vec4(transformed, 1.0)).xyz; vSdN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = 'uniform sampler2D uSd; varying vec3 vSdP; varying vec3 vSdN;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec3 sdN = normalize(vSdN), sdA = abs(sdN), sdT, sdB;
      vec2 sdUV;
      if (sdA.y > sdA.x && sdA.y > sdA.z) { sdUV = vec2(vSdP.x, -vSdP.z); sdT = vec3(1.0, 0.0, 0.0); sdB = vec3(0.0, 0.0, -1.0); }
      else if (sdA.x > sdA.z) { float sg = sign(sdN.x); sdUV = vec2(-vSdP.z * sg, vSdP.y); sdT = vec3(0.0, 0.0, -sg); sdB = vec3(0.0, 1.0, 0.0); }
      else { float sg = sign(sdN.z); sdUV = vec2(vSdP.x * sg, vSdP.y); sdT = vec3(sg, 0.0, 0.0); sdB = vec3(0.0, 1.0, 0.0); }
      vec4 sdS = texture2D(uSd, sdUV * ${(1 / tile).toFixed(4)});
      float sdBig = texture2D(uSd, sdUV * ${(1 / (tile * 3.3)).toFixed(4)} + vec2(0.37, 0.61)).a;
      diffuseColor.rgb *= clamp(1.0 + ((sdS.a - 0.5) * 1.3 + (sdBig - 0.5) * 0.7) * ${albedo.toFixed(3)}, 0.4, 1.6);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec3 tn = sdS.xyz * 2.0 - 1.0; tn.xy *= ${bump.toFixed(3)};
        vec3 nW = normalize(sdT * tn.x + sdB * tn.y + sdN * tn.z);
        vec3 nV = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        normal = faceDirection * nV;
      }`);
  };
  const key = m.customProgramCacheKey?.() ?? '';
  m.customProgramCacheKey = () => `${key}-sd-${albedo}-${bump}-${tile}`;
  return m;
}

/**
 * Decision 057 ("improve details, textures"): weathering on the street's solid mesh, computed in the shader from world
 * position (no texture, no extra draw call). Rising damp darkens the foot of every wall, uneven grime blotches and
 * vertical rain streaks break up the flat paint, so the houses look lived-in and a little mysterious in the mist.
 */
function withGrime(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.vertexShader = 'varying vec3 vGrimeP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGrimeP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = `varying vec3 vGrimeP;
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y); }
` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 hp = vec2(vGrimeP.x + vGrimeP.z, vGrimeP.y);
        float blotch = gNoise(hp * 0.7) * 0.6 + gNoise(hp * 2.3) * 0.4;
        float streak = gNoise(vec2((vGrimeP.x + vGrimeP.z) * 3.1, vGrimeP.y * 0.25));
        float damp = 1.0 - smoothstep(0.0, 1.1 + gNoise(hp * 1.3) * 0.6, vGrimeP.y);
        float g = damp * 0.38 + smoothstep(0.55, 0.95, blotch) * 0.16 + smoothstep(0.7, 1.0, streak) * 0.12;
        diffuseColor.rgb *= 1.0 - g;
      }`);
  };
  const key = m.customProgramCacheKey?.() ?? '';
  m.customProgramCacheKey = () => `${key}-grime`;
  return m;
}

/**
 * Reflections of the street's lights in the wet ground: every glow mirrored under the ground plane, drawn as a
 * vertical streak where the eye ray meets the ground, and depth-tested there (so contestants, houses and props in
 * front hide it). Strength follows the wet mask. One draw call of additive sprites.
 */
function reflectionMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 400 }, uMax: { value: 140 }, uDensity: { value: FOG.density }, uAlpha: { value: 0.55 }, uWet: { value: wetMask() }, uWetTile: { value: 1 / WET_TILE } },
    vertexShader: /* glsl */ `
      attribute float size; varying vec3 vColor; varying float vFog; varying vec2 vXZ; uniform float uScale, uMax, uDensity;
      void main() {
        vColor = color;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        vec4 clip = projectionMatrix * mv;
        // where the eye ray to the mirrored light crosses the ground (lifted 2 cm so it wins against the ground)
        float t = (cameraPosition.y - 0.02) / max(cameraPosition.y - wp.y, 1e-3);
        vec3 g = cameraPosition + (wp.xyz - cameraPosition) * t;
        vXZ = g.xz;
        vec4 gc = projectionMatrix * viewMatrix * vec4(g, 1.0);
        clip.z = gc.z / gc.w * clip.w;
        gl_Position = clip;
        gl_PointSize = clamp(size * uScale / -mv.z, 2.0, uMax);
        vFog = 1.0 - exp(-pow(uDensity * -mv.z, 2.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uWet; uniform float uWetTile, uAlpha; varying vec3 vColor; varying float vFog; varying vec2 vXZ;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float d = length(p * vec2(2.8, 1.0));
        if (d > 1.0) discard;
        float wet = 0.3 + texture2D(uWet, vXZ * uWetTile).r * 0.7;
        float a = pow(1.0 - d, 1.7) * uAlpha * wet * (1.0 - vFog * 0.9);
        gl_FragColor = vec4(vColor * a, a);
      }`,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Soft round sprites with per-point size (bulbs and glows), faded by the scene fog. */
function pointsMaterial(halo: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 400 }, uMax: { value: 140 }, uDensity: { value: FOG.density }, uAlpha: { value: halo ? 0.42 : 1 } },
    vertexShader: /* glsl */ `
      attribute float size; varying vec3 vColor; varying float vFog; uniform float uScale, uMax, uDensity;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * uScale / -mv.z, 1.5, uMax);
        vFog = 1.0 - exp(-pow(uDensity * -mv.z, 2.0));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor; varying float vFog; uniform float uAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        ${halo ? 'float a = pow(1.0 - d, 2.2) * uAlpha;' : 'float a = smoothstep(1.0, 0.35, d); vec3 core = mix(vColor, vec3(1.0), smoothstep(0.5, 0.0, d) * 0.6);'}
        a *= 1.0 - vFog * ${halo ? '0.62' : '0.55'}; // lights glow through the mist (decision 057)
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

/** The whole street: merged solids, merged self-lit surfaces, bulbs, glows, wires and warm light pools. */
function Street({ colors }: { colors: TeamColors }) {
  const tier = useQuality();
  const { size, camera, gl } = useThree();
  const k = street(colors);
  // Decision 098: the street lamps, windows and parols above the warm pools throw the contestants' shadows (a bigger
  // pool hangs from a higher lamp); see game/shadowLights.ts
  useEffect(() => {
    setShadowLights(k.pools.map((p) => ({ x: p.x, y: 2.4 + p.r * 0.75, z: p.z, reach: p.r * 1.5, power: 1, sharp: 4 })));
    return () => setShadowLights([]);
  }, [k]);
  const objs = useMemo(() => {
    // Atlas details (decision 050): one texture for every capiz window, grille, door, tin roof, sign and gift wrap.
    const atlas = texture(atlasUrl, 'street atlas');
    const decals = new THREE.Mesh(k.decals.build(), withWeathering(withSurfaceDetail(withBakedLight(new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: 0.85, metalness: 0.04, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }), 1.45), 0.6, 0.7), { desat: 0.42, dim: 0.8, grime: 0.85, damp: 0.9 }));
    decals.name = 'S02A_STREET_DETAILS';
    const lit = new THREE.Mesh(k.lit.build(), new THREE.MeshBasicMaterial({ map: atlas, vertexColors: true, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
    lit.name = 'S02A_STREET_LIT_DETAILS';
    const solid = new THREE.Mesh(k.solid.build(), withWeathering(withGrime(withSurfaceDetail(withBakedLight(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04 }), 1.45))), { desat: 0.38, dim: 0.84, grime: 0.9, damp: 0.9 }) /* decision 059 */);
    solid.name = 'S02A_STREET_SOLID';
    // Decision 079: the jeepneys' painted livery (one texture, one draw call for every jeepney)
    const jeepTex = texture(jeepUrl, 'jeepney livery'); jeepTex.anisotropy = 8;
    const jeep = new THREE.Mesh(k.jeep.build(), withWeathering(withSurfaceDetail(withBakedLight(new THREE.MeshStandardMaterial({ map: jeepTex, vertexColors: true, roughness: 0.42, metalness: 0.28, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }), 1.45), 0.25, 0.35), { desat: 0.15, dim: 0.92, grime: 0.45, damp: 0.7 }));
    jeep.name = 'S02A_JEEPNEY_LIVERY';
    const wet = new THREE.Mesh(k.wet.build(), withWet(withBakedLight(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.1 }), 1.2), 0.85));
    wet.name = 'S02A_GUTTERS';
    const glow = new THREE.Mesh(k.glow.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    glow.name = 'S02A_STREET_GLOW';
    const bulbs = new THREE.Points(k.bulbs.build(), pointsMaterial(false));
    bulbs.name = 'S02A_STRING_LIGHTS';
    const halos = new THREE.Points(k.halos.build(), pointsMaterial(true));
    halos.name = 'S02A_GLOWS';
    halos.renderOrder = 2;
    // reflections: every glow above knee height, mirrored under the ground, a bit larger (they spread on the wet)
    const rp: number[] = [], rc: number[] = [], rs: number[] = [];
    const hp = k.halos.pos, hc = k.halos.col, hs = k.halos.size;
    for (let i = 0; i < hs.length; i++) {
      if (hp[i * 3 + 1] < 0.6) continue;
      rp.push(hp[i * 3], -hp[i * 3 + 1], hp[i * 3 + 2]); rc.push(hc[i * 3], hc[i * 3 + 1], hc[i * 3 + 2]); rs.push(hs[i] * 1.5);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    rg.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3));
    rg.setAttribute('size', new THREE.Float32BufferAttribute(rs, 1));
    rg.computeBoundingSphere();
    const reflections = new THREE.Points(rg, reflectionMaterial());
    reflections.name = 'S02A_WET_REFLECTIONS';
    reflections.frustumCulled = false; // drawn where the ground is, not where the mirrored points are
    reflections.renderOrder = 1;
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(k.wires, 3));
    const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: '#16141b', transparent: true, opacity: 0.92 }));
    wires.name = 'S02A_WIRES';
    const tex = radialTexture();
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.62, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), k.pools.length);
    pools.name = 'S02A_LIGHT_POOLS';
    // Owner, 17 Dec 2026 (a striped, lit patch on an alley floor): the pools lay at 3 cm, between the road (0) and the
    // sidewalks (4 cm), kerbs (6 cm) and alley paving (5 cm), so from a distance they fought those tops for depth.
    // They now sit above every flat surface, with a polygon offset as well.
    const m = new THREE.Matrix4(), c = new THREE.Color();
    k.pools.forEach((p, i) => {
      pools.setMatrixAt(i, m.makeScale(p.r * 2.9, 1, p.r * 2.9).setPosition(p.x, 0.085 + i * 0.0002, p.z));
      pools.setColorAt(i, c.set(p.color));
    });
    pools.instanceMatrix.needsUpdate = true;
    if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
    pools.computeBoundingSphere();
    pools.renderOrder = 1;
    agawanAssets.parts = { solid: k.solid.count, glow: k.glow.count, decals: k.decals.count, lit: k.lit.count, bulbs: k.bulbs.size.length, halos: k.halos.size.length, wires: k.wires.length / 6, pools: k.pools.length, wet: k.wet.count, poles: k.poles.length, reflections: rs.length };
    agawanAssets.verts = { solid: solid.geometry.getAttribute('position')?.count ?? 0, glow: glow.geometry.getAttribute('position')?.count ?? 0, decals: decals.geometry.getAttribute('position')?.count ?? 0 };
    agawanAssets.mounts++;
    return { solid, glow, decals, lit, bulbs, halos, wires, pools, tex, atlas, wet, reflections, jeep, jeepTex };
  }, [k]);
  useEffect(() => () => {
    for (const o of [objs.solid, objs.glow, objs.decals, objs.lit, objs.bulbs, objs.halos, objs.wires, objs.pools, objs.wet, objs.reflections, objs.jeep]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    objs.tex.dispose();
    objs.jeepTex.dispose();
    objs.atlas.dispose();
  }, [objs]);
  useFrame(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const scale = (size.height * gl.getPixelRatio()) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    (objs.bulbs.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    (objs.halos.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    (objs.reflections.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    // Glows are additive sprites, so a big one near the camera shades many pixels several times over (overdraw).
    // Performance pass (26 Nov 2026): their largest size follows the tier and the render resolution, which keeps
    // the fill cost on integrated GPUs (Intel Macs) in check without changing how the street looks from afar.
    const dpr = gl.getPixelRatio();
    (objs.bulbs.material as THREE.ShaderMaterial).uniforms.uMax.value = POINT_MAX[tier].bulb * dpr;
    (objs.halos.material as THREE.ShaderMaterial).uniforms.uMax.value = POINT_MAX[tier].halo * dpr;
    (objs.reflections.material as THREE.ShaderMaterial).uniforms.uMax.value = POINT_MAX[tier].halo * dpr * 1.15;
  });
  return (
    <>
      <primitive object={objs.solid} />
      <primitive object={objs.wet} />
      <primitive object={objs.reflections} />
      <primitive object={objs.glow} />
      <primitive object={objs.decals} />
      <primitive object={objs.jeep} />
      <primitive object={objs.lit} />
      <primitive object={objs.wires} />
      <primitive object={objs.pools} />
      <primitive object={objs.bulbs} />
      <primitive object={objs.halos} />
    </>
  );
}

/** Chain-link prison fences: see-through panels (the fence walls block movement, not sight). */
function Fences() {
  const mesh = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.strokeStyle = 'rgba(205,210,215,1)';
    g.lineWidth = 4;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(64, 64); g.moveTo(64, 0); g.lineTo(0, 64); g.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const parts: THREE.BufferGeometry[] = [];
    for (const w of layout.walls) {
      if (w.kind !== 'fence') continue;
      const sx = w.maxX - w.minX, sz = w.maxZ - w.minZ, alongX = sx > sz, L = Math.max(sx, sz);
      const p = new THREE.PlaneGeometry(L, 1.5);
      const uv = p.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * L / 0.22, uv.getY(i) * 1.5 / 0.22);
      p.rotateY(alongX ? 0 : Math.PI / 2);
      p.translate((w.minX + w.maxX) / 2, 0.8, (w.minZ + w.maxZ) / 2);
      parts.push(p);
    }
    const merged = parts.length ? mergeAll(parts) : new THREE.BufferGeometry();
    const mesh2 = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.5, color: '#c8cdd2' }));
    mesh2.name = 'S02A_PEN_FENCES';
    return mesh2;
  }, []);
  useEffect(() => () => { mesh.geometry.dispose(); const m = mesh.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose(); }, [mesh]);
  return <primitive object={mesh} />;
}
function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // PlaneGeometry parts share the same attributes: concatenate them (indexed).
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  let off = 0;
  for (const p of parts) {
    pos.push(...(p.getAttribute('position').array as Float32Array));
    nor.push(...(p.getAttribute('normal').array as Float32Array));
    uv.push(...(p.getAttribute('uv').array as Float32Array));
    for (const i of p.index!.array as Uint16Array) idx.push(i + off);
    off += p.getAttribute('position').count;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * Decision 058 (owner, 3 Dec 2026: the base "is too plain"): painted court markings for every base, white on
 * transparent and tinted by the material colour (so the capture disc still takes the owner's colour). The disc gets a
 * ring of tick marks, a dashed inner ring and a big eight-point parol star; the pad a worn painted border with corner
 * chevrons. Both are worn like old street paint (flaked spots, scuffs, hairline cracks). Made once, shared by all bases.
 */
let baseTex: { disc: THREE.CanvasTexture; pad: THREE.CanvasTexture } | null = null;
function wear(g: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${0.25 + r() * 0.75})`; g.beginPath(); g.arc(r() * w, r() * h, 0.6 + r() * 3.2, 0, Math.PI * 2); g.fill(); }
  for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(0,0,0,${0.15 + r() * 0.35})`; g.beginPath(); g.ellipse(r() * w, r() * h, 8 + r() * 30, 3 + r() * 10, r() * Math.PI, 0, Math.PI * 2); g.fill(); }
  g.strokeStyle = 'rgba(0,0,0,0.9)'; g.lineWidth = 1.2;
  for (let i = 0; i < 14; i++) { let x = r() * w, y = r() * h; g.beginPath(); g.moveTo(x, y); for (let j = 0; j < 7; j++) { x += (r() - 0.5) * 40; y += (r() - 0.5) * 40; g.lineTo(x, y); } g.stroke(); }
  g.globalCompositeOperation = 'source-over';
}
function baseTextures(): { disc: THREE.CanvasTexture; pad: THREE.CanvasTexture } {
  if (baseTex) return baseTex;
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!, m = S / 2;
  g.fillStyle = 'rgba(255,255,255,0.28)'; g.beginPath(); g.arc(m, m, m - 4, 0, Math.PI * 2); g.fill(); // a faint wash
  g.strokeStyle = '#fff'; g.lineWidth = 10; g.beginPath(); g.arc(m, m, m - 30, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 48; i++) { // tick ring
    const a = (i / 48) * Math.PI * 2, l = i % 4 === 0 ? 34 : 18;
    g.lineWidth = i % 4 === 0 ? 8 : 4;
    g.beginPath(); g.moveTo(m + Math.cos(a) * (m - 40), m + Math.sin(a) * (m - 40)); g.lineTo(m + Math.cos(a) * (m - 40 - l), m + Math.sin(a) * (m - 40 - l)); g.stroke();
  }
  g.setLineDash([22, 16]); g.lineWidth = 6; g.beginPath(); g.arc(m, m, m * 0.58, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
  g.beginPath(); // eight-point parol star
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? m * 0.2 : m * 0.48; g.lineTo(m + Math.cos(a) * rr, m + Math.sin(a) * rr); }
  g.closePath(); g.fillStyle = 'rgba(255,255,255,0.75)'; g.fill(); g.lineWidth = 6; g.stroke();
  g.fillStyle = 'rgba(0,0,0,1)'; g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(m, m, m * 0.09, 0, Math.PI * 2); g.fill(); g.globalCompositeOperation = 'source-over';
  wear(g, S, S, 58);
  const disc = new THREE.CanvasTexture(c); disc.colorSpace = THREE.SRGBColorSpace; disc.anisotropy = 4;
  const pw = 560, ph = 400, c2 = document.createElement('canvas'); c2.width = pw; c2.height = ph;
  const g2 = c2.getContext('2d')!;
  g2.fillStyle = 'rgba(255,255,255,0.12)'; g2.fillRect(0, 0, pw, ph);
  g2.strokeStyle = '#fff'; g2.lineWidth = 14; g2.strokeRect(10, 10, pw - 20, ph - 20);
  g2.lineWidth = 4; g2.setLineDash([18, 14]); g2.strokeRect(34, 34, pw - 68, ph - 68); g2.setLineDash([]);
  g2.fillStyle = '#fff';
  for (const [x, y, sx, sy] of [[17, 17, 1, 1], [pw - 17, 17, -1, 1], [17, ph - 17, 1, -1], [pw - 17, ph - 17, -1, -1]]) {
    for (let k = 0; k < 3; k++) { g2.beginPath(); const o = 22 + k * 16; g2.moveTo(x + sx * o, y); g2.lineTo(x + sx * (o + 9), y); g2.lineTo(x, y + sy * (o + 9)); g2.lineTo(x, y + sy * o); g2.closePath(); g2.fill(); }
  }
  wear(g2, pw, ph, 99);
  const pad = new THREE.CanvasTexture(c2); pad.colorSpace = THREE.SRGBColorSpace; pad.anisotropy = 4;
  baseTex = { disc, pad };
  return baseTex;
}

/** Asphalt, base pads, capture rings and pen floors. Pads and pens keep the home team's colour; the capture ring
 *  takes the colour of whoever owns the base now, and a disc in the attacker's colour grows inside it as they take
 *  it over (decision 047). */
function Ground({ room, colors }: { room: TrialRoom; colors: TeamColors }) {
  const ground = useMemo(() => {
    const B = layout.bounds;
    const [yw, yd] = art.ground.T02_CementYard.repeat;
    const yard = texture(yardUrl, 'cement ground', [(B.maxX - B.minX) / yw, (B.maxZ - B.minZ) / yd]);
    // Decision 055: the round plaza's own mosaic (a parol star around the tree), one texture over the whole disc.
    const plaza = texture(mosaicUrl, 'plaza mosaic');
    plaza.anisotropy = 8;
    const yardMat = withWet(withSurfaceDetail(withStreetDirt(new THREE.MeshStandardMaterial({ map: yard, color: '#857f77', roughness: 0.9 })), 0.5, 0.8), 0.12); // decision 058: dirty PH street
    const plazaMat = withWet(withStreetDirt(new THREE.MeshStandardMaterial({ map: plaza, color: '#b3aa9c', roughness: 0.6, depthTest: false, depthWrite: false }), 0.55), 0.1, 0.8); // decision 059: worn and grimy like the street
    const roadTex = texture(roadUrl, 'concrete road', [1, 1]);
    // Concrete road slabs along the three main streets (owner, 27 Nov 2026: Philippine streets are concrete slabs
    // with joints and gutters). One strip per segment, textured across its width and tiled along its length. The
    // strips are painted over the ground without a depth test and before everything that stands on them, so their
    // overlaps at the bends never flicker.
    const [rw, rl] = art.ground.T02_ConcreteRoad.repeat;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (const r of layout.routes) {
      for (let s = 0; s < r.points.length - 1; s++) {
        const [x0, z0] = r.points[s], [x1, z1] = r.points[s + 1];
        const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len, px = -uz * rw / 2, pz = ux * rw / 2;
        const ext = 3, ax = x0 - ux * ext, az = z0 - uz * ext, bx = x1 + ux * ext, bz = z1 + uz * ext, v = (len + ext * 2) / rl;
        const o = pos.length / 3;
        pos.push(ax + px, 0, az + pz, ax - px, 0, az - pz, bx + px, 0, bz + pz, bx - px, 0, bz - pz);
        uv.push(0, 0, 1, 0, 0, v, 1, v);
        idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
      }
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    rg.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    rg.setIndex(idx);
    rg.computeBoundingSphere();
    roadTex.anisotropy = 8;
    const road = new THREE.Mesh(rg, withWet(withSurfaceDetail(withStreetDirt(new THREE.MeshStandardMaterial({ map: roadTex, color: '#968f87', roughness: 0.9, side: THREE.DoubleSide, depthTest: false, depthWrite: false })), 0.5, 0.8), 0.18));
    road.name = 'S02A_ROADS';
    road.renderOrder = -5;
    return { yard, plaza, roadTex, road, yardMat, plazaMat };
  }, []);
  useEffect(() => () => { ground.yard.dispose(); ground.plaza.dispose(); ground.roadTex.dispose(); ground.road.geometry.dispose(); (ground.road.material as THREE.Material).dispose(); ground.yardMat.dispose(); ground.plazaMat.dispose(); }, [ground]);
  const rings = useRef<Partial<Record<TeamSlot, { ring: THREE.MeshBasicMaterial | null; fill: THREE.MeshBasicMaterial | null; cap: THREE.Mesh | null }>>>({});
  const R = AGAWAN.base.zoneM;
  useFrame(({ clock }) => {
    const ag = room.round.agawan;
    for (const s of TEAM_SLOTS) {
      const m = rings.current[s];
      if (!m) continue;
      const b = ag?.bases.find((x) => x.slot === s);
      const owner = b?.owner ?? s;
      const contested = !!b && b.inside.length > 1;
      m.ring?.color.set(colorOf(room, owner)).multiplyScalar(contested ? 0.75 + 0.35 * Math.sin(clock.elapsedTime * 10) : 1);
      m.fill?.color.set(colorOf(room, owner));
      if (m.cap) {
        const p = b?.cap?.p ?? 0;
        m.cap.visible = p > 0.01;
        if (b?.cap) { m.cap.scale.setScalar(Math.max(0.01, p)); (m.cap.material as THREE.MeshBasicMaterial).color.set(colorOf(room, b.cap.team)); }
      }
    }
  });
  const slot = (s: TeamSlot) => (rings.current[s] ??= { ring: null, fill: null, cap: null });
  return (
    <group name="S02A_GROUND">
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, 0]}><planeGeometry args={[260, 240]} /><meshStandardMaterial color="#1d1c22" roughness={1} /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} name="S02A_GROUND_CEMENT" renderOrder={-6} material={ground.yardMat}><planeGeometry args={[96, 80]} /></mesh>
      <primitive object={ground.road} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]} name="S02A_PLAZA" renderOrder={-4} material={ground.plazaMat}><circleGeometry args={[8.5, 96]} /></mesh>
      {TEAM_SLOTS.map((s) => {
        const b = layout.bases[s], pen = layout.pens[s].area;
        return (
          <group key={s}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(b.area.minX + b.area.maxX) / 2, 0.007, (b.area.minZ + b.area.maxZ) / 2]} name={`S02A_BASE_PAD_${s}`}>
              <planeGeometry args={[b.area.maxX - b.area.minX, b.area.maxZ - b.area.minZ]} />
              <meshStandardMaterial color={colors[s]} map={baseTextures().pad} transparent opacity={0.7} roughness={0.9} depthWrite={false} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[b.x, 0.009, b.z]} name={`S02A_CAPTURE_ZONE_${s}`}>
              <ringGeometry args={[R - 0.22, R, 64]} />
              <meshBasicMaterial ref={(m) => { slot(s).ring = m; }} color={colors[s]} transparent opacity={0.9} toneMapped={false} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[b.x, 0.008, b.z]}>
              <circleGeometry args={[R - 0.22, 64]} />
              <meshBasicMaterial ref={(m) => { slot(s).fill = m; }} color={colors[s]} map={baseTextures().disc} transparent opacity={0.62} toneMapped={false} depthWrite={false} />
            </mesh>
            <mesh ref={(m) => { slot(s).cap = m; }} visible={false} rotation={[-Math.PI / 2, 0, 0]} position={[b.x, 0.0095, b.z]} name={`S02A_CAPTURE_FILL_${s}`}>
              <circleGeometry args={[R - 0.22, 64]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.38} toneMapped={false} depthWrite={false} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(pen.minX + pen.maxX) / 2, 0.008, (pen.minZ + pen.maxZ) / 2]} name={`S02A_PEN_FLOOR_${s}`}>
              <planeGeometry args={[pen.maxX - pen.minX, pen.maxZ - pen.minZ]} />
              <meshStandardMaterial color={colors[s]} transparent opacity={0.26} roughness={0.9} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

function letterTexture(slot: TeamSlot, color: string): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 160;
  const g = c.getContext('2d')!;
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 160);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(0, 128, 256, 32);
  g.fillStyle = '#ffffff';
  g.font = 'bold 112px "Barlow Condensed", "Arial Narrow", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(slot, 128, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const MARKER_STAR = starGeometry(0.75, 0.14);

/** Base markers: a white post with the base's letter banner (home colour) and a big parol on top in the colour of
 *  the team that owns the base now. The parol flickers fast while someone is taking the base over. */
function Markers({ room, colors }: { room: TrialRoom; colors: TeamColors }) {
  const mats = useRef<Record<string, { banner: THREE.MeshStandardMaterial | null; star: THREE.MeshBasicMaterial | null }>>({});
  const textures = useMemo(() => Object.fromEntries(TEAM_SLOTS.map((s) => [s, letterTexture(s, colors[s])])) as Record<TeamSlot, THREE.Texture>, [colors]);
  useEffect(() => () => { for (const t of Object.values(textures)) t.dispose(); }, [textures]);
  useFrame(({ clock }) => {
    const ag = room.round.agawan;
    for (const s of TEAM_SLOTS) {
      const m = mats.current[s];
      if (!m) continue;
      const b = ag?.bases.find((x) => x.slot === s);
      const owner = b?.owner ?? s;
      const taking = !!b?.cap && b.cap.p > 0.01;
      const t = clock.elapsedTime;
      if (m.star) m.star.color.set(colorOf(room, owner)).multiplyScalar(taking ? 0.7 + 0.5 * Math.abs(Math.sin(t * 7)) : 1 + 0.15 * Math.sin(t * 2 + s.charCodeAt(0)));
    }
  });
  return (
    <group name="S02A_BASE_MARKERS">
      {TEAM_SLOTS.map((s) => {
        const b = layout.bases[s];
        const face = Math.atan2(-b.x, -b.z); // the banner faces the plaza
        return (
          <group key={s} position={[b.x, 0, b.z]} rotation={[0, face, 0]} name={`S02_BaseMarker_${s}`}>
            <mesh position={[0, 0.1, 0]}><cylinderGeometry args={[0.45, 0.55, 0.2, 16]} /><meshStandardMaterial color="#d8d2c2" roughness={0.7} /></mesh>
            <mesh position={[0, 2.3, 0]}><cylinderGeometry args={[0.09, 0.11, 4.6, 8]} /><meshStandardMaterial color="#e8e2d2" roughness={0.6} /></mesh>
            {/* decision 058: the post now reaches into the star, with a gold socket where they meet */}
            <mesh position={[0, 4.42, 0]}><cylinderGeometry args={[0.16, 0.13, 0.22, 10]} /><meshStandardMaterial color="#c9a24a" roughness={0.35} metalness={0.6} /></mesh>
            <mesh position={[0.62, 3.0, 0]} rotation={[0, Math.PI, 0]}>
              <planeGeometry args={[1.1, 0.7]} />
              <meshStandardMaterial ref={(m) => { (mats.current[s] ??= { banner: null, star: null }).banner = m; }} map={textures[s]} emissiveMap={textures[s]} emissive="#ffffff" emissiveIntensity={0.55} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[0, 4.75, 0]} geometry={MARKER_STAR}>
              <meshBasicMaterial ref={(m) => { (mats.current[s] ??= { banner: null, star: null }).star = m; }} color={colors[s]} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/** Night sky: a gradient dome with stars, fog matched to the horizon, two lights. */
function Sky() {
  const { scene, gl } = useThree();
  const near = useMemo(() => new THREE.PointLight('#ffd9a8', 9, 11, 1.4), []);
  const dome = useMemo(() => {
    const g = new THREE.SphereGeometry(400, 32, 16);
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color('#0e1a21') }, mid: { value: new THREE.Color('#1c2e37') }, bottom: { value: SKY_HAZE.clone() } }, // decision 075: Stage 01's lit mist low in the sky
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      // decision 075: like Stage 01's sky (Atmosphere.tsx), the low sky dissolves into the fog colour up to about 33°, so
      // the painted mountains stand dark against the mist instead of against a black sky.
      fragmentShader: 'uniform vec3 top, mid, bottom; varying vec3 vP; void main(){ float h = vP.y; vec3 c = mix(mid, top, smoothstep(0.0, 0.7, h)); c = mix(c, bottom, 0.92 * (1.0 - smoothstep(0.0, 0.55, h))); gl_FragColor = vec4(c, 1.0);\n#include <colorspace_fragment>\n}',
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.name = 'S02A_SKY';
    mesh.renderOrder = -10;
    // stars
    const sp: number[] = [];
    let s = 7;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 700; i++) {
      const a = r() * Math.PI * 2, y = 0.15 + r() * 0.85, rr = Math.sqrt(1 - y * y);
      sp.push(Math.cos(a) * rr * 380, y * 380, Math.sin(a) * rr * 380);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#cfd6ff', size: 1.3, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.28, depthWrite: false }));
    stars.name = 'S02A_STARS';
    return { mesh, stars };
  }, []);
  useEffect(() => {
    const prevFog = scene.fog, prevBg = scene.background, prevExp = gl.toneMappingExposure;
    // Decision 091: a negative density turns on the line-free ground mist inside every lit material's fog step
    // (game/groundMist.ts, as in Stage 01). It replaces the street-wide transparent mist sheet, a screen-sized
    // noise pass that was the costliest see-through layer here; exp2 fog squares the density, so the distance fog
    // is unchanged.
    scene.fog = new THREE.FogExp2(FOG.color, -FOG.density);
    scene.background = new THREE.Color(FOG.color);
    gl.toneMappingExposure = 1.1;
    // Dim on purpose, then darker again at the owner's pick (27 Nov 2026: "dimmer the whole stage and rely only on the lights"): the street is lit
    // by its lamps, windows and parols (baked into the walls and pooled on the ground), not by these.
    const hemi = new THREE.HemisphereLight('#93a9bb', '#3e2e26', 0.5); // cool moonlit mist above, so the warm lights stand out (decision 057)
    const key = new THREE.DirectionalLight('#ffbf7a', 0.14); // warm street glow from one side
    key.position.set(-30, 40, 25);
    const moon = new THREE.DirectionalLight('#b8b0ff', 0.1);
    moon.position.set(35, 60, -40);
    hemi.name = 'LGT_STG02A_Ambient'; key.name = 'LGT_STG02A_Key'; moon.name = 'LGT_STG02A_Moon';
    // A soft warm lantern that follows the camera, so your own contestant and whoever is right in front of you stay
    // readable in the dark street; everything further away still relies on the street lights.
    near.name = 'LGT_STG02A_Lantern';
    scene.add(hemi, key, moon, near);
    CONTESTANT_RIM.value = 0.32;
    return () => { scene.fog = prevFog; scene.background = prevBg; gl.toneMappingExposure = prevExp; scene.remove(hemi, key, moon, near); CONTESTANT_RIM.value = 0; hemi.dispose(); key.dispose(); moon.dispose(); };
  }, [scene, gl]);
  useEffect(() => () => { dome.mesh.geometry.dispose(); (dome.mesh.material as THREE.Material).dispose(); dome.stars.geometry.dispose(); (dome.stars.material as THREE.Material).dispose(); }, [dome]);
  useFrame(({ gl: r, camera }) => { agawanAssets.drawCalls = r.info.render.calls; dome.mesh.position.copy(camera.position); dome.stars.position.copy(camera.position); near.position.copy(camera.position); near.position.y += 0.6; });
  return <><primitive object={dome.mesh} /><primitive object={dome.stars} /></>;
}

/**
 * decision 075 (owner, 16 Dec 2026: "The background for stage 2 should be just matte painting mountains same as stage
 * 1", "with the same fog effect to make it look natural"): Stage 01's own painted ridges and conifer silhouettes, with
 * Stage 01's brightness and fog mix, replace the painted town and neighbourhood (MP02_FarTown, MP03_Barangay). The street
 * is far smaller than the yard, so each cylinder is scaled down to keep the angle it fills on screen in Stage 01
 * (ridges up to about 14° above the horizon, trees about 7°).
 */
/** The mist low in the sky: Stage 01's fog colour (the street's own fog is this, a shade darker, for the lamp-lit ground). */
const SKY_HAZE = STAGE01_FOG.color.clone().multiplyScalar(1.15);
/** The ridges stand a little darker than the haze behind them, as in Stage 01. */
const MOUNTAIN_DIM = 0.8;
const MOUNTAIN_IDS = ['MP02_FarLandscape', 'MP03_ForestSilhouettes'] as const;
const MATTE_URL: Record<string, string> = { MP02_FarLandscape: mountainsUrl, MP03_ForestSilhouettes: forestUrl };
const MOUNTAIN_RADIUS: Record<string, number> = { MP02_FarLandscape: 300, MP03_ForestSilhouettes: 170 };
const MOUNTAINS = MOUNTAIN_IDS.map((id) => {
  const l = stage01Matte.layers.find((x) => x.id === id)!;
  const k = MOUNTAIN_RADIUS[id] / l.radius;
  return { id, radius: MOUNTAIN_RADIUS[id], height: l.height * k, bottom: l.bottom * k, order: l.order, uOffset: l.uOffset, repeat: 1, brightness: l.brightness ?? 1, fogMix: l.fogMix ?? 0.3, drift: 0 };
});

/** Inward-facing open cylinder; u runs once around per `repeat` (the panoramas tile seamlessly). */
function cylinder(radius: number, height: number, bottom: number, repeat: number, uOffset: number, segments = 128) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments, a = u * Math.PI * 2;
    const x = Math.sin(a) * radius, z = Math.cos(a) * radius;
    pos.push(x, bottom, z, x, bottom + height, z);
    uv.push(u * repeat + uOffset, 0, u * repeat + uOffset, 1);
    if (i < segments) { const j = i * 2; idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Painted backgrounds: Stage 01's mountains (decision 075), two draw calls, faded into the street's fog. */
function MatteLayers() {
  const tier = useQuality();
  const group = useMemo(() => {
    const g = new THREE.Group();
    g.name = 'S02A_MATTE_LAYERS';
    for (const l of MOUNTAINS) {
      const tex = texture(MATTE_URL[l.id], `matte layer ${l.id}`);
      tex.wrapS = THREE.RepeatWrapping;
      tex.userData.drift = l.drift ?? 0;
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color().setScalar(l.brightness * MOUNTAIN_DIM), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uFogTint = { value: SKY_HAZE.clone() };
        sh.uniforms.uFogTintMix = { value: l.fogMix }; // decision 075: Stage 01's mix, toward the street's fog colour
        sh.fragmentShader = 'uniform vec3 uFogTint; uniform float uFogTintMix;\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
          '#include <opaque_fragment>\n  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogTint, uFogTintMix);');
      };
      const mesh = new THREE.Mesh(cylinder(l.radius, l.height, l.bottom, l.repeat, l.uOffset), mat);
      mesh.name = l.id;
      mesh.renderOrder = -9 + l.order; // after the sky dome, before everything else; never writes depth
      mesh.frustumCulled = false;
      g.add(mesh);
    }
    agawanAssets.matte = MOUNTAINS.length;
    return g;
  }, []);
  useFrame((_, dt) => {
    if (tier === 'low') return;
    for (const o of group.children) {
      const map = ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).map;
      if (map?.userData.drift) map.offset.x = (map.offset.x + map.userData.drift * Math.min(dt, 0.1)) % 1;
    }
  });
  useEffect(() => () => {
    group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); const mat = m.material as THREE.MeshBasicMaterial; mat.map?.dispose(); mat.dispose(); } });
  }, [group]);
  return <primitive object={group} />;
}

export function AgawanScene({ room }: { room: TrialRoom }) {
  const colors = useTeamColors(room);
  useEffect(() => {
    mountedStreets++;
    wetMask();
    wetGrid();
    return () => { mountedStreets--; clearWet(); agawanAssets.wetCells = 0; };
  }, []);
  return (
    <group name="STG02_AGAWAN_BASE">
      <Sky />
      <MatteLayers />
      <Ground room={room} colors={colors} />
      <Street colors={colors} />
      <StreetMist />
      <LampCones />
      <Fences />
      <Markers room={room} colors={colors} />
    </group>
  );
}

/**
 * Decision 057: Stage 01's drifting field mist, laid over the street: a ground-hugging sheet over the whole block and
 * mist banks hanging across the streets, which thin out right in front of the camera (Stage 01's noise and drift).
 * Decision 058 (owner, 3 Dec 2026: "I can clearly see the lines where the fog starts and it ends"): the mist must have
 * no visible edge. So the sheet sits just above the ground (the old 1.2 m sheet drew a hard line across every wall it
 * cut), banks are sized to stay clear of the houses, fade over a wide margin on every side, and fade out when seen
 * edge-on (a plane seen side-on reads as a bright strip). Low 1 sheet + 3 banks, Medium 1 + 5, High 1 + 7.
 */
const STREET_MIST = { low: { banks: 3, pockets: 6 }, medium: { banks: 5, pockets: 10 }, high: { banks: 7, pockets: 10 } } as const;
/** Mist pockets in the maze (decision 079), most important first (Low keeps the first six). Mirrored for fairness. */
const MIST_POCKETS: { x: number; z: number }[] = [
  { x: -24, z: -3 }, { x: 24, z: -3 },     // the west and east fields among the stalls
  { x: 0, z: 31 },                         // the middle of the B-C street
  { x: -14, z: -18 }, { x: 14, z: -18 },   // beside Team A's pen
  { x: 0, z: 13 },                         // the plaza's south mouth
  { x: -38, z: -3 }, { x: 38, z: -3 },     // the dead-end lanes, toward the railings
  { x: -21, z: 9 }, { x: 21, z: 9 },       // between the stores and the plaza houses
];
/**
 * Mist inside the narrow alleys (owner, 17 Dec 2026: "On some alley ways, add some mist/fog to make it more
 * challenging for users, thrilling, intense"). Each is three curtains ACROSS the alley, 1.2 m apart, a little wider
 * than the alley so they meet the walls (no free edge to show a cut). `axis` is the alley's direction.
 */
const ALLEY_MIST: { x: number; z: number; axis: 'x' | 'z'; w: number }[] = [
  { x: -24, z: -24.5, axis: 'x', w: 1.6 }, { x: 24, z: -24.5, axis: 'x', w: 1.6 },   // the L alleys, east-west legs
  { x: -30.5, z: -20, axis: 'z', w: 1.6 }, { x: 30.5, z: -20, axis: 'z', w: 1.6 },   //   and their north-south legs
  { x: -11.5, z: 17, axis: 'x', w: 1.6 }, { x: 11.5, z: 17, axis: 'x', w: 1.6 },     // the gaps through the inner rows
  { x: 0, z: 20, axis: 'z', w: 2 },                                                   // the centre alley, south houses
];
const streetMistFragment = /* glsl */ `
uniform float uTime; uniform vec3 uColor; uniform float uOpacity; uniform float uVertical; uniform float uEdge; uniform float uNear; uniform float uFloor;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  bool vert = uVertical > 0.5;
  // Decision 091: the cheap factors first (margins, facing, near fade); most pixels of a curtain end there, so the
  // noise only runs where the mist can show. Two noise octaves (the third added 15% of fine grain nobody sees in mist).
  float ex = smoothstep(0.0, uEdge, vUv.x) * (1.0 - smoothstep(1.0 - uEdge, 1.0, vUv.x));
  float ey = vert ? smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y)) : smoothstep(0.0, 0.2, vUv.y) * (1.0 - smoothstep(0.8, 1.0, vUv.y));
  vec3 view = normalize(cameraPosition - vWorld);
  float facing = abs(dot(normalize(vNormalW), view));
  float k = ex * ey * (vert ? smoothstep(0.15, 0.6, facing) : smoothstep(0.02, 0.25, facing));
  k *= smoothstep(uNear * 0.2, uNear, distance(cameraPosition, vWorld));
  if (k * uOpacity < 0.004) discard;
  vec2 p = vert ? vec2(dot(vWorld.xz, vec2(0.035)) + uTime * 0.045, vWorld.y * 0.2 - uTime * 0.01) : vWorld.xz * 0.045 + vec2(uTime * 0.035, uTime * 0.016);
  float n = noise(p) * 0.63 + noise(p * 2.3 + 5.0) * 0.37;
  // uFloor: where the noise starts to show (0.2 = patchy wisps; the base veils use 0 = a mostly solid bank)
  float a = smoothstep(uFloor, uFloor + 0.58, n) * k;
  gl_FragColor = vec4(uColor, a * uOpacity);
  #include <colorspace_fragment>
}`;
export const agawanMist = { pieces: 0, cones: 0, pockets: 0 };
/** How far a mist bank can reach each way from (x, z) along (dx, dz) before it would touch a house or the shell. */
function clearReach(x: number, z: number, dx: number, dz: number, max: number, anySolid = false): number {
  for (let d = 0.5; d <= max; d += 0.5) {
    const px = x + dx * d, pz = z + dz * d;
    if (layout.walls.some((w) => (anySolid ? w.kind !== 'fence' : w.kind === 'house' || w.kind === 'shell') && px > w.minX - 0.8 && px < w.maxX + 0.8 && pz > w.minZ - 0.8 && pz < w.maxZ + 0.8)) return d - 0.5;
  }
  return max;
}
function StreetMist() {
  const tier = useQuality();
  const group = useMemo(() => {
    const g = new THREE.Group();
    g.name = 'S02A_STREET_MIST';
        const colour = new THREE.Color(FOG.color).multiplyScalar(1.45);
    const make = (vertical: boolean, opacity: number, edge = 0.35, near = 10, floor = 0.2) => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: colour }, uOpacity: { value: opacity }, uVertical: { value: vertical ? 1 : 0 }, uEdge: { value: edge }, uNear: { value: near }, uFloor: { value: floor } },
      vertexShader: 'varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW; void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; vNormalW = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: streetMistFragment,
    });
    const n = STREET_MIST[tier];
    // Decision 091: no ground sheet; the height mist in the fog step covers the street floor (see the fog above).
    // banks across the three main streets, spread along each route (most first, so Low keeps one per street)
    const spots: { x: number; z: number; ry: number; half: number; mid: number }[] = [];
    for (const f of [0.35, 0.7, 0.52]) for (const r of layout.routes) {
      const pts = r.points;
      let total = 0; const lens = pts.slice(1).map((p, i) => { const l = Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]); total += l; return l; });
      let dd = total * f, i = 0;
      while (i < lens.length - 1 && dd > lens[i]) { dd -= lens[i]; i++; }
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1], t = dd / lens[i];
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      // across the street: perpendicular to the route
      const ux = -(z1 - z0) / lens[i], uz = (x1 - x0) / lens[i];
      const r1 = clearReach(x, z, ux, uz, 9), r2 = clearReach(x, z, -ux, -uz, 9);
      const half = (r1 + r2) / 2, mid = (r1 - r2) / 2;
      if (half < 2.5) continue;
      spots.push({ x: x + ux * mid, z: z + uz * mid, ry: Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2, half, mid });
    }
    spots.slice(0, n.banks).forEach((p, i) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.half * 2, 6), make(true, 0.34));
      m.position.set(p.x, 3, p.z);
      m.rotation.y = p.ry;
      m.name = `S02A_MIST_BANK_${i + 1}`;
      g.add(m);
    });
    // Decision 079 (owner, 17 Dec 2026: "Add some mist as well that blocks the view of some areas to add some intense
    // moments"): thicker mist pockets in the maze, each two crossed curtains (seen from any side), sized to stay clear
    // of every solid so no straight cut ever shows. All pockets share one mesh and one material: one draw call.
    const pockets = MIST_POCKETS.slice(0, n.pockets);
    const parts: THREE.BufferGeometry[] = [];
    for (const p of pockets) for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
      const r1 = clearReach(p.x, p.z, dx, dz, 5, true), r2 = clearReach(p.x, p.z, -dx, -dz, 5, true);
      const half = (r1 + r2) / 2, mid = (r1 - r2) / 2;
      if (half < 1.2) continue;
      const pg = new THREE.PlaneGeometry(half * 2, 5.5);
      pg.rotateY(Math.atan2(dx, dz) + Math.PI / 2);
      pg.translate(p.x + dx * mid, 2.75, p.z + dz * mid);
      parts.push(pg);
    }
    const veils: THREE.BufferGeometry[] = [];
    // Base veils (owner, 17 Dec 2026: "very less visible area for a fog/mist so players will not see each other right
    // away on their respective bases"): every base sits inside a ring of mist, two curtains deep, 8.5 and 10 m out, so
    // a base's defenders are hidden until you are almost there. Decision 083: their own denser material (uFloor 0, so
    // the bank is mostly solid with soft holes) in one more mesh; Low keeps the inner ring only.
    for (const b of Object.values(layout.bases)) for (const [r, a0] of (tier === 'low' ? [[8.5, 0]] : [[8.5, 0], [10, Math.PI / 8]]) as [number, number][]) for (let i = 0; i < 8; i++) {
      const a = a0 + (i / 8) * Math.PI * 2, x = b.x + Math.cos(a) * r, z = b.z + Math.sin(a) * r;
      if (x < layout.bounds.minX + 1 || x > layout.bounds.maxX - 1 || z < layout.bounds.minZ + 1 || z > layout.bounds.maxZ - 1) continue;
      const tx = -Math.sin(a), tz = Math.cos(a); // along the ring
      const r1 = clearReach(x, z, tx, tz, 4, true), r2 = clearReach(x, z, -tx, -tz, 4, true);
      const half = (r1 + r2) / 2, mid = (r1 - r2) / 2;
      if (half < 1.5) continue;
      const pg = new THREE.PlaneGeometry(half * 2, 5.5);
      pg.rotateY(Math.atan2(tx, tz) + Math.PI / 2);
      pg.translate(x + tx * mid, 2.75, z + tz * mid);
      veils.push(pg);
    }
    // Alley curtains: their own mesh, because they meet the walls with almost no side fade (one more draw call).
    const alley: THREE.BufferGeometry[] = [];
    for (const a of ALLEY_MIST) for (const o of [-1.2, 0, 1.2]) {
      const pg = new THREE.PlaneGeometry(a.w + 1.0, 4.4);
      if (a.axis === 'x') pg.rotateY(Math.PI / 2); // across the alley
      pg.translate(a.x + (a.axis === 'x' ? o : 0), 2.2, a.z + (a.axis === 'z' ? o : 0));
      alley.push(pg);
    }
    {
      const m = new THREE.Mesh(mergeGeometries(alley, false)!, make(true, 1.0, 0.1, 4.5));
      for (const pg of alley) pg.dispose();
      m.name = 'S02A_MIST_ALLEYS';
      m.frustumCulled = false;
      g.add(m);
    }
    if (parts.length) {
      const m = new THREE.Mesh(mergeGeometries(parts, false)!, make(true, 0.62));
      for (const pg of parts) pg.dispose();
      m.name = 'S02A_MIST_POCKETS';
      m.frustumCulled = false;
      g.add(m);
    }
    if (veils.length) {
      const m = new THREE.Mesh(mergeGeometries(veils, false)!, make(true, 0.82, 0.3, 6, 0.0));
      for (const pg of veils) pg.dispose();
      m.name = 'S02A_MIST_VEILS';
      m.frustumCulled = false;
      g.add(m);
    }
    agawanMist.pieces = 1 + Math.min(n.banks, spots.length) + (parts.length ? 1 : 0) + (veils.length ? 1 : 0);
    agawanMist.pockets = pockets.length;
    return g;
  }, [tier]);
  useEffect(() => () => { group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); agawanMist.pieces = 0; }, [group]);
  useFrame((state) => { for (const c of group.children) ((c as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uTime.value = state.clock.elapsedTime; });
  return <primitive object={group} />;
}

/**
 * Decision 057: a soft cone of light under every utility pole's street lamp, seen through the mist (like Stage 01's
 * floodlight beams). One merged additive mesh, drawn without fog; a few lamps flicker now and then for suspense.
 */
function LampCones() {
  const mesh = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    layout.poles.forEach((p, i) => {
      const hx = p.x + p.ox * 2.2, hz = p.z + p.oz * 2.2, top = 6.95;
      const g = new THREE.CylinderGeometry(0.25, 2.6, top, 16, 1, true).translate(hx, top / 2, hz);
      const n = g.getAttribute('position').count;
      const seed = new Float32Array(n).fill(((i * 0.618) % 1));
      g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      g.deleteAttribute('uv');
      parts.push(g.toNonIndexed());
    });
    const geo = parts.length ? mergeGeometries(parts, false)! : new THREE.BufferGeometry();
    parts.forEach((g) => g.dispose());
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#ffb257') } },
      vertexShader: /* glsl */ `
        attribute float aSeed; varying float vH; varying float vSeed; varying vec3 vN; varying vec3 vView; varying float vDist;
        void main() {
          vH = position.y / 6.95; vSeed = aSeed;
          vec4 w = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal); vView = normalize(cameraPosition - w.xyz);
          vec4 mv = viewMatrix * w; vDist = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uColor; varying float vH; varying float vSeed; varying vec3 vN; varying vec3 vView; varying float vDist;
        void main() {
          float edge = pow(abs(dot(normalize(vN), normalize(vView))), 1.2);   // soft sides
          float a = 0.34 * edge * smoothstep(0.0, 0.3, vH) * (0.45 + 0.55 * vH);
          // about one lamp in six flickers now and then
          float f = vSeed > 0.83 ? step(0.18, fract(sin(floor(uTime * 9.0 + vSeed * 50.0)) * 43758.5)) : 1.0;
          a *= mix(0.25, 1.0, f) * (1.0 - smoothstep(30.0, 70.0, vDist) * 0.7) * smoothstep(1.5, 5.0, vDist);
          gl_FragColor = vec4(uColor * a, a);
        }`,
    });
    const m = new THREE.Mesh(geo, mat);
    m.name = 'S02A_LAMP_CONES';
    m.renderOrder = 5;
    agawanMist.cones = layout.poles.length;
    return m;
  }, []);
  useEffect(() => () => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); agawanMist.cones = 0; }, [mesh]);
  useFrame((state) => { (mesh.material as THREE.ShaderMaterial).uniforms.uTime.value = state.clock.elapsedTime; });
  return <primitive object={mesh} />;
}

export function preloadAgawan() { /* built in code: nothing to download */ }
