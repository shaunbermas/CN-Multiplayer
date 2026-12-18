// Christmas Rush (Stage 03, decision 060): ONE master kart, drawn for every player with five instanced meshes (five
// draw calls for all 30 karts). Identical geometry, dimensions and wheels for everyone; only the colours change, and
// they come from the existing contestant colourway registry (packages/shared/src/contestant-colorways.json):
//   body    the colourway's coat secondary (the suit's main panels)
//   accent  its trim colour (bumpers, spoiler, side pods)
//   detail  its identifier accent (number plate, nose stripe, seat piping)
// Greybox for Phase 01: simple boxes and cylinders, sized around the seated contestant (1.235 m tall).
// Each contestant (game/Scene.tsx) works out its kart's pose and writes it to kartPoses; this fleet runs after them
// in the same frame and copies the poses into the instance matrices.
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useQuality } from '../../game/quality.ts';
import { litMaterial } from './rushKit.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colorwayById, CONTESTANT_COLORWAYS, RUSH } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import type { ContestantInstance } from '../../game/contestant.ts';
import { forgetHint, groundAt, kartPoses, localKart, type KartPose } from './rushClient.ts';

const MAX = 32;
/** Where the driver sits: the contestant's feet origin relative to the kart's ground point (m). */
export const SEAT = { y: 0.1, z: 0.22 };

type Part = 'body' | 'accent' | 'detail' | 'neutral';
function shade(g: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function cyl(rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'y', sx = 1, sz = 1): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (sx !== 1 || sz !== 1) g.scale(sx, 1, sz);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
  return g.translate(x, y, z);
}

function ell(sx: number, sy: number, sz: number, x: number, y: number, z: number, ws = 18, hs = 10, half = false): THREE.BufferGeometry {
  // segment counts trimmed to about 60 % (30 karts share the triangle budget; they stay round at race distance)
  ws = Math.max(6, Math.round(ws * 0.62)); hs = Math.max(half ? 3 : 4, Math.round(hs * (half ? 0.6 : 0.65)));
  const g = new THREE.SphereGeometry(1, ws, hs, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI);
  return g.scale(sx, sy, sz).translate(x, y, z);
}
function capsule(r: number, len: number, x: number, y: number, z: number, axis: 'x' | 'z', seg = 10): THREE.BufferGeometry {
  const g = new THREE.CapsuleGeometry(r, len, 2, Math.max(4, seg - 2));
  if (axis === 'x') g.rotateZ(Math.PI / 2); else g.rotateX(Math.PI / 2);
  return g.translate(x, y, z);
}
/** A striped candy-cane tube along x (alternating red and white bands). */
function caneTube(len: number, r: number, x: number, y: number, z: number, bands = 9): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < bands; i++) {
    const w = len / bands;
    out.push(shade(cyl(r, r, w * 1.02, 7, x - len / 2 + w * (i + 0.5), y, z, 'x'), i % 2 ? '#fff8f0' : '#e8364a'));
  }
  out.push(shade(ell(r, r, r, x - len / 2, y, z, 10, 6), '#e8364a'), shade(ell(r, r, r, x + len / 2, y, z, 10, 6), '#e8364a'));
  return out;
}
/** A peppermint disc facing +Z (red and white wedges) of radius r. */
function peppermintDisc(r: number, x: number, y: number, z: number, ry = 0): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 12;
  for (let i = 0; i < n; i++) {
    const g = new THREE.CircleGeometry(r, 3, (i / n) * Math.PI * 2, (Math.PI * 2) / n);
    parts.push(shade(g, i % 2 ? '#fff8f0' : '#e8364a'));
    const back = new THREE.CircleGeometry(r, 3, (i / n) * Math.PI * 2, (Math.PI * 2) / n).rotateY(Math.PI).translate(0, 0, -0.005);
    parts.push(shade(back, i % 2 ? '#fff8f0' : '#e8364a'));
  }
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!.rotateY(ry).translate(x, y, z);
}

/**
 * The master candy kart (decision 067, owner: "make the cars of the player more like ... candyland ... cars, and
 * overall aesthetic and vibe with a christmas theme"; an original design, not a copy of any film's karts). Front = -Z,
 * about 1.5 m wide and 2.4 m long. Everything is soft and round: a glossy sweet-shell tub with a frosting rim and
 * sprinkles, a gumdrop nose with a cherry, a candy-cane bumper, wafer side pods, a cupcake engine with a frosting
 * swirl, a lollipop flag, a peppermint steering wheel and donut wheels with cookie hubs. Still one shared geometry
 * for all 30 karts in the same five instanced parts: body, accent and detail take the player's colourway.
 */
/** `low`: Low quality drops the sprinkles and half the frosting drips (triangle budget for 30 karts). */
export function buildKartParts(low = false): Record<Part, THREE.BufferGeometry> {
  const nonIndexed = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  const body = nonIndexed([
    ell(0.6, 0.3, 1.02, 0, 0.36, 0.02, 22, 12),          // the sweet-shell tub
    ell(0.46, 0.26, 0.5, 0, 0.34, -0.9, 18, 10),          // rounded nose
    ell(0.5, 0.2, 0.32, 0, 0.5, -0.46, 16, 8, true),      // soft cowl in front of the driver
  ]);
  const accent = nonIndexed([
    capsule(0.16, 0.72, 0.66, 0.3, 0.06, 'z'),            // wafer side pods
    capsule(0.16, 0.72, -0.66, 0.3, 0.06, 'z'),
    ell(0.2, 0.14, 0.36, 0.68, 0.5, -0.8, 14, 8, true),   // round fenders over the front wheels
    ell(0.2, 0.14, 0.36, -0.68, 0.5, -0.8, 14, 8, true),
    cyl(0.4, 0.3, 0.34, 14, 0, 0.62, 0.98),                // cupcake case (engine)
    capsule(0.07, 1.2, 0, 0.86, 1.3, 'x'),                // wafer spoiler bar
  ]);
  // sprinkles over the shell and the nose (the player's accent colour)
  const sprinkles: THREE.BufferGeometry[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < (low ? 0 : 26); i++) {
    const a = rnd() * Math.PI * 2, t = 0.35 + rnd() * 0.5;
    const onNose = i % 3 === 0;
    const x = Math.cos(a) * (onNose ? 0.3 : 0.5) * t, z = onNose ? -0.92 + Math.sin(a) * 0.32 * t : 0.15 + Math.sin(a) * 0.85 * t;
    if (!onNose && Math.abs(x) < 0.32 && z > -0.2 && z < 0.7) continue; // keep the seat clear
    const y = onNose ? 0.58 : 0.64;
    sprinkles.push(capsule(0.018, 0.07, x, y, z, rnd() < 0.5 ? 'x' : 'z', 4));
  }
  const detail = nonIndexed([
    ...sprinkles,
    ell(0.12, 0.12, 0.12, 0, 0.64, -1.1, 12, 8),          // gumdrop on the nose (under the cherry)
    capsule(0.05, 0.5, 0.82, 0.32, 0.06, 'z'), capsule(0.05, 0.5, -0.82, 0.32, 0.06, 'z'), // pod stripes
  ]);
  const frostDrips: THREE.BufferGeometry[] = [];
  const drips = low ? 6 : 12;
  for (let i = 0; i < drips; i++) {
    const a = (i / drips) * Math.PI * 2;
    const x = Math.cos(a) * 0.56, z = 0.02 + Math.sin(a) * 0.96;
    frostDrips.push(shade(ell(0.07, 0.09 + (i % 3) * 0.03, 0.07, x, 0.52 - (i % 3) * 0.03, z, 8, 6), '#fffaf4'));
  }
  const neutral = nonIndexed([
    shade(ell(0.68, 0.06, 1.12, 0, 0.18, 0.04, 20, 6), '#5b3420'),                         // chocolate floor pan
    shade(new THREE.TorusGeometry(1, 0.06, 4, 22).rotateX(Math.PI / 2).scale(0.56, 1, 0.96).translate(0, 0.58, 0.02), '#fffaf4'), // frosting rim
    ...frostDrips,
    shade(ell(0.3, 0.14, 0.3, 0, 0.5, 0.26, 14, 8), '#6b3b22'),                             // chocolate seat
    shade(capsule(0.1, 0.42, 0, 0.72, 0.58, 'x'), '#6b3b22'),                               // seat back roll
    shade(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 6).rotateX(-0.95).translate(0, 0.6, -0.36), '#fff8f0'), // column
    peppermintDisc(0.17, 0, 0.77, -0.52, 0),                                                // peppermint steering wheel
    ...caneTube(1.3, 0.08, 0, 0.24, -1.34),                                                 // candy-cane bumper
    shade(ell(0.3, 0.2, 0.3, 0, 0.82, 0.98, 14, 8), '#fff1f6'),                             // cupcake frosting swirl
    shade(ell(0.2, 0.16, 0.2, 0, 0.98, 0.98, 12, 8), '#ffd6e6'),
    shade(ell(0.08, 0.08, 0.08, 0, 1.12, 0.98, 10, 6), '#d6203a'),                          // cherry on the cupcake
    shade(ell(0.08, 0.08, 0.08, 0, 0.8, -1.1, 10, 6), '#d6203a'),                           // cherry on the nose
    shade(cyl(0.02, 0.02, 0.62, 6, 0.5, 1.15, 1.32), '#fff8f0'),                            // lollipop flag stick
    peppermintDisc(0.2, 0.5, 1.5, 1.32, Math.PI / 2),                                       // lollipop flag
    shade(ell(0.08, 0.05, 0.12, 0.1, 0.68, -1.22, 8, 6), '#2f9e44'),                        // holly leaves on the nose
    shade(ell(0.08, 0.05, 0.12, -0.1, 0.68, -1.22, 8, 6), '#2f9e44'),
    shade(ell(0.08, 0.08, 0.05, 0.3, 0.36, -1.28, 10, 6), '#ffe066'),                       // gumdrop headlights
    shade(ell(0.08, 0.08, 0.05, -0.3, 0.36, -1.28, 10, 6), '#ffe066'),
    shade(cyl(0.11, 0.11, 1.4, 7, 0, 0.26, -0.8, 'x'), '#f3d9b1'),                         // biscuit-stick axles
    shade(cyl(0.11, 0.11, 1.5, 7, 0, 0.3, 0.86, 'x'), '#f3d9b1'),
  ]);
  return { body, accent, detail, neutral };
}

/** A donut wheel with a cookie hub (unit size: radius 1, axis along x; the instance scales it per wheel). */
export function donutWheel(low = false): THREE.BufferGeometry {
  const t = new THREE.TorusGeometry(0.66, 0.34, 8, 16).rotateY(Math.PI / 2).toNonIndexed();
  const pos = t.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const dough = new THREE.Color('#d9a066'), glaze = new THREE.Color('#5b3420');
  for (let i = 0; i < pos.count; i++) {
    const c = Math.abs(pos.getX(i)) > 0.12 ? glaze : dough; // the glaze on both faces, the baked rim is the tread
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  t.setAttribute('color', new THREE.BufferAttribute(col, 3));
  t.scale(1.5, 1, 1);
  const bits: THREE.BufferGeometry[] = [t];
  const sp = ['#ff6b9a', '#ffe066', '#7ee0c3', '#ffffff', '#b9a4ff'];
  for (let i = 0; i < (low ? 0 : 10); i++) {
    const a = (i / 10) * Math.PI * 2 + (i % 2) * 0.2, r = 0.55 + (i % 3) * 0.12;
    for (const side of [1, -1]) bits.push(shade(new THREE.BoxGeometry(0.06, 0.05, 0.16).rotateX(a).translate(side * 0.52, Math.sin(a) * r, Math.cos(a) * r).toNonIndexed(), sp[i % sp.length]));
  }
  for (const side of [1, -1]) {
    bits.push(shade(new THREE.CylinderGeometry(0.34, 0.34, 0.5, 10).rotateZ(Math.PI / 2).translate(side * 0.1, 0, 0).toNonIndexed(), '#e2b37a')); // cookie hub
    for (let k = 0; k < 2; k++) { const a = k * 2.6; bits.push(shade(new THREE.BoxGeometry(0.06, 0.07, 0.07).translate(side * 0.36, Math.sin(a) * 0.18, Math.cos(a) * 0.18).toNonIndexed(), '#4a2614')); }
  }
  return mergeGeometries(bits)!;
}

/** Wheel positions (x, radius, z) and which ones steer. */
const WHEELS: [number, number, number, boolean][] = [[0.68, 0.26, -0.78, true], [-0.68, 0.26, -0.78, true], [0.72, 0.3, 0.86, false], [-0.72, 0.3, 0.86, false]];

/** Kart colours for a colourway, straight from the registry (linear colours for the instanced tint). */
export function kartColours(colorway: string): { body: string; accent: string; detail: string } {
  const cw = colorwayById(colorway) ?? CONTESTANT_COLORWAYS[0];
  return { body: `#${cw.coatSecondary}`, accent: `#${cw.trim}`, detail: `#${cw.identifierAccent}` };
}

/** Test hook data: what the fleet drew last frame. */
export const fleetStatus = { karts: 0, blinkedOff: 0, shadows: 0, drawCalls: 6, colours: {} as Record<string, string> };

let frameNo = 0;
/** The pose counter the contestants stamp their pose with this frame. */
export function fleetFrame(): number { return frameNo; }

/** The moon (RushArt: LGT_RUSH_Moon at (-150, 170, 190) over the origin): the karts' shadows fall away from it. */
const MOON_POS = [-150, 170, 190] as const;
const MOON_H = Math.hypot(MOON_POS[0], MOON_POS[2]);
const MOON_DIR = [-MOON_POS[0] / MOON_H, -MOON_POS[2] / MOON_H] as const;
const MOON_RUN = MOON_H / MOON_POS[1]; // shadow length per metre of height
const MOON_YAW = Math.atan2(-MOON_DIR[0], -MOON_DIR[1]);
/** The karts' contact shadows: a soft dark oval worked out from the quad's uv (no texture), faded with distance. */
function blobMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    vertexShader: 'attribute float aA; varying vec2 vUv; varying float vD; varying float vA; void main(){ vUv = uv; vA = aA; vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }',
    // decision 099: a softer, fainter falloff, tinted cool so it reads as shade on the snow
    fragmentShader: 'varying vec2 vUv; varying float vD; varying float vA; void main(){ float d = length(vUv * 2.0 - 1.0); float a = 1.0 - smoothstep(0.0, 1.0, d); a = a * a * vA * (1.0 - smoothstep(45.0, 90.0, vD)); if (a < 0.003) discard; gl_FragColor = vec4(0.01, 0.02, 0.06, a); }',
  });
}

export function KartFleet({ room }: { room: TrialRoom }) {
  const low = useQuality() === 'low';
  const meshes = useMemo(() => {
    const parts = buildKartParts(low);
    const tint = (g: THREE.BufferGeometry, name: string, rough: number) => {
      const m = new THREE.InstancedMesh(g, litMaterial({ roughness: rough, metalness: 0.05 }), MAX);
      m.name = name; m.frustumCulled = false; m.count = 0; m.castShadow = true;
      return m;
    };
    const body = tint(parts.body, 'RUSH_KART_BODY', 0.22);
    const accent = tint(parts.accent, 'RUSH_KART_ACCENT', 0.3);
    const detail = tint(parts.detail, 'RUSH_KART_DETAIL', 0.25);
    const neutral = new THREE.InstancedMesh(parts.neutral, litMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.02 }), MAX);
    neutral.name = 'RUSH_KART_NEUTRAL'; neutral.frustumCulled = false; neutral.count = 0;
    // decision 067: donut wheels with cookie hubs (one shared wheel geometry, axis along x)
    const wheels = new THREE.InstancedMesh(donutWheel(low), litMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.02 }), MAX * 4);
    wheels.name = 'RUSH_KART_WHEELS'; wheels.frustumCulled = false; wheels.count = 0;
    // a soft contact shadow under every kart (owner, 17 Dec 2026: "more realistic"): the karts sit on the road instead
    // of floating over it. One instanced quad with a painted blur, no shadow maps.
    // Decision 099 (owner, 18 Dec 2026: the shadows' "physics across all stages ... also in 3"): besides the contact
    // shadow, each kart throws a soft shadow away from the moon, the stage's key light, as long as the light is low.
    const sg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    sg.setAttribute('aA', new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 1));
    const shadows = new THREE.InstancedMesh(sg, blobMaterial(), MAX * 2);
    shadows.name = 'RUSH_KART_SHADOWS'; shadows.frustumCulled = false; shadows.count = 0; shadows.renderOrder = 1;
    return { body, accent, detail, neutral, wheels, shadows };
  }, [low]);
  useEffect(() => () => { for (const m of Object.values(meshes)) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); } }, [meshes]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), w: new THREE.Matrix4(), a: new THREE.Matrix4(), b: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YXZ'), p: new THREE.Vector3(), p2: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), c: new THREE.Color() }), []);
  const colours = useRef(new Map<string, ReturnType<typeof kartColours>>());
  useFrame(() => {
    const { body, accent, detail, neutral, wheels, shadows } = meshes;
    let i = 0, w = 0, sh = 0, off = 0;
    for (const [id, pose] of kartPoses) {
      if (pose.frame === frameNo && !pose.visible && pose.blinks && room.players.has(id)) off++;
      if (pose.frame !== frameNo || !pose.visible || i >= MAX) continue;
      if (!room.players.has(id)) continue;
      tmp.q.setFromEuler(tmp.e.set(pose.pitch, pose.yaw, pose.roll, 'YXZ'));
      if (pose.gy !== undefined && pose.gy > -1e8) {
        // flat on the road under the kart, smaller the higher the kart is off it
        const up = Math.max(0, pose.y - pose.gy), f = 1 / (1 + up * 0.6);
        const aA = shadows.geometry.getAttribute('aA') as THREE.InstancedBufferAttribute;
        tmp.m.compose(tmp.p.set(pose.x, pose.gy + 0.04, pose.z), tmp.q.setFromAxisAngle(tmp.p2.set(0, 1, 0), pose.yaw), tmp.s.set(2.9 * f, 1, 3.8 * f));
        shadows.setMatrixAt(sh, tmp.m); aA.setX(sh, 0.5 * f); sh++;
        // cast: from the kart away from the moon; kart and driver (1.4 m) over the light's height and distance
        const len = (1.4 + up) * MOON_RUN, off = 0.6 + len * 0.5;
        tmp.m.compose(tmp.p.set(pose.x + MOON_DIR[0] * off, pose.gy + 0.035, pose.z + MOON_DIR[1] * off), tmp.q.setFromAxisAngle(tmp.p2.set(0, 1, 0), MOON_YAW), tmp.s.set(2.5, 1, 3.4 + len));
        shadows.setMatrixAt(sh, tmp.m); aA.setX(sh, 0.4 * f); sh++;
        aA.needsUpdate = true;
      }
      tmp.q.setFromEuler(tmp.e.set(pose.pitch, pose.yaw, pose.roll, 'YXZ'));
      tmp.m.compose(tmp.p.set(pose.x, pose.y, pose.z), tmp.q, tmp.s.set(1, 1, 1));
      for (const mesh of [body, accent, detail, neutral]) mesh.setMatrixAt(i, tmp.m);
      let col = colours.current.get(pose.colorway);
      if (!col) { col = kartColours(pose.colorway); colours.current.set(pose.colorway, col); }
      body.setColorAt(i, tmp.c.set(col.body));
      accent.setColorAt(i, tmp.c.set(col.accent));
      detail.setColorAt(i, tmp.c.set(col.detail));
      fleetStatus.colours[id] = col.body;
      for (const [wx, wr, wz, steers] of WHEELS) {
        // kart * translate(wheel) * steer(Y) * spin(X) * scale(width, radius, radius)
        tmp.w.makeRotationY(steers ? -pose.steer * 0.45 : 0).multiply(tmp.a.makeRotationX(-pose.spin))
          .premultiply(tmp.b.makeTranslation(wx, wr, wz)).multiply(tmp.a.makeScale(0.22, wr, wr));
        wheels.setMatrixAt(w++, tmp.b.multiplyMatrices(tmp.m, tmp.w));
      }
      i++;
    }
    for (const mesh of [body, accent, detail, neutral]) {
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    wheels.count = w;
    wheels.instanceMatrix.needsUpdate = true;
    shadows.count = sh;
    shadows.instanceMatrix.needsUpdate = true;
    fleetStatus.karts = i; fleetStatus.blinkedOff = off;
    fleetStatus.shadows = sh;
    frameNo++;
  });
  return <>{Object.values(meshes).map((m) => <primitive key={m.name} object={m} />)}</>;
}

/** Per-kart presentation state kept between frames (heading smoothing, falls, wobbles). */
const live = new Map<string, { yaw: number; fallAt: number; flipAt: number; sinkAt: number; wobbleUntil: number; spin: number; steer: number; lastX: number; lastZ: number; feedN: number; finishAt: number; rewindAt: number; offX: number; offZ: number; animDt: number; animN: number; susp: Susp }>();
/**
 * Suspension (owner, 17 Dec 2026: "more realistic ... the physics of the game"): the kart body leans out of a corner,
 * squats when it accelerates, dips its nose when it brakes and jiggles over cobbles and bumps. Two damped springs per
 * kart (roll, pitch) driven by the kart's own sideways and forward acceleration; looks only, the room's rules are the
 * same. Cheap: a few multiplies per kart per frame.
 */
interface Susp { roll: number; rollV: number; pitch: number; pitchV: number; speed: number; head: number }
function newSusp(head: number): Susp { return { roll: 0, rollV: 0, pitch: 0, pitchV: 0, speed: 0, head }; }
function stepSusp(s: Susp, dt: number, speed: number, head: number, rough: number, now: number): void {
  if (dt <= 0 || dt > 0.2) { s.speed = speed; s.head = head; return; }
  let dh = head - s.head; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  const sp = s.speed + (Math.min(speed, 40) - s.speed) * Math.min(1, dt * 8); // frame speeds are noisy: smooth first
  const lat = sp * (dh / dt);                        // sideways acceleration (m/s2): speed x turn rate
  const lon = (sp - s.speed) / dt;                   // forward acceleration
  s.speed = sp; s.head = head;
  const rollT = Math.max(-0.11, Math.min(0.11, lat * 0.0065));
  const pitchT = Math.max(-0.06, Math.min(0.06, -lon * 0.0045));
  // stiff, lightly damped springs (a small kart on balloon donut tyres)
  const k = 110, c = 11;
  s.rollV += ((rollT - s.roll) * k - s.rollV * c) * dt; s.roll += s.rollV * dt;
  s.pitchV += ((pitchT - s.pitch) * k - s.pitchV * c) * dt; s.pitch += s.pitchV * dt;
  // road texture: a fine chatter that grows with speed (cobbles and planks shake more)
  const sh = rough * Math.min(1, speed / 18);
  s.roll += Math.sin(now * 47.0 + head * 9.0) * 0.006 * sh;
  s.pitch += Math.sin(now * 39.0 + head * 5.0) * 0.005 * sh;
}

/** The finish celebration: a hop with a full turn of the kart (seconds), then the driver keeps cheering a while. */
const CELEBRATE_S = 1.1, CHEER_S = 6;

/**
 * A contestant in Christmas Rush: sit them in their kart and work out the kart's pose. Called from the contestant's
 * own frame (game/Scene.tsx) instead of the walking presentation. Returns the camera distance (LOD).
 */
export function driveKartContestant(args: {
  id: string; room: TrialRoom; local: boolean; group: THREE.Group; inst: ContestantInstance | null; dt: number; camera: THREE.Camera; colorway: string;
}): number {
  const { id, room, local, group: g, inst, dt, camera } = args;
  const p = room.players.get(id)!;
  let st = live.get(id);
  if (!st) { st = { yaw: p.yaw, fallAt: -1, flipAt: -1, sinkAt: -1, wobbleUntil: 0, spin: 0, steer: 0, lastX: p.x, lastZ: p.z, feedN: 0, finishAt: -1e9, rewindAt: -1e9, offX: 0, offZ: 0, animDt: 0, animN: 0, susp: newSusp(p.yaw) }; live.set(id, st); }
  const now = performance.now() / 1000;
  // bumps on this kart (from the room's feed): a wobble
  for (let k = room.rushFeed.length - 1; k >= 0; k--) {
    const e = room.rushFeed[k];
    if (e.n <= st.feedN) break;
    if ((e.kind === 'bump' || e.kind === 'hit') && e.id === id) st.wobbleUntil = now + 0.8;
    if (e.kind === 'finish' && e.id === id) st.finishAt = now - Math.max(0, Date.now() - e.at) / 1000;
    if (e.kind === 'rewind' && e.id === id) st.rewindAt = now;
  }
  if (room.rushFeed.length) st.feedN = room.rushFeed[room.rushFeed.length - 1].n;
  let x: number, z: number, yaw: number, steer: number;
  const lk = localKart;
  if (local && lk.active) {
    x = lk.render.x; z = lk.render.z; yaw = lk.render.h; steer = lk.k.steer;
    if (lk.fallT >= 0) { x += lk.k.vx * Math.min(lk.fallT, 0.45); z += lk.k.vz * Math.min(lk.fallT, 0.45); }
    if (lk.flipT >= 0) { const t = Math.min(lk.flipT, 0.6); x += lk.k.vx * (t - t * t / 1.2); z += lk.k.vz * (t - t * t / 1.2); }
  } else {
    const sm = room.sample(id);
    const tx = sm ? sm.x : p.x, tz = sm ? sm.z : p.z;
    const bx = g.position.x - st.offX, bz = g.position.z - st.offZ; // without last frame's fall drift
    const kk = 1 - Math.exp(-dt * 30);
    if (Math.hypot(tx - bx, tz - bz) > 6) { x = tx; z = tz; st.yaw = p.yaw; }
    else { x = bx + (tx - bx) * kk; z = bz + (tz - bz) * kk; }
    let dy = p.yaw - st.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const turn = dy * (1 - Math.exp(-dt * 12));
    st.yaw += turn;
    yaw = st.yaw;
    st.steer += (Math.max(-1, Math.min(1, -dy * 6)) - st.steer) * Math.min(1, dt * 8);
    steer = st.steer;
  }
  const falling = local ? lk.fallT >= 0 : !!room.round.rush?.falls.includes(id);
  // a flip (RUSH.flip): the kart is thrown up, rolls over twice and lands on its roof until the rewind
  const flipping = local ? lk.flipT >= 0 : !!room.round.rush?.flip?.includes(id);
  if (flipping && st.flipAt < 0) st.flipAt = now - (local ? lk.flipT : 0);
  if (!flipping) st.flipAt = -1;
  const fu = flipping ? Math.min(1, (now - st.flipAt) / (RUSH.flip.rollS * 0.85)) : 0;
  const fe = 1 - (1 - fu) * (1 - fu);
  const flipRoll = flipping ? fe * Math.PI * 3 : 0;
  const flipY = flipping ? 2.2 * 4 * fu * (1 - fu) + fe * 0.6 : 0;
  // thin ice (owner, 15 Dec 2026): through the ice with a plunge, then it bobs up and floats, frozen in a block of
  // ice like a caught contestant in Stage 01, until it thaws and climbs out beside the hole
  const sunk = (local ? lk.sinkT >= 0 : !!room.round.rush?.sunk?.includes(id)) || !!(window as unknown as { __cnSunk?: string[] }).__cnSunk?.includes(id); // hook: review shots
  if (sunk && st.sinkAt < 0) st.sinkAt = now - (local ? lk.sinkT : 0);
  if (!sunk) st.sinkAt = -1;
  const sk = sunk ? now - st.sinkAt : 0;
  const plunge = sk < 0.3 ? -1.0 * Math.sin((sk / 0.3) * Math.PI / 2) : -1.0 + Math.min(1, (sk - 0.3) / 0.5) * 0.62;
  const sinkY = sunk ? plunge + (sk > 0.8 ? Math.sin(now * 2.6 + id.length) * 0.05 : 0) : 0;
  const sinkTilt = sunk ? Math.sin(now * 1.9 + id.length) * 0.07 : 0;
  iceState.set(id, { frozen: sunk && sk > RUSH.thinIce.sinkS * 0.85, left: RUSH.thinIce.sinkS + RUSH.thinIce.frozenS - sk });
  // Santa's knock: the kart spins on the spot until the rewind
  const knocked = !!room.round.rush?.spin?.includes(id) || (local && lk.spinFx > 0);
  if (knocked) yaw += now * 14 % (Math.PI * 2);
  // finish celebration: a hop and one full turn, eased
  const ct = now - st.finishAt;
  const celebrating = ct >= 0 && ct < CELEBRATE_S;
  const hop = celebrating ? 4 * 0.9 * (ct / CELEBRATE_S) * (1 - ct / CELEBRATE_S) : 0;
  if (celebrating) { const u = ct / CELEBRATE_S; yaw += (u * u * (3 - 2 * u)) * Math.PI * 2; }
  if (falling && st.fallAt < 0) st.fallAt = now;
  if (!falling) st.fallAt = -1;
  const ft = st.fallAt >= 0 ? (local ? lk.fallT : now - st.fallAt) : 0;
  const drop = Math.min(9, 0.5 * 9.8 * ft * ft);
  if (falling) {
    // decision 069 (owner 7:03 PM: "when I stopped, or last on the track, I just pass through the ramp and go inside it
    // or below the ramp"): a slow kart that drops off the cliff kicker's lip (or a deck gap) still rolls on over the
    // edge before it drops, so it never sinks straight down through the ramp under it
    const slow = local ? Math.max(0, 4 - Math.hypot(lk.k.vx, lk.k.vz)) : 4;
    const t = Math.min(ft, 0.45);
    st.offX = -Math.sin(yaw) * slow * t; st.offZ = -Math.cos(yaw) * slow * t;
  } else { st.offX = 0; st.offZ = 0; }
  x += st.offX; z += st.offZ;
  const ground = groundAt(id, x, z);
  const moved = Math.hypot(x - st.lastX, z - st.lastZ);
  st.lastX = x; st.lastZ = z;
  const speed = dt > 0 ? moved / dt : 0;
  st.spin += moved / 0.28;
  const wob = st.wobbleUntil > now || (local && lk.wobble > 0) ? Math.sin(now * 38) * 0.09 * Math.max(0, (local ? lk.wobble : st.wobbleUntil - now) / 0.8) : 0;
  const calm = flipping || falling || sunk || knocked || celebrating;
  if (calm) Object.assign(st.susp, { roll: 0, rollV: 0, pitch: 0, pitchV: 0, speed, head: yaw });
  else stepSusp(st.susp, dt, speed, yaw, ground.rough, now);
  const roll = flipRoll + sinkTilt + wob + steer * Math.min(1, speed / RUSH.kart.maxSpeed) * -0.05 + (falling ? Math.min(1.2, ft * 2.2) * (ground.lat > 0 ? 1 : -1) : 0) + (calm ? 0 : st.susp.roll);
  const pitch = ground.pitch + sinkTilt * 0.6 + (calm ? 0 : st.susp.pitch);
  const ghost = !!room.round.rush?.ghost.includes(id);
  // decision 067: after the 2 s roll the flipped kart flickers on and off (the respawn) until the rewind at 3 s
  const respawning = flipping && now - st.flipAt > RUSH.flip.rollS;
  const blink = (ghost && Math.floor(now * 9) % 2 === 0) || (respawning && Math.floor(now * 14) % 2 === 0);
  g.position.set(x, ground.y - drop + hop + flipY + sinkY + (knocked ? 0.4 : 0), z);
  g.rotation.set(pitch, yaw, roll, 'YXZ');
  g.visible = !blink && p.status !== 'waiting' && !(window as unknown as { __cnHidePlayers?: boolean }).__cnHidePlayers;
  const pose: KartPose = kartPoses.get(id) ?? { x, y: 0, z, yaw, pitch: 0, roll: 0, speed: 0, steer: 0, spin: 0, visible: true, colorway: args.colorway, ghost, frame: 0 };
  Object.assign(pose, { x, y: ground.y - drop + hop + flipY + sinkY + (knocked ? 0.4 : 0), z, gy: falling || sunk ? -1e9 : ground.y, yaw, pitch, roll, speed, steer, spin: st.spin, visible: g.visible, blinks: ghost || respawning, colorway: args.colorway, ghost, frame: fleetFrame() });
  kartPoses.set(id, pose);
  if (inst) {
    inst.root.position.set(0, SEAT.y, SEAT.z);
    // the race winner cheers on through the results; everyone else for a few seconds after their finish
    const winner = room.round.rush?.fin[0] === id && room.round.phase === 'results';
    // decision 069 (owner: "Same optimization as stage 1 and 2"): like the Stage 01 / 02 crowd, drivers far from the
    // camera animate every 2nd or 3rd frame with the skipped time added in; you and the karts near you every frame
    const dCam = camera.position.distanceTo(g.position);
    const every = local || dCam < 22 ? 1 : dCam < 50 ? 2 : 3;
    st.animDt += dt;
    if (++st.animN % every !== 0 && !flipping && !knocked) return dCam;
    const adt = st.animDt; st.animDt = 0;
    inst.update(adt, { speed: 0, status: p.status === 'captured' || p.status === 'spotted' ? 'active' : p.status, greenActive: false, down: 0, seated: true, steer,
      jolt: Math.max(0, Math.min(1, (st.wobbleUntil - now) / 0.8)) + (knocked || flipping ? 1 : 0), recover: Math.max(0, 1 - (now - st.rewindAt) / 1.2),
      cheer: winner || (p.status === 'finished' && now - st.finishAt < CHEER_S) });
    inst.material.color.setRGB(1, 1, 1);
  }
  return camera.position.distanceTo(g.position);
}

export function forgetKart(id: string): void { live.delete(id); forgetHint(id); iceState.delete(id); }

/** Thin ice: whether this kart is frozen in its block of ice now, and seconds until it thaws (Scene.tsx draws the
 *  Stage 01 ice block round the kart from this). */
const iceState = new Map<string, { frozen: boolean; left: number }>();
export function kartIce(id: string): { frozen: boolean; left: number } { return iceState.get(id) ?? { frozen: false, left: Infinity }; }
