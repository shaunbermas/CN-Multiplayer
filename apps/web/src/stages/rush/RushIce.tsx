// Jingle Rush thin ice (owner, 15 Dec 2026 4:59 PM: "They should fall into the water when they fall in the crack of
// ice ... Make it more realistic crack of ice like an actual game logic effect. Check the ice effect you did on stage 1.
// I want that kind of ice. Maybe after falling, they float and freeze similar to stage 1 then de-freeze after 2 seconds").
//
// 7:03 PM: "When one player enters this ice obstacle, when he's done passing through, the ice behind him should start
// to fall slowly so other players will fall. So only 1 player will be able to pass this".
//
// The room decides everything (RUSH.thinIce, rush.ts): who crosses first, how far the ice has fallen in and who sinks.
// This file draws it, in three draw calls for all the patches:
//   - slabs: each patch is a sheet of faceted ice plates in the Stage 01 ice style (glassy blue, flat facets, a bright
//     cold rim), cut along jagged lines. Behind the first kart the plates tip, sink and slide under one by one from
//     the near end, and rise back together when the hole freezes over.
//   - cracks: the same jagged lines (plus hairline branches) run along the patch with the first kart: a white
//     fracture with a dark shadow, so they read on pale and on blue ice.
//   - water: dark icy water under the plates, shown where the ice has fallen in.
// The sunk karts float frozen in the Stage 01 ice block (game/ice.ts, drawn by Scene.tsx; poses in KartFleet.tsx).
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RUSH, sampleAt } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { rushTrack as track } from './rushClient.ts';
import { rushSound } from './rushAudio.ts';

/** Test hook: how cracked (0..1) and how broken (0..1) each patch is drawn this frame. */
export const rushIce = { levels: [] as number[], broken: [] as number[], plates: 0 };

const SLAB_TOP = 0.09, SLAB_DEPTH = 0.3, WATER_Y = 0.02;

function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type UV = [number, number];

/** A patch cut into plates: a jittered grid whose shared edges are jagged polylines (both plates use the same line). */
function cutPatch(zi: number) {
  const z = track.ice[zi];
  const mid = sampleAt(track, (z.s0 + z.s1) / 2);
  const v0 = Math.max(z.lat0, -mid.half + 0.7), v1 = Math.min(z.lat1, mid.half - 0.7);
  const r = rand(0x1ce + zi * 7919);
  const nu = Math.max(3, Math.round((z.s1 - z.s0) / 4.2)), nv = Math.max(2, Math.round((v1 - v0) / 3.6));
  const du = (z.s1 - z.s0) / nu, dv = (v1 - v0) / nv;
  const C: UV[][] = [];
  for (let i = 0; i <= nu; i++) {
    C.push([]);
    for (let j = 0; j <= nv; j++) {
      const ju = i > 0 && i < nu ? (r() - 0.5) * du * 0.55 : 0, jv = j > 0 && j < nv ? (r() - 0.5) * dv * 0.55 : 0;
      C[i].push([z.s0 + i * du + ju, v0 + j * dv + jv]);
    }
  }
  // jagged line between two corners (interior edges only; the patch border stays straight)
  const edges = new Map<string, UV[]>();
  const edge = (a: [number, number], b: [number, number], border: boolean): UV[] => {
    const key = `${a}|${b}`;
    let e = edges.get(key);
    if (!e) {
      const A = C[a[0]][a[1]], B = C[b[0]][b[1]];
      e = [A];
      if (!border) {
        const len = Math.hypot(B[0] - A[0], B[1] - A[1]), nx = -(B[1] - A[1]) / len, ny = (B[0] - A[0]) / len;
        const n = 3;
        for (let k = 1; k < n; k++) {
          const t = k / n + (r() - 0.5) * 0.12, off = (r() - 0.5) * len * 0.22;
          e.push([A[0] + (B[0] - A[0]) * t + nx * off, A[1] + (B[1] - A[1]) * t + ny * off]);
        }
      }
      e.push(B);
      edges.set(key, e);
    }
    return e;
  };
  const plates: UV[][] = [];
  const lines: { pts: UV[]; border: boolean }[] = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const bottom = edge([i, j], [i + 1, j], j === 0);
    const right = edge([i + 1, j], [i + 1, j + 1], i + 1 === nu);
    const top = edge([i, j + 1], [i + 1, j + 1], j + 1 === nv);
    const left = edge([i, j], [i, j + 1], i === 0);
    const poly: UV[] = [...bottom.slice(0, -1), ...right.slice(0, -1), ...[...top].reverse().slice(0, -1), ...[...left].reverse().slice(0, -1)];
    plates.push(poly);
  }
  for (const [key, pts] of edges) {
    const [a, b] = key.split('|').map((x) => x.split(',').map(Number));
    const border = (a[0] === b[0] && (a[0] === 0 || a[0] === nu)) || (a[1] === b[1] && (a[1] === 0 || a[1] === nv));
    lines.push({ pts, border });
  }
  // hairline branches inside the plates: short forks off the plate middle (they crack but never split)
  for (const poly of plates) {
    const c = poly.reduce((a, p) => [a[0] + p[0] / poly.length, a[1] + p[1] / poly.length], [0, 0]) as UV;
    const n = 1 + Math.floor(r() * 2);
    for (let k = 0; k < n; k++) {
      const p = poly[Math.floor(r() * poly.length)];
      const t0 = 0.15 + r() * 0.25, t1 = 0.6 + r() * 0.3;
      const a: UV = [p[0] + (c[0] - p[0]) * 0, p[1] + (c[1] - p[1]) * 0];
      const m: UV = [p[0] + (c[0] - p[0]) * t0 + (r() - 0.5) * 0.6, p[1] + (c[1] - p[1]) * t0 + (r() - 0.5) * 0.6];
      const e: UV = [p[0] + (c[0] - p[0]) * t1 + (r() - 0.5) * 0.9, p[1] + (c[1] - p[1]) * t1 + (r() - 0.5) * 0.9];
      lines.push({ pts: [a, m, e], border: false });
    }
  }
  return { z, mid, plates, lines, centre: [(z.s0 + z.s1) / 2, (v0 + v1) / 2] as UV, span: Math.hypot((z.s1 - z.s0) / 2, (v1 - v0) / 2), v0, v1 };
}

/** Course (s, lat) to world. */
function world(u: number, v: number): [number, number, number] {
  const p = sampleAt(track, u);
  return [p.x + p.lx * v, p.y, p.z + p.lz * v];
}

function buildIce() {
  const cuts = track.ice.map((_, i) => cutPatch(i));
  // ---- plates
  const pos: number[] = [], piv: number[] = [], rnd: number[] = [], zone: number[] = [];
  const r = rand(4242);
  let plates = 0;
  cuts.forEach((cut, zi) => {
    for (const poly of cut.plates) {
      plates++;
      const W = poly.map(([u, v]) => world(u, v));
      const cx = W.reduce((a, p) => a + p[0], 0) / W.length, cz = W.reduce((a, p) => a + p[2], 0) / W.length, cy = W.reduce((a, p) => a + p[1], 0) / W.length;
      const pr = [r(), r(), r()];
      // where the plate sits along the patch (0 = near end): the ice falls in from the near end behind the first kart
      const uc = poly.reduce((a, p) => a + p[0], 0) / poly.length;
      const along = Math.max(0, Math.min(0.99, (uc - cut.z.s0) / (cut.z.s1 - cut.z.s0)));
      const push = (p: number[]) => { pos.push(p[0], p[1], p[2]); piv.push(cx, cy + SLAB_TOP, cz); rnd.push(pr[0], pr[1], pr[2]); zone.push(zi + along); };
      // shrink each plate a hair so neighbours never z-fight, and bevel the top edge down a little (soft, glassy)
      const inset = (p: number[], k: number) => [cx + (p[0] - cx) * k, p[1], cz + (p[2] - cz) * k];
      for (let k = 0; k < W.length; k++) {
        const a = inset(W[k], 0.985), b = inset(W[(k + 1) % W.length], 0.985);
        const at = [a[0], a[1] + SLAB_TOP, a[2]], bt = [b[0], b[1] + SLAB_TOP, b[2]];
        const ai = inset(W[k], 0.9), bi = inset(W[(k + 1) % W.length], 0.9);
        const ait = [ai[0], ai[1] + SLAB_TOP + 0.025, ai[2]], bit = [bi[0], bi[1] + SLAB_TOP + 0.025, bi[2]];
        // top (fan from the middle, slightly domed), bevel ring, side wall
        push([cx, cy + SLAB_TOP + 0.035, cz]); push(ait); push(bit);
        push(ait); push(at); push(bt); push(ait); push(bt); push(bit);
        const ab = [a[0], a[1] + SLAB_TOP - SLAB_DEPTH, a[2]], bb = [b[0], b[1] + SLAB_TOP - SLAB_DEPTH, b[2]];
        push(at); push(ab); push(bb); push(at); push(bb); push(bt);
      }
    }
  });
  const slabGeo = new THREE.BufferGeometry();
  slabGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  slabGeo.setAttribute('aPiv', new THREE.Float32BufferAttribute(piv, 3));
  slabGeo.setAttribute('aRnd', new THREE.Float32BufferAttribute(rnd, 3));
  slabGeo.setAttribute('aZone', new THREE.Float32BufferAttribute(zone, 1));
  // fix the winding so every face points out (the fans above are built in the course's handedness)
  fixWinding(slabGeo);
  slabGeo.computeVertexNormals();
  slabGeo.computeBoundingSphere();

  // ---- crack lines: a dark shadow strip and a white fracture strip along every line
  const cp: number[] = [], cOrder: number[] = [], cZone: number[] = [], cCore: number[] = [], cAcross: number[] = [];
  cuts.forEach((cut, zi) => {
    for (const ln of cut.lines) {
      if (ln.border) continue;
      for (let k = 0; k < ln.pts.length - 1; k++) {
        const [u0, v0] = ln.pts[k], [u1, v1] = ln.pts[k + 1];
        const A = world(u0, v0), B = world(u1, v1);
        const dx = B[0] - A[0], dz = B[2] - A[2], len = Math.hypot(dx, dz) || 1;
        const nx = -dz / len, nz = dx / len;
        // the crack front runs along the patch with the first kart (plus a little wobble across)
        const ord = (u: number, v: number) => Math.max(0, Math.min(1, (u - cut.z.s0) / (cut.z.s1 - cut.z.s0) + Math.abs(v - cut.centre[1]) * 0.006));
        const oA = ord(u0, v0), oB = ord(u1, v1);
        for (const [w, core, lift] of [[0.2, 0, 0.004], [0.06, 1, 0.008]] as const) {
          const q = (P: number[], s: number) => [P[0] + nx * w * s, P[1] + SLAB_TOP + 0.04 + lift, P[2] + nz * w * s];
          const quad = [[q(A, -1), oA, -1], [q(A, 1), oA, 1], [q(B, 1), oB, 1], [q(A, -1), oA, -1], [q(B, 1), oB, 1], [q(B, -1), oB, -1]] as const;
          for (const [P, o, s] of quad) { cp.push(P[0], P[1], P[2]); cOrder.push(o); cZone.push(zi); cCore.push(core); cAcross.push(s); }
        }
      }
    }
  });
  const crackGeo = new THREE.BufferGeometry();
  crackGeo.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
  crackGeo.setAttribute('aOrder', new THREE.Float32BufferAttribute(cOrder, 1));
  crackGeo.setAttribute('aZone', new THREE.Float32BufferAttribute(cZone, 1));
  crackGeo.setAttribute('aCore', new THREE.Float32BufferAttribute(cCore, 1));
  crackGeo.setAttribute('aAcross', new THREE.Float32BufferAttribute(cAcross, 1));
  crackGeo.computeBoundingSphere();

  // ---- water under the plates
  const wp: number[] = [], wuv: number[] = [], wz: number[] = [];
  cuts.forEach((cut, zi) => {
    const z = cut.z;
    for (let s = z.s0; s < z.s1; s += 2) {
      const t = Math.min(z.s1, s + 2);
      const P = [world(s, cut.v1 + 0.2), world(s, cut.v0 - 0.2), world(t, cut.v0 - 0.2), world(s, cut.v1 + 0.2), world(t, cut.v0 - 0.2), world(t, cut.v1 + 0.2)];
      const UVs = [[s, cut.v1], [s, cut.v0], [t, cut.v0], [s, cut.v1], [t, cut.v0], [t, cut.v1]];
      P.forEach((p, k) => { wp.push(p[0], p[1] + WATER_Y, p[2]); wuv.push(UVs[k][0], UVs[k][1]); wz.push(zi + Math.min(0.999, (UVs[k][0] - z.s0) / (z.s1 - z.s0))); });
    }
  });
  const waterGeo = new THREE.BufferGeometry();
  waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
  waterGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wuv, 2));
  waterGeo.setAttribute('aZone', new THREE.Float32BufferAttribute(wz, 1));
  waterGeo.computeBoundingSphere();
  return { cuts, slabGeo, crackGeo, waterGeo, plates };
}

/** Make every triangle face away from its plate's middle (sides) or up (tops). */
function fixWinding(g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute, v = g.getAttribute('aPiv') as THREE.BufferAttribute;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    n.subVectors(b, a).cross(o.subVectors(c, a));
    m.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    o.set(v.getX(i), v.getY(i) - SLAB_DEPTH / 2, v.getZ(i));
    if (n.dot(m.sub(o)) < 0) { p.setXYZ(i + 1, c.x, c.y, c.z); p.setXYZ(i + 2, b.x, b.y, b.z); }
  }
}

const N = 4; // shader uniform slots (the course has three patches)

function slabMaterial(u: { uBreak: { value: number[] }; uTime: { value: number } }): THREE.MeshStandardMaterial {
  // Stage 01's ice (game/ice.ts): glassy blue, flat facets, a bright cold rim; opaque here so the plates sort simply
  const m = new THREE.MeshStandardMaterial({ color: '#a9dcf7', emissive: '#2f86c8', emissiveIntensity: 0.36, roughness: 0.05, metalness: 0.18, flatShading: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uBreak = u.uBreak; sh.uniforms.uTime = u.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uBreak[${N}]; uniform float uTime;
        attribute vec3 aPiv; attribute vec3 aRnd; attribute float aZone;
        varying float vDepth;`)
      .replace('#include <beginnormal_vertex>', `
        int zi = int(floor(aZone));
        float fall = 0.0;
        for (int i = 0; i < ${N}; i++) if (i == zi) fall = uBreak[i];
        // this plate goes once the collapse front has passed it, slowly: it tips, sinks and slides under
        float brk = clamp((fall - fract(aZone)) / 0.22, 0.0, 1.0);
        brk = brk * brk * (3.0 - 2.0 * brk);
        float ang = brk * (0.12 + 0.35 * aRnd.x) * (aRnd.y > 0.5 ? 1.0 : -1.0) + brk * sin(uTime * 1.7 + aRnd.z * 6.28) * 0.04;
        float th = aRnd.z * 6.2832;
        vec3 kAx = vec3(cos(th), 0.0, sin(th));
        float ca = cos(ang), sa = sin(ang);
        vec3 objectNormal = normal * ca + cross(kAx, normal) * sa + kAx * dot(kAx, normal) * (1.0 - ca);`)
      .replace('#include <begin_vertex>', `
        vec3 rel = position - aPiv;
        rel.xz *= 1.0 - brk * (0.14 + 0.08 * aRnd.y);
        vec3 transformed = rel * ca + cross(kAx, rel) * sa + kAx * dot(kAx, rel) * (1.0 - ca);
        transformed += aPiv;
        transformed.y += brk * (-0.45 - 0.25 * aRnd.x) + brk * sin(uTime * 1.9 + aRnd.x * 6.28) * 0.02;
        vDepth = clamp((aPiv.y - position.y) / ${SLAB_DEPTH.toFixed(2)}, 0.0, 1.0);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vDepth;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float iceRim = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 2.2);
        totalEmissiveRadiance += vec3(0.62, 0.88, 1.0) * iceRim * 0.9;
        // the plate's broken sides go deep blue towards the water
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18, 0.45, 0.72), vDepth * 0.8);`);
  };
  m.customProgramCacheKey = () => 'cn-rush-ice-v2';
  return m;
}

export function RushIce({ room }: { room: TrialRoom }) {
  const { camera } = useThree();
  const ice = useMemo(() => {
    const b = buildIce();
    const uBreak = { value: new Array(N).fill(0) }, uLevel = { value: new Array(N).fill(0) }, uFlash = { value: new Array(N).fill(0) }, uTime = { value: 0 };
    const slabs = new THREE.Mesh(b.slabGeo, slabMaterial({ uBreak, uTime }));
    slabs.name = 'RUSH_ICE_SLABS';
    const cracks = new THREE.Mesh(b.crackGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, side: THREE.DoubleSide,
      uniforms: { uLevel, uBreak, uFlash },
      vertexShader: `attribute float aOrder; attribute float aZone; attribute float aCore; attribute float aAcross;
        varying float vOrder; varying float vCore; varying float vAcross; varying float vZone;
        void main(){ vOrder = aOrder; vCore = aCore; vAcross = aAcross; vZone = aZone; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uLevel[${N}]; uniform float uBreak[${N}]; uniform float uFlash[${N}];
        varying float vOrder; varying float vCore; varying float vAcross; varying float vZone;
        void main(){
          int zi = int(floor(vZone + 0.5));
          float lv = 0.0, br = 0.0, fl = 0.0;
          for (int i = 0; i < ${N}; i++) if (i == zi) { lv = uLevel[i]; br = uBreak[i]; fl = uFlash[i]; }
          // grows out from the middle: a line shows once the crack front (lv) has passed it
          float front = lv * 1.25 - 0.08;
          float show = smoothstep(front, front - 0.06, vOrder) * smoothstep(br - 0.02, br + 0.06, vOrder);
          if (show < 0.01) discard;
          float edge = 1.0 - abs(vAcross);
          vec3 col = vCore > 0.5 ? mix(vec3(0.85, 0.96, 1.0), vec3(1.0), fl) : vec3(0.05, 0.18, 0.36);
          float a = vCore > 0.5 ? smoothstep(0.0, 0.5, edge) : 0.55 * smoothstep(0.0, 1.0, edge);
          gl_FragColor = vec4(col, a * show);
          #include <colorspace_fragment>
        }`,
    }));
    cracks.name = 'RUSH_ICE_CRACKS'; cracks.renderOrder = 4;
    const water = new THREE.Mesh(b.waterGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
      uniforms: { uBreak, uTime },
      vertexShader: `attribute float aZone; varying vec2 vUv; varying float vZone; varying vec3 vW;
        void main(){ vUv = uv; vZone = aZone; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float uBreak[${N}]; uniform float uTime; varying vec2 vUv; varying float vZone; varying vec3 vW;
        void main(){
          int zi = int(floor(vZone));
          float br = 0.0;
          for (int i = 0; i < ${N}; i++) if (i == zi) br = uBreak[i];
          float wet = smoothstep(fract(vZone) - 0.02, fract(vZone) + 0.04, br);
          if (wet < 0.01) discard;
          // dark icy water: slow swell, bright glints on the ripples
          float w1 = sin(vUv.x * 1.3 + uTime * 1.4 + sin(vUv.y * 0.9 + uTime * 0.7) * 1.6);
          float w2 = sin(vUv.y * 2.1 - uTime * 1.1 + vUv.x * 0.6);
          float rip = w1 * 0.5 + w2 * 0.5;
          vec3 deep = vec3(0.01, 0.05, 0.13), shallow = vec3(0.03, 0.18, 0.33);
          vec3 col = mix(deep, shallow, 0.5 + 0.5 * rip);
          col += vec3(0.7, 0.9, 1.0) * pow(max(0.0, rip), 8.0) * 0.5;
          gl_FragColor = vec4(col, 0.94 * wet);
          #include <colorspace_fragment>
        }`,
    }));
    water.name = 'RUSH_ICE_WATER'; water.renderOrder = 1;
    rushIce.plates = b.plates;
    return { ...b, slabs, cracks, water, uBreak, uLevel, uFlash, uTime, shown: b.cuts.map(() => ({ lv: 0, br: 0, open: false, lastCreak: 0 })) };
  }, []);
  useEffect(() => () => {
    for (const m of [ice.slabs, ice.cracks, ice.water]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
  }, [ice]);
  const seen = useRef(0);

  useFrame((_, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    ice.uTime.value += dt;
    const pub = room.round.rush?.ice ?? [];
    const forced = (window as unknown as { __cnCrack?: number }).__cnCrack; // review shots and tests: 0..1, 2 = broken
    // sounds and the break come from the room's feed (the moment it broke)
    for (const e of room.rushFeed) {
      if (e.n <= seen.current) continue;
      seen.current = e.n;
      if (e.kind === 'iceBreak') {
        const z = track.ice[e.z];
        const mid = z && sampleAt(track, (z.s0 + z.s1) / 2);
        const d = mid ? Math.hypot(mid.x - camera.position.x, mid.z - camera.position.z) : 999;
        if (d < 120) rushSound.iceBreak(d < 45);
      }
    }
    ice.shown.forEach((sh, i) => {
      const z = track.ice[i], len = z.s1 - z.s0;
      // room value: 0 whole, 0..1 the first kart's way across (the ice falls in trailM behind it), 2..3 collapsing
      // (2 + how much has fallen). Review shots: window.__cnCrack (exactly 2 = all fallen).
      const v = typeof forced === 'number' ? (forced === 2 ? 3 : forced) : pub[i] ?? 0;
      const open = v >= 2;
      const lvT = open ? 1 : Math.max(0, Math.min(1, v));
      const fallT = open ? Math.min(1, v - 2) : Math.max(0, lvT - RUSH.thinIce.trailM / len);
      // cracks run along with the first kart (the room moves in snapshot steps); a creak as they grow
      const before = sh.lv;
      sh.lv = lvT < sh.lv - 0.3 ? lvT : sh.lv + (lvT - sh.lv) * Math.min(1, dt * 6);
      if (sh.lv > before + 0.002 && sh.lv > 0.03 && ice.uTime.value - sh.lastCreak > 0.45) {
        sh.lastCreak = ice.uTime.value;
        const mid = sampleAt(track, z.s0 + len * sh.lv);
        const d = Math.hypot(mid.x - camera.position.x, mid.z - camera.position.z);
        if (d < 80) rushSound.iceCrack(d < 35);
      }
      // the fallen part follows the room; freezing over closes it again over about a second
      sh.br = fallT >= sh.br ? sh.br + (fallT - sh.br) * Math.min(1, dt * 6) : Math.max(fallT, sh.br - dt / 1.2);
      ice.uBreak.value[i] = sh.br;
      ice.uLevel.value[i] = sh.lv;
      ice.uFlash.value[i] = v > 0 && v < 1 ? 0.5 + 0.5 * Math.sin(ice.uTime.value * 18) : 0;
      sh.open = open;
    });
    rushIce.levels = ice.shown.map((s) => Math.round(s.lv * 100) / 100);
    rushIce.broken = ice.shown.map((s) => Math.round(s.br * 100) / 100);
    ice.cracks.visible = ice.shown.some((s) => s.lv > 0.01 && s.br < 0.98);
    ice.water.visible = ice.shown.some((s) => s.br > 0.01);
  });

  return (
    <>
      <primitive object={ice.water} />
      <primitive object={ice.slabs} />
      <primitive object={ice.cracks} />
    </>
  );
}
