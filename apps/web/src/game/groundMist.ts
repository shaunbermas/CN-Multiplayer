// Ground mist without lines (decision 081; owner, 17 Dec 2026: "avoid having lines or container that can be seen on
// effects", with a screenshot of the Stage 01 mist sheet cutting across a contestant's hips).
//
// Mist drawn as flat transparent sheets always shows a hard line wherever a sheet passes through a contestant, an
// obstacle or the horizon. This replaces the sheets with mist computed inside every lit material's fog step: the
// amount of an exponential height layer (thick at the ground, gone by head height) that lies along the eye ray
// to each pixel, broken into drifting-free patches by world-space noise. Feet sink into it, heads stay clear, and
// nothing in the scene has an edge to show. No extra meshes, draw calls or passes: it replaces up to eleven
// screen-sized transparent sheets, so it is also cheaper on weak GPUs.
//
// No uniforms are needed. A stage turns the layer on by giving its FogExp2 a NEGATIVE density: exp2 fog squares the
// density, so the ordinary distance fog is unchanged, and the sign is the switch. Stages with a positive density
// (every other stage) get exactly the stock three.js fog. The chunks are patched once, before any program compiles.
import * as THREE from 'three';

/** Mist layer settings, baked into the shader (Stage 01 is the only stage that turns it on). */
export const GROUND_MIST = {
  /** Extinction per metre at ground level. */
  density: 0.065,
  /** Height (m) over which the layer thins by a factor of e. */
  falloff: 1.0,
  /** Mist colour relative to the fog colour (lit by the floodlights, it reads lighter than the fog). */
  tint: 1.6,
  /** Never more opaque than this, so lamps and silhouettes still read through it. */
  max: 0.65,
};

const f = (v: number) => v.toFixed(4);

let patched = false;
export function installGroundMist(): void {
  if (patched) return;
  patched = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorld;
#endif
`;
  // World position from the view-space position every lit shader already has (works for instanced and skinned
  // meshes and points alike): the view matrix is rigid, so its inverse is the transpose of its rotation.
  C.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorld = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);
#endif
`;
  C.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
    float gmHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float gmNoise(vec2 p) { vec2 i = floor(p), q = fract(p); q = q * q * (3.0 - 2.0 * q);
      return mix(mix(gmHash(i), gmHash(i + vec2(1.0, 0.0)), q.x), mix(gmHash(i + vec2(0.0, 1.0)), gmHash(i + vec2(1.0, 1.0)), q.x), q.y); }
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;
  C.fog_fragment = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
  #ifdef FOG_EXP2
  if ( fogDensity < 0.0 ) {
    vec3 gmRd = vFogWorld - cameraPosition;
    float gmL = max( length( gmRd ), 1e-3 );
    gmRd /= gmL;
    // patches: denser banks and thinner gaps across the yard, fixed in the world
    vec2 gmP = mix( cameraPosition.xz, vFogWorld.xz, 0.75 );
    float gmPatch = 0.45 + gmNoise( gmP * 0.045 + 3.7 ) * 0.8 + gmNoise( gmP * 0.16 ) * 0.35;
    // optical depth of the exponential layer along the ray, closed form
    float gmB = ${f(1 / GROUND_MIST.falloff)};
    float gmDy = gmRd.y * gmB;
    float gmT = abs( gmDy ) > 1e-4 ? ( 1.0 - exp( - gmL * gmDy ) ) / gmDy : gmL;
    float gmTau = ${f(GROUND_MIST.density)} * gmPatch * exp( - max( cameraPosition.y, 0.0 ) * gmB ) * gmT;
    float gmA = ( 1.0 - exp( - gmTau ) ) * smoothstep( 1.0, 7.0, gmL );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * ${f(GROUND_MIST.tint)}, min( gmA, ${f(GROUND_MIST.max)} ) );
  }
  #endif
#endif
`;
}

installGroundMist();
