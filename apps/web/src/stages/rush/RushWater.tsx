// Jingle Rush: water on the road (decision 086, owner 17 Dec 2026: "Add a slippery area since its snowing add the
// physics water as well with the same render quality in stage 2"). The zones and their physics are shared
// (track.water, stepKart: deep water slows, slush is slippery for a while, no HUD). Here they are drawn:
//   - deep snowmelt: a dark, clear, mirror-like pool that reflects the sky (Fresnel), with wind ripples, rain-like
//     rings, a moving glint from the moon or the low sun, a darker wet rim, and a soft, irregular shoreline (no hard
//     polygon edge, the problem in the owner's reference picture);
//   - shallow slush: grey-blue melting snow, lumpy, with a wet sheen and small clear pools in it.
// One small grid mesh per zone with one shared shader per kind (2 draw calls), fogged like the rest of the course.
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleAt } from '@cn-trials/shared';
import { useQuality } from '../../game/quality.ts';
import { rushNight } from './RushArt.tsx';
import { rushTrack as track } from './rushClient.ts';

export const rushWaterStatus = { zones: 0, verts: 0 };

/** Extra margin (m) round each zone for the soft shore (the physics zone is the inner part). */
const MARGIN = 1.6;

function zoneGeometry(z: (typeof track.water)[number], step: number): THREE.BufferGeometry {
  const s0 = z.s0 - MARGIN, s1 = z.s1 + MARGIN, l0 = z.lat0 - MARGIN, l1 = z.lat1 + MARGIN; // the box round the blob
  const ns = Math.max(2, Math.ceil((s1 - s0) / step)), nl = Math.max(2, Math.ceil((l1 - l0) / step));
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= ns; i++) {
    const s = s0 + ((s1 - s0) * i) / ns;
    const p = sampleAt(track, s);
    for (let j = 0; j <= nl; j++) {
      const lat = l0 + ((l1 - l0) * j) / nl;
      pos.push(p.x + p.lx * lat, p.y + 0.075, p.z + p.lz * lat);
      // uv: x = across, y = along, both 0..1 over the padded zone; the world position drives the ripples
      uv.push(j / nl, i / ns);
    }
  }
  for (let i = 0; i < ns; i++) for (let j = 0; j < nl; j++) {
    const a = i * (nl + 1) + j, b = a + nl + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // per-blob (decision 089): its radii across and along (m) and the seed of its shape (the same as the physics)
  const n = pos.length / 3;
  g.setAttribute('aZone', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [z.rl, z.ra, z.seed]).flat(), 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

const VERT = /* glsl */ `
  attribute vec3 aZone;
  varying vec2 vUv; varying vec3 vW; varying vec3 vZone;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv; vZone = aZone;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const COMMON = /* glsl */ `
  uniform float uTime, uNight; uniform vec3 uSkyTop, uSkyLow, uSun; uniform float uSlush;
  varying vec2 vUv; varying vec3 vW; varying vec3 vZone;
  #include <fog_pars_fragment>
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
  }
  // Decision 091 (owner: water detail may go from 100% to 70%): three octaves (was four; the fourth added 1/16 of
  // the amplitude, under the shore's soft fade), rescaled to the same 0..1 range.
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s * 1.1428; }
  // the shore (decision 089): the same wobbly round blob as the physics (blobEdge in track.ts), a little noise on
  // the edge, faded softly (never a square, never a hard polygon edge)
  float shore(out float rim) {
    vec2 r = vZone.xy;                                      // radii across, along (m)
    vec2 m = (vUv - 0.5) * 2.0 * (r * 1.25 + ${MARGIN.toFixed(1)}); // metres from the middle
    vec2 q = m / r;
    float a = atan(q.y, q.x), sd = vZone.z;
    float edge = 1.0 + 0.13 * sin(3.0 * a + sd) + 0.07 * sin(5.0 * a + 1.7 * sd) + 0.05 * sin(2.0 * a + 0.6 * sd);
    float d = (length(q) - edge) * min(r.x, r.y);           // signed distance (m), < 0 inside
    d += (fbm(vW.xz * 0.9 + sd) - 0.5) * 0.6 + (vnoise(vW.xz * 2.6 + sd) - 0.5) * 0.25;
    rim = 1.0 - smoothstep(-0.1, 0.9, d);                   // the wet, darker ground round the water
    return 1.0 - smoothstep(-0.5, 0.15, d);
  }
  vec3 sky(vec3 r) { return mix(uSkyLow, uSkyTop, smoothstep(0.0, 0.6, r.y)); }
`;

const DEEP_FRAG = /* glsl */ `
  ${COMMON}
  void main() {
    float rim; float w = shore(rim);
    if (rim < 0.003) discard;
    vec2 p = vW.xz;
    // wind ripples (two moving noise layers) and a few spreading rings, as a bumped normal
    float t = uTime;
    // decision 091: each ripple slope from three samples (the centre one shared), not four
    vec2 b1 = p * 1.6 + vec2(t * 0.35, t * 0.2), b2 = p * 4.3 - vec2(t * 0.6, t * 0.45);
    float c1 = vnoise(b1), c2 = vnoise(b2);
    vec2 g1 = vec2(c1 - vnoise(b1 + vec2(0.37, 0.0)), c1 - vnoise(b1 + vec2(0.0, 0.37)));
    vec2 g2 = vec2(c2 - vnoise(b2 + vec2(0.21, 0.0)), c2 - vnoise(b2 + vec2(0.0, 0.21)));
    vec2 cell = floor(p * 0.6); vec2 c = (cell + vec2(h21(cell), h21(cell + 3.1))) / 0.6;
    float ph = fract(t * 0.45 + h21(cell + 9.0)); float rd = length(p - c);
    float ring = sin((rd - ph * 2.2) * 18.0) * smoothstep(0.35, 0.0, abs(rd - ph * 2.2)) * (1.0 - ph);
    vec3 n = normalize(vec3((g1.x * 0.9 + g2.x * 0.45) * 0.8 + ring * 0.05 * (p.x - c.x) / max(rd, 0.01), 1.0, (g1.y * 0.9 + g2.y * 0.45) * 0.8 + ring * 0.05 * (p.y - c.y) / max(rd, 0.01)));
    vec3 v = normalize(cameraPosition - vW);
    vec3 r = reflect(-v, n);
    float fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 deepCol = mix(vec3(0.03, 0.10, 0.15), vec3(0.008, 0.025, 0.05), uNight);
    vec3 col = mix(deepCol, sky(r) * 1.1, clamp(fres * 1.3 + 0.08, 0.0, 1.0));
    float spec = pow(max(dot(r, normalize(uSun)), 0.0), 220.0);
    col += spec * mix(vec3(1.0, 0.93, 0.8), vec3(0.75, 0.85, 1.0), uNight) * 2.2;
    // the wet rim: darker, glossier snow round the water
    vec3 wetRim = mix(vec3(0.55, 0.62, 0.7), vec3(0.12, 0.17, 0.24), uNight);
    float a = max(w, rim * 0.42);
    col = mix(wetRim, col, w);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

const SLUSH_FRAG = /* glsl */ `
  ${COMMON}
  void main() {
    float rim; float w = shore(rim);
    if (rim < 0.003) discard;
    vec2 p = vW.xz;
    // slush: floating clumps of grey-white melting snow in a thin film of icy water
    float lump = fbm(p * 1.5 + vZone.z) * 0.75 + vnoise(p * 5.0) * 0.25;
    float clump = smoothstep(0.5, 0.6, lump);
    vec3 v = normalize(cameraPosition - vW);
    vec2 rp = vec2(vnoise(p * 3.0 + uTime * 0.25) - 0.5, vnoise(p * 3.0 + 5.0 - uTime * 0.2) - 0.5);
    vec3 nWater = normalize(vec3(rp.x * 0.25, 1.0, rp.y * 0.25));
    vec3 nSnow = normalize(vec3((vnoise(p * 7.0) - 0.5) * 0.9, 1.0, (vnoise(p * 7.0 + 4.0) - 0.5) * 0.9));
    vec3 n = normalize(mix(nWater, nSnow, clump));
    vec3 r = reflect(-v, n);
    float fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 film = mix(vec3(0.20, 0.30, 0.37), vec3(0.03, 0.06, 0.10), uNight);
    vec3 snow = mix(mix(vec3(0.72, 0.78, 0.84), vec3(0.90, 0.93, 0.96), vnoise(p * 4.0)), mix(vec3(0.20, 0.26, 0.34), vec3(0.28, 0.34, 0.42), vnoise(p * 4.0)), uNight);
    vec3 col = mix(film, snow, clump);
    col = mix(col, sky(r), fres * mix(0.95, 0.35, clump));
    float spec = pow(max(dot(r, normalize(uSun)), 0.0), mix(180.0, 30.0, clump));
    col += spec * mix(vec3(1.0, 0.95, 0.85), vec3(0.75, 0.85, 1.0), uNight) * mix(1.8, 0.35, clump);
    vec3 wetRim = mix(vec3(0.50, 0.57, 0.64), vec3(0.10, 0.15, 0.21), uNight);
    float a = max(w * mix(0.82, 1.0, clump), rim * 0.4);
    col = mix(wetRim, col, w);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/** Sky colours for the reflections, day and night (close to RushSky's dome). */
const SKY = { dTop: new THREE.Color('#5d7fb0'), dLow: new THREE.Color('#c9d8e8'), nTop: new THREE.Color('#0b2140'), nLow: new THREE.Color('#2b4960') };

export function RushWater() {
  const tier = useQuality();
  const o = useMemo(() => {
    const step = tier === 'low' ? 1.0 : 0.6;
    const uniforms = () => ({
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: { value: 0 }, uNight: { value: 0 }, uSlush: { value: 0 },
      uSkyTop: { value: SKY.dTop.clone() }, uSkyLow: { value: SKY.dLow.clone() }, uSun: { value: new THREE.Vector3(-0.5, 0.45, 0.6) },
    });
    const mat = (frag: string) => new THREE.ShaderMaterial({ uniforms: uniforms(), vertexShader: VERT, fragmentShader: frag, transparent: true, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const deep = mat(DEEP_FRAG), slush = mat(SLUSH_FRAG);
    const group = new THREE.Group();
    group.name = 'RUSH_WATER';
    let verts = 0;
    for (const isDeep of [true, false]) {
      const parts = track.water.map((z) => (z.deep === isDeep ? zoneGeometry(z, step) : null)).filter((g): g is THREE.BufferGeometry => !!g);
      if (!parts.length) continue;
      const g = mergeGeometries(parts)!; // one draw call per kind
      for (const p of parts) p.dispose();
      g.computeBoundingSphere();
      verts += g.getAttribute('position').count;
      const m = new THREE.Mesh(g, isDeep ? deep : slush);
      m.name = isDeep ? 'RUSH_WATER_DEEP' : 'RUSH_WATER_SLUSH';
      m.renderOrder = 1;
      group.add(m);
    }
    rushWaterStatus.zones = track.water.length; rushWaterStatus.verts = verts;
    return { group, deep, slush };
  }, [tier]);
  useEffect(() => () => {
    for (const c of o.group.children) (c as THREE.Mesh).geometry.dispose();
    o.deep.dispose(); o.slush.dispose();
  }, [o]);
  useFrame((state) => {
    const n = rushNight.n;
    for (const m of [o.deep, o.slush]) {
      const u = m.uniforms;
      u.uTime.value = state.clock.elapsedTime;
      u.uNight.value = n;
      u.uSkyTop.value.copy(SKY.dTop).lerp(SKY.nTop, n);
      u.uSkyLow.value.copy(SKY.dLow).lerp(SKY.nLow, n);
      // the glint: the low warm sun by day, the moon (high, behind) at night
      u.uSun.value.set(-0.55 + 0.1 * n, 0.35 + 0.25 * n, 0.65 - 0.2 * n);
    }
  });
  return <primitive object={o.group} />;
}
