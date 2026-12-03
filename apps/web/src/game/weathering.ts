// Decision 059 (owner, 3 Dec 2026): "Match all the obstacles texture to our overall environment. Currently it looks too
// separated and does not match the eerie, horror and thriller feels. Make sure all the assets in stage 1 and stage 2
// matches." Props were clean, saturated toy colours under a dark, misty night. This shader layer ages any standard
// material in place, from world position (no texture, no extra draw call): the paint is faded and desaturated, grime
// and damp climb from the ground, blotches of dirt and rust bloom on the surface, and rust streaks run down from
// the top. It keeps the colours readable (a red hazard still reads red), just old, wet and neglected. No horror
// imagery: only age and dirt (decision 008).
import type * as THREE from 'three';

export interface WeatherOpts {
  /** 0 = original colours, 1 = grey. */
  desat?: number;
  /** Overall darkening of the paint (1 = none). */
  dim?: number;
  /** Strength of grime, damp and rust (1 = default). */
  grime?: number;
  /** How high the damp line climbs (m). */
  damp?: number;
}

export function withWeathering(m: THREE.MeshStandardMaterial, o: WeatherOpts = {}): THREE.MeshStandardMaterial {
  const desat = (o.desat ?? 0.45).toFixed(3), dim = (o.dim ?? 0.78).toFixed(3), grime = (o.grime ?? 1).toFixed(3), damp = (o.damp ?? 0.7).toFixed(3);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.vertexShader = 'varying vec3 vWeatherP; varying vec3 vWeatherN;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
  {
    #ifdef USE_INSTANCING
      vec4 wpW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
      vWeatherN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
    #else
      vec4 wpW = modelMatrix * vec4(transformed, 1.0);
      vWeatherN = normalize(mat3(modelMatrix) * objectNormal);
    #endif
    vWeatherP = wpW.xyz;
  }`);
    sh.fragmentShader = `varying vec3 vWeatherP; varying vec3 vWeatherN;
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y); }
` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 P = vWeatherP, N = normalize(vWeatherN);
        // tri-planar-ish coordinate: walls use (x+z, y), tops use (x, z)
        vec2 hp = abs(N.y) > 0.6 ? P.xz : vec2(P.x + P.z, P.y);
        float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum), ${desat}) * ${dim};
        float n1 = wNoise(hp * 1.3), n2 = wNoise(hp * 4.1 + 7.0), n3 = wNoise(hp * 11.0 + 3.0);
        // grime blotches and fine dirt speckle
        float blotch = smoothstep(0.5, 0.9, n1 * 0.65 + n2 * 0.35);
        // damp and splashed dirt climbing from the wet ground
        float dampK = 1.0 - smoothstep(0.0, ${damp} * (0.7 + n2 * 0.6), P.y);
        // rust: patches on the paint, and streaks running down the sides from the top
        float streak = smoothstep(0.62, 0.95, wNoise(vec2(hp.x * 6.0, hp.y * 0.35))) * (1.0 - abs(N.y));
        float rust = smoothstep(0.68, 0.92, n2 * 0.6 + n3 * 0.4);
        vec3 rustC = vec3(0.33, 0.17, 0.09), dirtC = vec3(0.16, 0.14, 0.12);
        float g = ${grime};
        diffuseColor.rgb = mix(diffuseColor.rgb, rustC * (0.7 + n3 * 0.5), clamp((rust * 0.55 + streak * 0.35) * g, 0.0, 0.85));
        diffuseColor.rgb = mix(diffuseColor.rgb, dirtC, clamp((dampK * 0.6 + blotch * 0.3) * g, 0.0, 0.8));
        diffuseColor.rgb *= 0.9 + n3 * 0.15;
      }`).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + 0.15, 0.0, 1.0);`);
  };
  const key = m.customProgramCacheKey?.() ?? '';
  m.customProgramCacheKey = () => `${key}-weather-${desat}-${dim}-${grime}-${damp}`;
  return m;
}
