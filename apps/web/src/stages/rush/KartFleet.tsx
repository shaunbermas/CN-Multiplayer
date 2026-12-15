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
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colorwayById, CONTESTANT_COLORWAYS, RUSH } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import type { ContestantInstance } from '../../game/contestant.ts';
import { groundAt, kartPoses, localKart, type KartPose } from './rushClient.ts';

const MAX = 32;
/** Where the driver sits: the contestant's feet origin relative to the kart's ground point (m). */
export const SEAT = { y: 0.1, z: 0.22 };

type Part = 'body' | 'accent' | 'detail' | 'neutral';
function box(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  return g.translate(x, y, z);
}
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

/**
 * The master kart (front = -Z, like the contestants). 1.5 m wide, 2.3 m long, 0.75 m to the top of the wheel.
 * Phase 03 polish: a rounded nose and bumper, a sloped cowl in front of the driver, rounded side pods clear of the
 * wheels, fenders over the front wheels, a spoiler with end plates and a rounded engine cover; still one shared
 * geometry for all 30 karts and the same five colour parts (owner brief: no independent vehicle models).
 */
export function buildKartParts(): Record<Part, THREE.BufferGeometry> {
  const nonIndexed = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  const body = nonIndexed([
    box(1.0, 0.28, 1.7, 0, 0.32, 0.1),               // tub
    box(0.86, 0.22, 0.5, 0, 0.36, -0.95, 0.16),      // nose, sloping down to the bumper
    cyl(0.22, 0.22, 0.86, 12, 0, 0.3, -1.18, 'x', 1, 1), // rounded nose tip
    box(0.78, 0.2, 0.36, 0, 0.53, -0.42, -0.35),     // cowl / dashboard in front of the driver
    cyl(0.26, 0.26, 0.9, 12, 0, 0.5, 0.92, 'x', 1, 1.15), // rounded engine cover behind the seat
  ]);
  const accent = nonIndexed([
    cyl(0.1, 0.1, 1.44, 10, 0, 0.22, -1.36, 'x'),    // front bumper (round tube)
    cyl(0.14, 0.14, 0.9, 10, 0.66, 0.3, 0.06, 'z', 1.1, 1), // rounded side pods (clear of the wheels)
    cyl(0.14, 0.14, 0.9, 10, -0.66, 0.3, 0.06, 'z', 1.1, 1),
    box(0.3, 0.05, 0.62, 0.68, 0.62, -0.78, 0.25),   // fenders over the front wheels
    box(0.3, 0.05, 0.62, -0.68, 0.62, -0.78, 0.25),
    box(1.36, 0.07, 0.34, 0, 0.78, 1.24),            // rear spoiler wing (low, so the driver reads from the chase camera)
    box(0.06, 0.3, 0.4, 0.68, 0.7, 1.24), box(0.06, 0.3, 0.4, -0.68, 0.7, 1.24), // end plates
  ]);
  const detail = nonIndexed([
    box(0.3, 0.02, 0.52, 0, 0.475, -0.94, 0.16),     // nose stripe
    box(0.46, 0.24, 0.04, 0, 0.4, -1.42),            // number plate
    box(0.62, 0.05, 0.05, 0, 0.82, 0.55),            // seat piping
    box(0.04, 0.06, 0.8, 0.8, 0.34, 0.06), box(0.04, 0.06, 0.8, -0.8, 0.34, 0.06), // pod stripes
    box(1.38, 0.03, 0.06, 0, 0.82, 1.08),            // spoiler lip
  ]);
  const neutral = nonIndexed([
    shade(box(1.12, 0.06, 2.0, 0, 0.17, 0.05), '#24252a'),                   // floor pan
    shade(box(0.62, 0.12, 0.6, 0, 0.44, 0.28), '#2a2b30'),                   // seat base
    shade(box(0.62, 0.55, 0.12, 0, 0.68, 0.6, -0.2), '#2a2b30'),             // seat back
    shade(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 6).rotateX(-0.95).translate(0, 0.6, -0.36), '#9aa0a8'), // column
    shade(new THREE.TorusGeometry(0.17, 0.03, 6, 14).rotateX(-0.6).translate(0, 0.76, -0.52), '#1e1f22'), // wheel rim
    shade(box(1.4, 0.06, 0.08, 0, 0.26, -0.78), '#7d838b'),                  // front axle
    shade(box(1.5, 0.06, 0.08, 0, 0.3, 0.86), '#7d838b'),                    // rear axle
    shade(cyl(0.07, 0.09, 0.3, 8, 0.22, 0.5, 1.34, 'z'), '#8e949b'),         // exhausts
    shade(cyl(0.07, 0.09, 0.3, 8, -0.22, 0.5, 1.34, 'z'), '#8e949b'),
    shade(cyl(0.07, 0.07, 0.04, 10, 0.3, 0.34, -1.31, 'z'), '#fff3bf'),     // headlights
    shade(cyl(0.07, 0.07, 0.04, 10, -0.3, 0.34, -1.31, 'z'), '#fff3bf'),
  ]);
  return { body, accent, detail, neutral };
}

/** Wheel positions (x, radius, z) and which ones steer. */
const WHEELS: [number, number, number, boolean][] = [[0.68, 0.26, -0.78, true], [-0.68, 0.26, -0.78, true], [0.72, 0.3, 0.86, false], [-0.72, 0.3, 0.86, false]];

/** Kart colours for a colourway, straight from the registry (linear colours for the instanced tint). */
export function kartColours(colorway: string): { body: string; accent: string; detail: string } {
  const cw = colorwayById(colorway) ?? CONTESTANT_COLORWAYS[0];
  return { body: `#${cw.coatSecondary}`, accent: `#${cw.trim}`, detail: `#${cw.identifierAccent}` };
}

/** Test hook data: what the fleet drew last frame. */
export const fleetStatus = { karts: 0, drawCalls: 5, colours: {} as Record<string, string> };

let frameNo = 0;
/** The pose counter the contestants stamp their pose with this frame. */
export function fleetFrame(): number { return frameNo; }

export function KartFleet({ room }: { room: TrialRoom }) {
  const meshes = useMemo(() => {
    const parts = buildKartParts();
    const tint = (g: THREE.BufferGeometry, name: string, rough: number) => {
      const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0.15 }), MAX);
      m.name = name; m.frustumCulled = false; m.count = 0; m.castShadow = true;
      return m;
    };
    const body = tint(parts.body, 'RUSH_KART_BODY', 0.45);
    const accent = tint(parts.accent, 'RUSH_KART_ACCENT', 0.5);
    const detail = tint(parts.detail, 'RUSH_KART_DETAIL', 0.4);
    const neutral = new THREE.InstancedMesh(parts.neutral, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.3 }), MAX);
    neutral.name = 'RUSH_KART_NEUTRAL'; neutral.frustumCulled = false; neutral.count = 0;
    // chunky tyres with a bright hub (one shared wheel: a dark tread and side walls, a silver hub cap each side)
    const tyre = shade(new THREE.CylinderGeometry(1, 1, 1, 16).toNonIndexed(), '#202126');
    const hubs = [0.52, -0.52].map((y) => shade(new THREE.CylinderGeometry(0.5, 0.55, 0.06, 12).translate(0, y, 0).toNonIndexed(), '#c9ccd1'));
    const wg = mergeGeometries([tyre, ...hubs])!.rotateZ(Math.PI / 2);
    const wheels = new THREE.InstancedMesh(wg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.1 }), MAX * 4);
    wheels.name = 'RUSH_KART_WHEELS'; wheels.frustumCulled = false; wheels.count = 0;
    return { body, accent, detail, neutral, wheels };
  }, []);
  useEffect(() => () => { for (const m of Object.values(meshes)) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); } }, [meshes]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), w: new THREE.Matrix4(), a: new THREE.Matrix4(), b: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YXZ'), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), c: new THREE.Color() }), []);
  const colours = useRef(new Map<string, ReturnType<typeof kartColours>>());
  useFrame(() => {
    const { body, accent, detail, neutral, wheels } = meshes;
    let i = 0, w = 0;
    for (const [id, pose] of kartPoses) {
      if (pose.frame !== frameNo || !pose.visible || i >= MAX) continue;
      if (!room.players.has(id)) continue;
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
    fleetStatus.karts = i;
    frameNo++;
  });
  return <>{Object.values(meshes).map((m) => <primitive key={m.name} object={m} />)}</>;
}

/** Per-kart presentation state kept between frames (heading smoothing, falls, wobbles). */
const live = new Map<string, { yaw: number; fallAt: number; flipAt: number; wobbleUntil: number; spin: number; steer: number; lastX: number; lastZ: number; feedN: number; finishAt: number; rewindAt: number }>();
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
  if (!st) { st = { yaw: p.yaw, fallAt: -1, flipAt: -1, wobbleUntil: 0, spin: 0, steer: 0, lastX: p.x, lastZ: p.z, feedN: 0, finishAt: -1e9, rewindAt: -1e9 }; live.set(id, st); }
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
    if (Math.hypot(tx - g.position.x, tz - g.position.z) > 6) { g.position.x = tx; g.position.z = tz; st.yaw = p.yaw; }
    const kk = 1 - Math.exp(-dt * 30);
    x = g.position.x + (tx - g.position.x) * kk; z = g.position.z + (tz - g.position.z) * kk;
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
  const fu = flipping ? Math.min(1, (now - st.flipAt) / (RUSH.flip.flipS * 0.8)) : 0;
  const fe = 1 - (1 - fu) * (1 - fu);
  const flipRoll = flipping ? fe * Math.PI * 3 : 0;
  const flipY = flipping ? 2.2 * 4 * fu * (1 - fu) + fe * 0.6 : 0;
  // Santa's knock: the kart spins on the spot until the rewind; a Snowglobe Float lifts it off the road
  const knocked = !!room.round.rush?.spin?.includes(id) || (local && lk.spinFx > 0);
  if (knocked) yaw += now * 14 % (Math.PI * 2);
  const floatY = room.round.rush?.fx?.[id]?.includes('F') ? 0.75 + Math.sin(now * 5) * 0.12 : 0;
  // finish celebration: a hop and one full turn, eased
  const ct = now - st.finishAt;
  const celebrating = ct >= 0 && ct < CELEBRATE_S;
  const hop = celebrating ? 4 * 0.9 * (ct / CELEBRATE_S) * (1 - ct / CELEBRATE_S) : 0;
  if (celebrating) { const u = ct / CELEBRATE_S; yaw += (u * u * (3 - 2 * u)) * Math.PI * 2; }
  if (falling && st.fallAt < 0) st.fallAt = now;
  if (!falling) st.fallAt = -1;
  const ft = st.fallAt >= 0 ? (local ? lk.fallT : now - st.fallAt) : 0;
  const drop = Math.min(9, 0.5 * 9.8 * ft * ft);
  const ground = groundAt(id, x, z);
  const moved = Math.hypot(x - st.lastX, z - st.lastZ);
  st.lastX = x; st.lastZ = z;
  const speed = dt > 0 ? moved / dt : 0;
  st.spin += moved / 0.28;
  const wob = st.wobbleUntil > now || (local && lk.wobble > 0) ? Math.sin(now * 38) * 0.09 * Math.max(0, (local ? lk.wobble : st.wobbleUntil - now) / 0.8) : 0;
  const roll = flipRoll + wob + steer * Math.min(1, speed / RUSH.kart.maxSpeed) * -0.05 + (falling ? Math.min(1.2, ft * 2.2) * (ground.lat > 0 ? 1 : -1) : 0);
  const ghost = !!room.round.rush?.ghost.includes(id);
  const blink = ghost && Math.floor(now * 9) % 2 === 0;
  g.position.set(x, ground.y - drop + floatY + hop + flipY + (knocked ? 0.4 : 0), z);
  g.rotation.set(ground.pitch, yaw, roll, 'YXZ');
  g.visible = !blink && p.status !== 'waiting' && !(window as unknown as { __cnHidePlayers?: boolean }).__cnHidePlayers;
  const pose: KartPose = kartPoses.get(id) ?? { x, y: 0, z, yaw, pitch: 0, roll: 0, speed: 0, steer: 0, spin: 0, visible: true, colorway: args.colorway, ghost, frame: 0 };
  Object.assign(pose, { x, y: ground.y - drop + floatY + hop + flipY + (knocked ? 0.4 : 0), z, yaw, pitch: ground.pitch, roll, speed, steer, spin: st.spin, visible: g.visible, colorway: args.colorway, ghost, frame: fleetFrame() });
  kartPoses.set(id, pose);
  if (inst) {
    inst.root.position.set(0, SEAT.y, SEAT.z);
    // the race winner cheers on through the results; everyone else for a few seconds after their finish
    const winner = room.round.rush?.fin[0] === id && room.round.phase === 'results';
    inst.update(dt, { speed: 0, status: p.status === 'captured' || p.status === 'spotted' ? 'active' : p.status, greenActive: false, down: 0, seated: true, steer,
      jolt: Math.max(0, Math.min(1, (st.wobbleUntil - now) / 0.8)) + (knocked || flipping ? 1 : 0), recover: Math.max(0, 1 - (now - st.rewindAt) / 1.2),
      cheer: winner || (p.status === 'finished' && now - st.finishAt < CHEER_S) });
    inst.material.color.setRGB(1, 1, 1);
  }
  return camera.position.distanceTo(g.position);
}

export function forgetKart(id: string): void { live.delete(id); kartPoses.delete(id); }
