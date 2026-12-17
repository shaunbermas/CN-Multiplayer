// Decision 077 (owner, 16 Dec 2026: "overall the powerups or any effects, make it more realistic same as the ice frozen
// effect. I do not see any speeding booster effect when I use those"): shader materials for the power-up effects.
// Every one works on an InstancedMesh (one draw call per effect for all 30 karts) and is additive, so it glows in the
// fog and at night without lighting cost.
//   energyShell  a soap-bubble / snow-globe shell: bright fresnel rim, a thin-film rainbow sheen that drifts, faint
//                hexagon cells (shield) or drifting snow specks (globe) inside, nearly clear in the middle
//   flameCone    a boost flame: white-hot at the nozzle, gold to peppermint pink at the tip, flickering per instance
//   shockwave    the Jingle Bell Pulse: a ring of air that grows and fades, brightest at its leading edge
import * as THREE from 'three';

const INST = /* glsl */ `
  #ifdef USE_INSTANCING
    mat4 im = modelMatrix * instanceMatrix;
  #else
    mat4 im = modelMatrix;
  #endif`;

export function energyShell(opts: { color: string; rim: string; kind: 'shield' | 'globe'; strength?: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: `RUSH_FX_${opts.kind.toUpperCase()}`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(opts.color) }, uRim: { value: new THREE.Color(opts.rim) }, uStrength: { value: opts.strength ?? 1 }, uGlobe: { value: opts.kind === 'globe' ? 1 : 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vL; varying float vSeed;
      void main() {
        ${INST}
        vec4 wp = im * vec4(position, 1.0);
        vN = normalize(mat3(im) * normal);
        vV = cameraPosition - wp.xyz;
        vL = position;
        vSeed = im[3].x * 0.13 + im[3].z * 0.07;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uStrength, uGlobe; uniform vec3 uColor, uRim;
      varying vec3 vN; varying vec3 vV; varying vec3 vL; varying float vSeed;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        float ndv = abs(dot(n, normalize(vV)));
        float fres = pow(1.0 - ndv, 2.6);
        // thin-film sheen: the hue slides with the view angle and time, like a soap bubble
        float film = ndv * 6.0 + uTime * 0.6 + vSeed + vL.y * 1.5;
        vec3 sheen = 0.5 + 0.5 * cos(6.2832 * (vec3(0.0, 0.33, 0.67) + film * 0.15));
        vec3 col = uRim * fres * 1.4 + sheen * fres * 0.35 + uColor * 0.05;
        vec3 d = normalize(vL);
        float lon = atan(d.z, d.x), lat = asin(clamp(d.y, -1.0, 1.0));
        if (uGlobe < 0.5) {
          // shield: faint hexagon-ish cells that ripple when the shield is fresh
          vec2 g = vec2(lon * 3.0, lat * 3.4);
          vec2 cell = fract(g) - 0.5;
          float edge = smoothstep(0.42, 0.5, max(abs(cell.x) * 1.15 + abs(cell.y) * 0.6, abs(cell.y) * 1.2));
          float wave = 0.5 + 0.5 * sin(lat * 6.0 - uTime * 3.0);
          col += uColor * edge * (0.12 + 0.25 * wave) * (0.3 + fres);
        } else {
          // snow globe: snow specks swirling inside, a frosted cap of glow at the base
          vec2 g = vec2(lon * 9.0 + uTime * 0.5, lat * 9.0 + uTime * 0.9);
          float sp = step(0.93, h21(floor(g))) * smoothstep(0.35, 0.0, length(fract(g) - 0.5));
          col += vec3(1.0) * sp * 0.5 + uColor * smoothstep(-0.2, -0.9, d.y) * 0.25;
        }
        gl_FragColor = vec4(col * uStrength, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** A unit flame cone: base at z = 0, tip at z = 1 (scaled per instance), pointing backwards out of the exhaust. */
export function flameGeometry(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(1, 1, 12, 4, true);
  g.rotateX(-Math.PI / 2); // tip to +z
  g.translate(0, 0, 0.5);
  return g;
}

export function flameCone(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'RUSH_FX_FLAMES',
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vU; varying vec3 vN; varying vec3 vV; varying float vSeed; varying float vA;
      void main() {
        ${INST}
        vU = position.z;
        vSeed = fract(im[3].x * 0.37 + im[3].z * 0.11);
        vec4 wp = im * vec4(position, 1.0);
        vN = normalize(mat3(im) * normal);
        vV = cameraPosition - wp.xyz;
        vA = atan(position.y, position.x);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying float vU; varying vec3 vN; varying vec3 vV; varying float vSeed; varying float vA;
      void main() {
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        // core: bright where you look through the middle of the flame, soft at its silhouette
        float body = smoothstep(0.05, 0.7, ndv);
        float lick = 0.75 + 0.25 * sin(vA * 5.0 + uTime * 40.0 + vSeed * 20.0) * sin(vU * 18.0 - uTime * 55.0);
        float fade = (1.0 - smoothstep(0.15, 1.0, vU)) * smoothstep(0.0, 0.06, vU);
        vec3 hot = vec3(1.0, 0.85, 0.45), gold = vec3(1.0, 0.32, 0.02), pink = vec3(0.9, 0.03, 0.14); // linear (sRGB applied after)
        vec3 col = mix(hot, gold, smoothstep(0.0, 0.22, vU));
        col = mix(col, pink, smoothstep(0.35, 0.9, vU));
        // additive light washes out on bright snow: keep the colour deep and let the core carry the brightness
        gl_FragColor = vec4(col * body * lick * fade * mix(1.3, 0.9, vU), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** An open cylinder from y = 0 to y = 1, radius 1: scaled per instance into the Pulse shockwave. */
export function shockGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true);
  g.translate(0, 0.5, 0);
  return g;
}

export function shockwave(color: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'RUSH_FX_PULSE',
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uColor: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `
      varying float vH; varying float vLife; varying vec3 vN; varying vec3 vV;
      void main() {
        ${INST}
        vH = position.y; vLife = 0.0;
        #ifdef USE_INSTANCING
          vLife = clamp(instanceMatrix[1][1] / 2.6, 0.0, 1.0); // the ring is tall when young (height 2.6 at birth)
        #endif
        vec4 wp = im * vec4(position, 1.0);
        vN = normalize(mat3(im) * normal);
        vV = cameraPosition - wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; varying float vH; varying float vLife; varying vec3 vN; varying vec3 vV;
      void main() {
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        float rim = pow(1.0 - ndv, 1.5);
        float up = (1.0 - vH) * (1.0 - vH);
        vec3 col = mix(uColor, vec3(1.0), up * 0.25) * (0.2 + rim) * up * (0.3 + vLife);
        gl_FragColor = vec4(col * 0.8, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** Full-screen speed lines (clip-space quad, no camera parenting): streaks rushing out from the centre while you boost. */
export function speedLines(): THREE.Mesh {
  const g = new THREE.PlaneGeometry(2, 2);
  const m = new THREE.ShaderMaterial({
    name: 'RUSH_FX_SPEEDLINES',
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0 }, uAspect: { value: 1.6 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform float uTime, uAmount, uAspect; varying vec2 vUv;
      float h11(float p){ return fract(sin(p * 127.1) * 43758.5453); }
      void main() {
        vec2 p = (vUv - vec2(0.5, 0.47)) * vec2(uAspect, 1.0);
        float r = length(p), a = atan(p.y, p.x);
        float lanes = 150.0;
        float id = floor((a / 6.2832 + 0.5) * lanes);
        float rnd = h11(id), rnd2 = h11(id + 17.0);
        // each lane has a short streak flying outwards at its own speed
        float head = fract(uTime * (1.4 + rnd * 1.8) + rnd2);
        float rr = 0.25 + head * 1.1;
        float streak = smoothstep(0.0, 0.03, r - (rr - 0.28 - rnd * 0.2)) * smoothstep(0.02, 0.0, r - rr);
        float thin = 1.0 - smoothstep(0.0, 0.3, abs(fract((a / 6.2832 + 0.5) * lanes) - 0.5) * 2.0);
        // decision 086 (owner: "avoid having lines ... that can be seen on effects"): only a few faint streaks, at
        // the edges of the screen, like air rushing past, not a comic-book burst over the road
        float show = step(0.72, rnd) * smoothstep(0.5, 0.95, r);
        // a soft cold rush of air round the edges of the screen
        float edge = smoothstep(0.55, 1.05, r) * 0.18;
        vec3 col = vec3(0.92, 0.97, 1.0) * (streak * thin * show * 0.22 + edge);
        gl_FragColor = vec4(col * uAmount, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'RUSH_SPEED_LINES';
  mesh.frustumCulled = false;
  mesh.renderOrder = 999;
  mesh.visible = false;
  return mesh;
}
