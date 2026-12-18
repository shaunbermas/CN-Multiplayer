import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { COLLISION, inputFromKeys, progress, redStep, ROUND, segmentAt, SIM_DT, type RedWatch } from '@cn-trials/shared';
import { freezeView, isFrozen, markCaught } from './freeze.ts';
import { IceShell, iceWarmupObject } from './ice.ts';
import { shadowLights } from './shadowLights.ts';
import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { GroundFx, groundFx, groundFxStatus, nearestWet } from './groundFx.ts';
import { ContestantInstance, assignLods, contestantCpu, enableShadowLayer, contestantAsset, contestantStatus, loadContestant, setColorway, type ContestantAsset } from './contestant.ts';
import type { PlayerView, TrialRoom } from '../net.ts';
import { agBoost, hud } from './hudStore.ts';
import { AdaptiveQuality, quality, restartWarmup } from './quality.ts';
import { HOLD_MAX_MS, QUALITY_ORDER, dprSteps, saveSetting, sceneTarget, setQuality, stageCompiling, stageWarm, startSetting, weakGpu } from './qualityStore.ts';
import { attachInput, input } from './input.ts';
import { spectate, spectateStep } from './spectate.ts';
import { Predictor } from './predictor.ts';
import { sfx } from './audio.ts';
import { PerfProbe, perfEnabled } from './PerfOverlay.tsx';
import { STAGE_SCENES } from '../stages/registry.ts';
import { activeStage } from './stage.ts';
import { colorOf } from './teamColors.ts';
import { AGAWAN, HUNT, getStage, greenTime, lineOfSight, obstacleWalls, type Rect, type TeamSlot } from '@cn-trials/shared';
import { scheduleFor, signalView } from './roundClock.ts';
import { RushController, kartCanMove, rushHud } from '../stages/rush/RushController.tsx';
import { kartPoses, localKart } from '../stages/rush/rushClient.ts';
import { rushLive } from '../stages/rush/RushLive.tsx';
import { rushFx } from '../stages/rush/RushFx.tsx';
import { rushIce } from '../stages/rush/RushIce.tsx';
import { dressingStats } from '../stages/rush/RushDressing.tsx';
import { KartFleet, driveKartContestant, forgetKart, fleetStatus, fleetFrame, kartIce } from '../stages/rush/KartFleet.tsx';

/** The room is racing karts (Stage 03 · Christmas Rush, decision 060). */
export function isRush(room: TrialRoom): boolean { return activeStage(room).def.rules === 'kart_race'; }


/** Collision walls for prediction: the same set the server uses (stage walls + obstacle twist in a round). */
export function wallsFor(room: TrialRoom): Rect[] {
  const { geo, obstacles, def } = activeStage(room);
  // The Hunt: the hunter gates are walls until the server opens them (end of the head start).
  if (def.hunt) return room.round.phase !== 'lobby' && !room.round.hunt?.released ? [...geo.walls, ...def.hunt.layout.gates] : geo.walls;
  if (!room.round.obstacles || !obstacles) return geo.walls;
  const elapsed = room.round.phase === 'active' ? signalView(room).elapsed : 0; // lobby: the gate at rest
  return [...geo.walls, ...obstacleWalls(obstacles, greenTime(scheduleFor(room.round.seed), elapsed))];
}

/** Live contestant instances by player id (test hooks and stats), and their camera distance this frame. */
export const contestantInstances = new Map<string, ContestantInstance>();
/** Seconds a spotted player watches their own fall before the camera spectates others (decision 037). */
export const SPOTTED_HOLD_S = 3;

const lodDist = new Map<string, number>();
const cpuAcc = { ms: 0 };

function useContestantAsset(): ContestantAsset | null {
  const [asset, setAsset] = useState(contestantAsset());
  useEffect(() => {
    if (asset) return;
    let live = true;
    loadContestant().then((a) => { if (live) setAsset(a); }).catch(() => { /* status says error; the name tag still shows */ });
    return () => { live = false; };
  }, [asset]);
  return asset;
}


/** Movement is allowed in the lobby (practice) and for active or finished players during the round. */
export function canMove(room: TrialRoom): boolean {
  const me = room.self;
  if (!me) return false;
  if (isRush(room)) return kartCanMove(room); // karts: lobby practice, or the race after GO (not while falling)
  if (me.down > 0) return false; // knocked down by a collision (server-authoritative): no control until back up
  if (room.round.phase === 'lobby') return true;
  if (room.round.paused) return false; // the host paused the room
  if (isFrozen(room)) return false; // Stage 01: frozen in ice until 2 s after the next GO (decision 054)
  if (room.hunt && (room.hunt.captured || room.hunt.hide)) return false; // The Hunt: caught, or inside a hiding place
  return room.round.phase === 'active' && (me.status === 'active' || me.status === 'finished');
}

/** The team colour a player's suit wears, or null outside a team stage (decision 048: teams only in Agawan Base). */
function teamCoatOf(room: TrialRoom, id: string): string | null {
  if ((room.round.stage || room.stage) !== AGAWAN.id) return null;
  const team = (room.round.phase !== 'lobby' ? room.round.agawan?.teamOf?.[id] : undefined) ?? room.teams?.members[id];
  return team ? colorOf(room, team as TeamSlot) : null;
}

function Contestant({ id, room, local, predictor }: { id: string; room: TrialRoom; local: boolean; predictor?: React.RefObject<Predictor | null> }) {
  const group = useRef<THREE.Group>(null);
  const marker = useRef<THREE.Group>(null);
  const { camera } = useThree();
  const [status, setStatus] = useState(room.players.get(id)?.status ?? 'active');
  const p0 = room.players.get(id);
  const [colorway, setColorwayState] = useState(p0?.colorway);
  const asset = useContestantAsset();
  // Shared contestant: one clone per player (geometry and textures shared), created once the asset is loaded.
  const inst = useMemo(() => (asset ? new ContestantInstance(asset, colorway ?? 'CW01') : null), [asset]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!inst) return;
    contestantInstances.set(id, inst);
    return () => { contestantInstances.delete(id); lodDist.delete(id); forgetKart(id); inst.dispose(); };
  }, [inst, id]);
  // Team stages (Agawan Base): the suit takes the team colour, in the team lobby and in play (owner, 2 Dec 2026).
  const [teamCoat, setTeamCoat] = useState<string | null>(null);
  useEffect(() => { if (inst && colorway) setColorway(inst.material, colorway, teamCoat); }, [inst, colorway, teamCoat]);
  // Decision 054: the ice a caught contestant is held in (Stage 01), seeded by the player id so everyone sees the same.
  const ice = useMemo(() => new IceShell([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)), [id]);
  const anim = useRef({ speed: 0, vx: 0, vz: 0, face: p0?.yaw ?? 0, lastX: p0?.x ?? 0, lastZ: p0?.z ?? 0, fall: 0, emoteAt: Date.now(), stepDist: 0, side: 1, audioDist: 0, turn: 0, animDt: 0, animN: 0, animStatus: p0?.status ?? 'active' });
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const g = group.current;
    const p = room.players.get(id);
    if (!g || !p) return;
    if (p.status !== status) setStatus(p.status);
    if (p.colorway !== colorway) setColorwayState(p.colorway);
    const tc = teamCoatOf(room, id);
    if (tc !== teamCoat) setTeamCoat(tc);
    const spotted = p.status === 'spotted' || p.status === 'captured';
    // The Hunt snapshots leave out players you cannot see (walls, hiding places): their model is hidden too.
    g.visible = (p.seen || local) && !(status === 'waiting' && local) && !(local && room.hunt?.hide)
      && !(window as unknown as { __cnHidePlayers?: boolean }).__cnHidePlayers; // test hook: empty stage renders (menu art)
    // Christmas Rush: the contestant sits in their kart; the kart's pose replaces the walking presentation.
    if (isRush(room)) {
      if (marker.current) marker.current.visible = false;
      lodDist.set(id, driveKartContestant({ id, room, local, group: g, inst, dt: Math.min(dt, 0.1), camera, colorway: p.colorway }));
      // thin ice: the Stage 01 ice block, stretched round the kart and its driver
      const ki = kartIce(id);
      ice.root.scale.set(1.75, 0.8, 2.3); ice.root.position.y = -0.15;
      ice.update(dt, ki.frozen, ki.left);
      return;
    }
    if (inst && inst.root.position.y !== 0) inst.root.position.set(0, 0, 0); // back from a kart stage
    if (ice.root.scale.x !== 1) { ice.root.scale.set(1, 1, 1); ice.root.position.y = 0; }
    if (g.rotation.x !== 0 || g.rotation.z !== 0) { g.rotation.x = 0; g.rotation.z = 0; g.position.y = 0; }
    const hunter = !!room.round.hunt?.hunters.includes(id);
    if (marker.current) marker.current.visible = hunter && room.round.phase !== 'lobby' && p.status !== 'captured';
    // Crouch (The Hunt): a lower stance, presentation only (the local player shows their own key at once).
    const crouching = room.round.hunt && p.status === 'active' && (local ? input.crouch : false);
    if (inst) inst.root.scale.y += ((crouching ? 0.8 : 1) - inst.root.scale.y) * Math.min(1, dt * 12);
    if (local && predictor?.current && isFrozen(room)) {
      // Frozen in ice: drawn exactly at the held spot (the predictor's own state), never an interpolated or smoothed
      // copy that could sit a step away from where we were caught (CI run 50211989938 saw 0.09 m).
      const st = predictor.current.state;
      g.position.set(st.x, 0, st.z);
    } else if (local && predictor?.current && canMove(room)) {
      // Interpolated between fixed steps (LocalController runs first each frame), so no stair-stepping.
      const r = predictor.current.render;
      g.position.set(r.x, 0, r.z);
    } else {
      // Remote players (and a frozen local player): snapshots arrive at 20 Hz. Optimisation pass (25 Nov 2026):
      // drawn from an interpolation buffer 0.1 s behind the server (room.sample), so they move at their real speed
      // without the stutter of extrapolate-and-correct. A light smoothing pass removes any remaining step.
      const sm = room.sample(id);
      const tx = sm ? sm.x : p.x, tz = sm ? sm.z : p.z;
      if (Math.hypot(tx - g.position.x, tz - g.position.z) > 6) g.position.set(tx, 0, tz); // respawn: cut
      const k = 1 - Math.exp(-dt * 30);
      g.position.x += (tx - g.position.x) * k;
      g.position.z += (tz - g.position.z) * k;
    }
    const a = anim.current;
    const step = Math.min(dt, 0.1);
    const fv = freezeView(room, id);
    const iced = ice.update(dt, fv.frozen, fv.thawing ? fv.left : Infinity);
    const dx = g.position.x - a.lastX, dz = g.position.z - a.lastZ;
    a.lastX = g.position.x; a.lastZ = g.position.z;
    const ks = 1 - Math.exp(-step * 10);
    a.vx += ((step > 0 ? dx / step : 0) - a.vx) * ks;
    a.vz += ((step > 0 ? dz / step : 0) - a.vz) * ks;
    a.speed = Math.min(8, Math.hypot(a.vx, a.vz));
    // Owner feedback (decision 031): contestants turn to face where they move, all the way round (360°),
    // instead of always facing the camera. Facing is presentation only; the server owns positions.
    const faceBefore = a.face;
    if (a.speed > 0.35 && !spotted && !fv.frozen) {
      const target = Math.atan2(-a.vx, -a.vz); // yaw 0 faces -Z
      let d = target - a.face;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      a.face += d * (1 - Math.exp(-step * 12));
    }
    a.turn += ((step > 0 ? (a.face - faceBefore) / step : 0) - a.turn) * (1 - Math.exp(-step * 10));
    g.rotation.y = a.face;
    a.stepDist += Math.hypot(dx, dz);
    // Your own footsteps (sound, decision 034 B): one soft scuff per stride while you walk.
    if (local && inst && !inst.airborne && a.speed > 0.8 && p.status === 'active') {
      a.audioDist += Math.hypot(dx, dz);
      if (a.audioDist > 0.62) { a.audioDist = 0; sfx.footstep(); }
    }
    a.fall += ((spotted ? 1 : 0) - a.fall) * (1 - Math.exp(-step * 6));
    const tint = 1 - a.fall * 0.5; // spotted contestants grey out (playful, no harm: spec §7)
    if (inst) {
      // lobby emotes broadcast by the server (visual only)
      for (const e of room.emotes) if (e.id === id && e.at > a.emoteAt) { a.emoteAt = e.at; inst.emote(e.e); }
      // Optimisation pass (25 Nov 2026): far crowd members (lowest LOD) animate every 2nd frame, very far ones every
      // 3rd, with the skipped time added in, so they keep their pace; near ones and you update every frame.
      const prevDist = lodDist.get(id) ?? 0;
      const every = local || inst.lod < 2 ? 1 : prevDist > 45 ? 3 : 2;
      a.animDt += step;
      // Frozen (decision 054): the pose is held exactly as it was caught, mid-stride, until the ice breaks.
      if (fv.frozen) a.animDt = 0;
      else if (++a.animN % every === 0 || p.status !== a.animStatus) {
        const t0 = performance.now();
        inst.update(a.animDt, { speed: a.speed, status: p.status === 'captured' ? 'spotted' : p.status, greenActive: room.round.phase === 'active' && room.round.signal === 'green', down: p.down, turn: a.turn });
        cpuAcc.ms += performance.now() - t0;
        a.animDt = 0;
        a.animStatus = p.status;
      }
      const dist = camera.position.distanceTo(g.getWorldPosition(tmp));
      lodDist.set(id, dist);
      // Ground effects (decision 031): dust on dry concrete, splashes in puddles.
      const fx = groundFx.current;
      if (fx) {
        const fwdX = -Math.sin(a.face), fwdZ = -Math.cos(a.face);
        const dirX = a.speed > 0.2 ? a.vx / a.speed : 0, dirZ = a.speed > 0.2 ? a.vz / a.speed : 0;
        for (const ev of inst.events) {
          const ahead = ev === 'dive' ? 0.55 : 0;
          fx.emit(ev, g.position.x + fwdX * ahead, g.position.z + fwdZ * ahead, dirX, dirZ);
        }
        // footsteps: one puff per stride, near the camera only (Low: only your own contestant)
        const stride = a.speed > 2.2 ? 0.46 : 0.32;
        if (a.stepDist > stride) {
          a.stepDist = 0;
          if (a.speed > 0.5 && !spotted && !inst.airborne && (quality.tier === 'low' ? local : dist < 30)) {
            a.side = -a.side;
            fx.emit('step', g.position.x + Math.cos(a.face) * 0.08 * a.side, g.position.z - Math.sin(a.face) * 0.08 * a.side, dirX, dirZ);
          }
        }
      }
      inst.events.length = 0;
      // Frozen: the coat takes a cold blue tint while in the ice (lighting only; the colourway is unchanged).
      if (iced > 0) inst.material.color.setRGB(tint + (0.62 - tint) * iced, tint + (0.86 - tint) * iced, tint + (1.18 - tint) * iced);
      else inst.material.color.setRGB(tint, tint, tint);
      return;
    }
  });
  return (
    <group ref={group} position={[p0?.x ?? 0, 0, p0?.z ?? 0]} name={`PLAYER_${id}`}>
      {inst && <primitive object={inst.root} />}
      <primitive object={ice.root} />
      {/* The Hunt hunter marker and Pulse Detector blockout (one shared model; no new character). */}
      <group ref={marker} visible={false} name="S02_HUNTER_MARKER">
        <mesh position={[0, 1.95, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.12, 0.22, 4]} /><meshBasicMaterial color="#e2332b" /></mesh>
        <mesh position={[0.32, 0.72, -0.12]} name="S02_PULSE_DETECTOR"><boxGeometry args={[0.1, 0.06, 0.3]} /><meshStandardMaterial color="#2b2f33" metalness={0.6} roughness={0.5} emissive="#ff7a1a" emissiveIntensity={0.25} /></mesh>
      </group>
    </group>
  );
}


/**
 * Name tags for every contestant in ONE overlay (optimisation pass, 25 Nov 2026). Before, each contestant had its
 * own drei <Html>, which projected, measured and restyled 30 DOM nodes every frame. Here one pass projects them,
 * hides the ones behind the camera, too far to read (over 45 m) or not visible to us, and touches the DOM only
 * when a value changes. Same look: the tag scales with distance like Html's distanceFactor 9 did.
 */
const TAG_MAX_DIST = 45;
/** Agawan Base (owner, 17 Dec 2026: "players will not see each other right away on their respective bases"): a
 *  rival's tag shows only within the mist's reach and in clear line of sight (houses, stalls and jeepneys hide it).
 *  Teammates' tags still show up to TAG_MAX_DIST. Sight is re-checked a few times a second per tag. */
const AGAWAN_RIVAL_TAG_M = 16;
let agawanSightWalls: readonly Rect[] | null = null;
/** Decision 083: walls tall enough to hide the camera behind (Agawan Base houses, the block's shell and stores). */
let agawanCamWalls: readonly Rect[] | null = null;
/**
 * Decision 083 (owner: "fix more the physics ... bumping on houses"): the follow camera no longer ends up inside a house
 * in the narrow alleys. Returns how far along anchor -> camera (0..1) the first wall (grown by `pad`) starts.
 */
function camBlock(ax: number, az: number, bx: number, bz: number, walls: readonly Rect[], pad: number): number {
  const dx = bx - ax, dz = bz - az;
  let best = 1;
  for (const w of walls) {
    const x0 = w.minX - pad, x1 = w.maxX + pad, z0 = w.minZ - pad, z1 = w.maxZ + pad;
    if (ax > x0 && ax < x1 && az > z0 && az < z1) continue; // the anchor itself is inside (pushed by a bump): ignore
    let t0 = 0, t1 = 1;
    if (Math.abs(dx) < 1e-9) { if (ax < x0 || ax > x1) continue; } else {
      let a = (x0 - ax) / dx, b = (x1 - ax) / dx; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (Math.abs(dz) < 1e-9) { if (az < z0 || az > z1) continue; } else {
      let a = (z0 - az) / dz, b = (z1 - az) / dz; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (t0 <= t1 && t0 < best) best = t0;
  }
  return best;
}
function NameTags({ room }: { room: TrialRoom }) {
  const { gl, camera, size } = useThree();
  const layer = useMemo(() => {
    const d = document.createElement('div');
    d.className = 'nametags';
    d.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:1';
    return d;
  }, []);
  const tags = useRef(new Map<string, { el: HTMLDivElement; text: string; cls: string; shown: boolean; tf: string; z: number; los?: boolean; losAt?: number }>());
  useEffect(() => {
    const parent = gl.domElement.parentElement;
    parent?.appendChild(layer);
    return () => { layer.remove(); tags.current.clear(); };
  }, [gl, layer]);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const k = 9 / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const seenIds = new Set<string>();
    const agTeams = room.round.phase !== 'lobby' ? room.round.agawan?.teamOf : undefined;
    const agMine = room.agawan?.team;
    const rushTags = isRush(room);
    for (const [id, p] of room.players) {
      const out = p.status === 'spotted' || p.status === 'captured';
      if (id === room.id && (!out || agTeams)) continue;
      seenIds.add(id);
      let t = tags.current.get(id);
      if (!t) {
        const el = document.createElement('div');
        el.style.cssText = 'position:absolute;left:0;top:0;will-change:transform';
        layer.appendChild(el);
        t = { el, text: '', cls: '', shown: true, tf: '', z: -1 };
        tags.current.set(id, t);
      }
      const obj = contestantInstances.get(id)?.root.parent ?? null; // the PLAYER_<id> group (drawn position)
      const x = obj ? obj.position.x : p.x, z = obj ? obj.position.z : p.z;
      v.set(x, 1.65 + (obj ? obj.position.y : 0) + (rushTags ? 0.4 : 0), z);
      const dist = v.distanceTo(cam.position);
      v.project(cam);
      let show = (p.seen !== false || id === room.id) && v.z < 1 && dist < TAG_MAX_DIST && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
      const rivalTeam = agTeams?.[id];
      if (show && rivalTeam && agMine && rivalTeam !== agMine) {
        if (dist > AGAWAN_RIVAL_TAG_M) show = false;
        else {
          const now = performance.now();
          if (t.losAt === undefined || now - t.losAt > 200) {
            agawanSightWalls ??= (getStage(AGAWAN.id).agawan?.layout.walls ?? []).filter((w) => !w.see);
            t.los = lineOfSight(cam.position.x, cam.position.z, x, z, agawanSightWalls as never);
            t.losAt = now;
          }
          show = !!t.los;
        }
      }
      if (show !== t.shown) { t.el.style.display = show ? '' : 'none'; t.shown = show; }
      if (!show) continue;
      // Agawan Base: every tag carries the team letter and colour (decision: coloured ring and name tag, coats
      // untouched); a prisoner keeps their name, marked as held.
      const team = agTeams?.[id];
      const frozen = !team && p.frozen > 0;
      const text = team ? p.name : frozen ? `${p.name} · FROZEN` : p.status === 'spotted' ? 'SPOTTED!' : p.status === 'captured' ? 'CAUGHT' : p.name;
      const cls = team ? `nametag team team-${team}${p.status === 'captured' ? ' held' : ''}${team === agMine ? ' mate' : ''}` : `nametag ${out || frozen ? 'spotted' : p.status}`;
      if (text !== t.text) { t.el.textContent = text; t.text = text; }
      if (cls !== t.cls) { t.el.className = cls; t.cls = cls; if (team) t.el.dataset.team = team; else delete t.el.dataset.team; }
      const tc = team ? colorOf(room, team) : '';
      if (t.el.style.getPropertyValue('--t') !== tc) { if (tc) t.el.style.setProperty('--t', tc); else t.el.style.removeProperty('--t'); }
      const sx = ((v.x + 1) / 2) * size.width, sy = ((1 - v.y) / 2) * size.height;
      const sc = Math.min(2, k / Math.max(dist, 0.5));
      const tf = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%) scale(${sc.toFixed(3)})`;
      if (tf !== t.tf) { t.el.style.transform = tf; t.tf = tf; }
      const zi = Math.round(1000 - dist * 10);
      if (zi !== t.z) { t.el.style.zIndex = String(zi); t.z = zi; } // DOM writes only on change (each one restyles)
    }
    for (const [id, t] of tags.current) if (!seenIds.has(id)) { t.el.remove(); tags.current.delete(id); }
  });
  return null;
}

/**
 * Decision 097 (owner, 18 Dec 2026: "add shadow for all players in stage 1 and 2. But if it will add delay, lag or any
 * latency issue. Do not add it") and decision 098 ("make the shadow more shaped to the character and based it on the
 * lighting physics where the light comes from"): under every contestant in Stages 01 and 02 a soft contact shadow,
 * plus the shape of a hooded contestant thrown away from each of the two lights that light them most (shadowLights.ts:
 * the Stage 01 floodlight towers, the Stage 02 street lamps). A shadow is as long as the light is low (similar
 * triangles), softer towards its tip, and as dark as the light is near. The shape is drawn in the shader (signed
 * distances), so the whole crowd is still one instanced quad: one draw call, no shadow maps, no extra lights.
 */
const SHADOW_MAX = 32 * 3;
const FIGURE_H = 1.6; // a contestant's height (m)
const SHADOW_FRAG = /* glsl */ `
  varying vec2 vUv; varying vec4 vS;
  float capsule(vec2 p, vec2 a, vec2 b, float r) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
  void main() {
    float L = vS.x;
    float a;
    if (L <= 0.0) {
      // contact shadow round the feet
      vec2 p = vec2((vUv.x - 0.5) * vS.y, (vUv.y - 0.5) * vS.z);
      // decision 099: a faint, wide falloff (no solid disc under the feet)
      a = 1.0 - smoothstep(0.0, 0.6, length(p / vec2(1.0, 0.85)));
      a *= a;
    } else {
      // the hooded coat, the arms and the hood, laid along the ground from the feet (y = 0) to the tip (y = L)
      vec2 p = vec2((vUv.x - 0.5) * vS.y, vUv.y * vS.z - 0.3);
      float s = max(1.0, L / ${FIGURE_H.toFixed(2)});
      float coatTop = 0.68 * L;
      float coatHalf = mix(0.25, 0.17, clamp(p.y / coatTop, 0.0, 1.0));
      float dCoat = max(abs(p.x) - coatHalf, max(-p.y - 0.1, p.y - coatTop));
      float dArms = capsule(p, vec2(0.0, 0.40 * L), vec2(0.0, 0.62 * L), 0.27);
      vec2 h = (p - vec2(0.0, 0.83 * L)) / vec2(0.2, 0.2 * s);
      float dHood = (length(h) - 1.0) * 0.2;
      float d = min(min(dCoat, dArms), dHood);
      // decision 099 (owner: "smoother and a bit faded. Not too harsh and not too solid"): a wide penumbra that grows
      // away from the feet, a fade towards the tip, and no shadow right under the feet (the contact shadow is there,
      // and the two used to stack into a solid patch)
      float pen = 0.07 + 0.1 * clamp(p.y, 0.0, 6.0);
      a = (1.0 - smoothstep(-pen, pen, d)) * (1.0 - 0.6 * smoothstep(0.0, L * 1.05, p.y)) * smoothstep(0.05, 0.45, p.y);
    }
    a *= vS.w;
    if (a < 0.004) discard;
    gl_FragColor = vec4(0.01, 0.02, 0.05, a); // a cool tint, so it reads as shade on the ground, not paint
  }`;
function PlayerShadows({ room }: { room: TrialRoom }) {
  const mesh = useMemo(() => {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
      vertexShader: 'attribute vec4 aShadow; varying vec2 vUv; varying vec4 vS; void main(){ vUv = uv; vS = aShadow; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: SHADOW_FRAG,
    });
    // a unit quad on the ground running from z = 0 (uv.y 0) to z = -1 (uv.y 1): local -Z points away from the light
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    g.setAttribute('aShadow', new THREE.InstancedBufferAttribute(new Float32Array(SHADOW_MAX * 4), 4));
    const im = new THREE.InstancedMesh(g, m, SHADOW_MAX);
    im.name = 'PLAYER_CONTACT_SHADOWS'; im.frustumCulled = false; im.count = 0; im.renderOrder = 2;
    return im;
  }, []);
  useEffect(() => () => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }, [mesh]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), v: new THREE.Vector3(), sc: new THREE.Vector3(), best: [0, 0, 0, 0] }), []);
  useFrame(() => {
    const attr = mesh.geometry.getAttribute('aShadow') as THREE.InstancedBufferAttribute;
    const arr = attr.array as Float32Array;
    let i = 0;
    const put = (x: number, z: number, dx: number, dz: number, len: number, wide: number, back: number, s: THREE.Vector4Tuple) => {
      tmp.e.set(0, Math.atan2(-dx, -dz), 0); tmp.q.setFromEuler(tmp.e);
      tmp.v.set(x - dx * back, 0.025, z - dz * back);
      mesh.setMatrixAt(i, tmp.m.compose(tmp.v, tmp.q, tmp.sc.set(wide, 1, len)));
      arr.set(s, i * 4); i++;
    };
    for (const [id, p] of room.players) {
      if (i > SHADOW_MAX - 3 || (p.seen === false && id !== room.id) || p.status === 'waiting' || p.away) continue;
      const obj = contestantInstances.get(id)?.root.parent;
      if (!obj || !obj.visible) continue;
      const x = obj.position.x, z = obj.position.z;
      const up = Math.max(0, obj.position.y), f = 1 / (1 + up * 0.8); // smaller and fainter while off the ground
      put(x, z, 0, 1, 1.05, 1.25, 0.525, [0, 1.25, 1.05, 0.34 * f]);
      // the two lights that light this contestant most
      const b = tmp.best; b[0] = -1; b[1] = 0; b[2] = -1; b[3] = 0;
      for (let k = 0; k < shadowLights.length; k++) {
        const l = shadowLights[k];
        const d = Math.hypot(x - l.x, z - l.z);
        const w = l.power / (1 + Math.pow(d / l.reach, l.sharp));
        if (w > b[1]) { b[2] = b[0]; b[3] = b[1]; b[0] = k; b[1] = w; } else if (w > b[3]) { b[2] = k; b[3] = w; }
      }
      for (const [k, w] of [[b[0], b[1]], [b[2], b[3]]]) {
        if (k < 0 || w < 0.05) continue;
        const l = shadowLights[k];
        const dx = x - l.x, dz = z - l.z, d = Math.hypot(dx, dz);
        if (d < 0.25) continue; // straight overhead: only the contact shadow
        const len = Math.min(5.5, Math.max(0.35, (FIGURE_H * d) / Math.max(0.4, l.y - FIGURE_H)));
        // the quad is long and wide enough that the widening penumbra fades out inside it (no clipped edges)
        const quad = len + 0.3 + 0.9, wide = Math.min(2.6, 1.0 + 0.24 * len);
        put(x, z, dx / d, dz / d, quad, wide, 0.3, [len, wide, quad, Math.min(0.42, w * 0.46) * f]);
      }
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    attr.needsUpdate = true;
  });
  return <primitive object={mesh} />;
}

/** Agawan Base: a team-coloured ring on the ground under every contestant (one instanced mesh). */
function TeamRings({ room }: { room: TrialRoom }) {
  const mesh = useMemo(() => {
    const g = new THREE.RingGeometry(0.42, 0.56, 32).rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false });
    const im = new THREE.InstancedMesh(g, m, 32);
    im.name = 'S02A_TEAM_RINGS';
    im.frustumCulled = false;
    im.count = 0;
    im.renderOrder = 3;
    return im;
  }, []);
  useEffect(() => () => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }, [mesh]);
  const mtx = useMemo(() => new THREE.Matrix4(), []), col = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const teamOf = room.round.phase !== 'lobby' ? room.round.agawan?.teamOf : undefined;
    if (!teamOf) { mesh.count = 0; return; }
    let i = 0;
    for (const [id, p] of room.players) {
      const team = teamOf[id];
      if (!team || i >= 32 || (p.seen === false && id !== room.id)) continue;
      const obj = contestantInstances.get(id)?.root.parent ?? null;
      const x = obj ? obj.position.x : p.x, z = obj ? obj.position.z : p.z;
      const sc = id === room.id ? 1.15 : 1;
      mesh.setMatrixAt(i, mtx.makeScale(sc, 1, sc).setPosition(x, 0.04, z));
      mesh.setColorAt(i, col.set(colorOf(room, team as TeamSlot)).multiplyScalar(p.status === 'captured' ? 0.45 : 1));
      i++;
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return <primitive object={mesh} />;
}

/**
 * Agawan Base: an enemy marker above every rival, like the hunter's marker in The Hunt but bigger and in the rival
 * team's colour (owner's request, decision 047), with their hearts as pips underneath so you can see how many more
 * taps they need. Teammates get no marker (their ring and name tag already say "friend"). Two instanced meshes for
 * the whole crowd: two draw calls, whatever the player count.
 */
const MARKER_MAX = 32;
function EnemyMarkers({ room }: { room: TrialRoom }) {
  const { cones, pips } = useMemo(() => {
    const cg = new THREE.ConeGeometry(0.2, 0.36, 4).rotateX(Math.PI);
    const cones = new THREE.InstancedMesh(cg, new THREE.MeshBasicMaterial({ toneMapped: false }), MARKER_MAX);
    cones.name = 'S02A_ENEMY_MARKERS';
    const pips = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.075, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), MARKER_MAX * AGAWAN.health.max);
    pips.name = 'S02A_ENEMY_HEARTS';
    for (const m of [cones, pips]) { m.frustumCulled = false; m.count = 0; m.renderOrder = 4; }
    return { cones, pips };
  }, []);
  useEffect(() => () => { for (const m of [cones, pips]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }, [cones, pips]);
  const mtx = useMemo(() => new THREE.Matrix4(), []), col = useMemo(() => new THREE.Color(), []);
  const full = useMemo(() => new THREE.Color('#ff4d6d'), []), empty = useMemo(() => new THREE.Color('#3a3540'), []);
  useFrame(({ clock }) => {
    const ag = room.round.agawan, mine = room.agawan?.team;
    if (!ag || !mine || room.round.phase === 'lobby') { cones.count = 0; pips.count = 0; return; }
    let i = 0, j = 0;
    const t = clock.elapsedTime;
    for (const [id, p] of room.players) {
      const team = ag.teamOf[id];
      if (!team || team === mine || id === room.id || p.status === 'captured' || p.seen === false || i >= MARKER_MAX) continue;
      const obj = contestantInstances.get(id)?.root.parent ?? null;
      const x = obj ? obj.position.x : p.x, z = obj ? obj.position.z : p.z;
      const bob = Math.sin(t * 3 + i) * 0.06;
      const safe = ag.protected.includes(id);
      cones.setMatrixAt(i, mtx.makeTranslation(x, 2.3 + bob, z));
      cones.setColorAt(i, col.set(colorOf(room, team)).multiplyScalar(safe ? 0.4 : 1));
      i++;
      const hp = ag.hp[id] ?? AGAWAN.health.max;
      for (let k = 0; k < AGAWAN.health.max; k++) {
        pips.setMatrixAt(j, mtx.makeTranslation(x + (k - (AGAWAN.health.max - 1) / 2) * 0.19, 2.02 + bob, z));
        pips.setColorAt(j, k < hp ? full : empty);
        j++;
      }
    }
    cones.count = i; pips.count = j;
    for (const m of [cones, pips]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  });
  return <><primitive object={cones} /><primitive object={pips} /></>;
}

/** Contestant statistics for tests (window.__cn.contestants()). */
function contestantStats(scene: THREE.Object3D) {
  const geos = new Map<string, THREE.BufferGeometry>(), mats = new Set<string>(), tex = new Set<string>(), skels = new Set<string>();
  const lod = [0, 0, 0];
  let meshes = 0;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !/^CNT_Contestant_LOD/.test(m.name)) return;
    meshes++;
    geos.set(m.geometry.uuid, m.geometry);
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) skels.add((m as THREE.SkinnedMesh).skeleton.uuid);
    const mat = m.material as THREE.MeshStandardMaterial;
    mats.add(mat.uuid);
    if (mat.normalMap) tex.add(mat.normalMap.uuid);
    const det = mat.userData?.uniforms?.uDetail?.value as THREE.Texture | undefined;
    if (det) tex.add(det.uuid);
  });
  for (const i of contestantInstances.values()) lod[i.lod]++;
  return {
    system: 'shared',
    ready: contestantStatus.state === 'ready',
    state: contestantStatus.state, error: contestantStatus.error, loadMs: contestantStatus.loadMs, clips: contestantStatus.clips,
    instances: contestantInstances.size,
    meshes, uniqueGeometries: geos.size, skeletons: skels.size,
    geometryBytes: [...geos.values()].reduce((n, g) => n + Object.values(g.attributes).reduce((k, a) => k + ((a as THREE.BufferAttribute).array?.byteLength ?? 0), 0) + (g.index?.array.byteLength ?? 0), 0),
    animationCpuMsPerFrame: +contestantCpu.msPerFrame.toFixed(3), uniqueMaterials: mats.size, uniqueTextures: tex.size, lod,
    colorways: [...contestantInstances.values()].map((i) => i.material.userData.colorway as string),
  };
}

/** Owns the scene's ground effects (dust and splashes): one particle draw call and one ripple draw call. */
function GroundFxLayer() {
  const { scene, size, camera } = useThree();
  const fx = useMemo(() => new GroundFx(), []);
  useEffect(() => {
    scene.add(fx.points, fx.rings);
    groundFx.current = fx;
    return () => { scene.remove(fx.points, fx.rings); fx.dispose(); if (groundFx.current === fx) groundFx.current = null; };
  }, [scene, fx]);
  useFrame((_, dt) => {
    fx.density = 0; // owner (25 Nov 2026): no particles; puddle ripples only
    fx.setViewport(size.height, (camera as THREE.PerspectiveCamera).fov ?? 60);
    fx.update(Math.min(dt, 0.1));
  });
  return null;
}

function ContestantHooks({ room }: { room: TrialRoom }) {
  const { scene, gl, camera } = useThree();
  // one LOD decision per frame for everyone (budgeted), after each contestant measured its distance
  const shadowCheck = useRef(0);
  useFrame(() => {
    if (++shadowCheck.current % 60 === 1) enableShadowLayer(scene); // lights can change with the quality tier
    contestantCpu.msPerFrame += (cpuAcc.ms - contestantCpu.msPerFrame) * 0.05;
    cpuAcc.ms = 0;
    const items: { inst: ContestantInstance; dist: number }[] = [];
    for (const [id, inst] of contestantInstances) items.push({ inst, dist: id === room.id ? 0 : lodDist.get(id) ?? 99 });
    assignLods(items, quality.tier);
  });
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__cnContestants = () => contestantStats(scene);
    w.__cnGroundFx = () => ({ ...groundFxStatus });
    w.__cnNearestWet = (x: number, z: number) => nearestWet(x, z);
    // Test / preview hook: emit a ground effect and advance it, so a capture can show it mid-air.
    w.__cnEmitGround = (kind: 'step' | 'skid' | 'land' | 'dive' | 'flop', x: number, z: number, advance = 0.15) => {
      const fx = groundFx.current;
      if (!fx) return null;
      fx.emit(kind, x, z);
      fx.update(advance);
      return { ...groundFxStatus };
    };
    w.__cnFacing = (playerId: string) => scene.getObjectByName(`PLAYER_${playerId}`)?.rotation.y ?? null;
    // Test / preview hook: play any clip of the library on a player (presentation only).
    w.__cnPlayClip = (playerId: string, clip: string) => { contestantInstances.get(playerId)?.play(clip); return contestantInstances.get(playerId)?.currentShot ?? null; };
    // Test hook: render one frame and read it back in the same task (independent of page compositing).
    w.__cnSnapshot = (type = 'image/jpeg') => { gl.render(scene, camera); return gl.domElement.toDataURL(type, 0.9); };
    // Test hook for performance measurements (tests and profiling scripts only).
    w.__cnThree = { scene, gl, camera, THREE };
    return () => { delete w.__cnContestants; delete w.__cnGroundFx; delete w.__cnFacing; delete w.__cnNearestWet; delete w.__cnEmitGround; delete w.__cnPlayClip; delete w.__cnSnapshot; delete w.__cnThree; };
  }, [scene, room, gl, camera]);
  return null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Player-side movement (decision 054): keep our own contestant out of the others, as the room used to. We push only
 * ourselves (each browser does the same for its player), against where the others are drawn. A frozen contestant is
 * a solid block of ice: walk around it. Knock-downs are still decided by the room from everyone's reported moves.
 */
function separate(room: TrialRoom, pr: Predictor): void {
  const phase = room.round.phase;
  if (phase !== 'lobby' && phase !== 'active') return;
  const me = room.self;
  if (!me || (phase === 'active' && me.status !== 'active') || room.hunt?.hide) return;
  const d0 = COLLISION.contactDist;
  for (const [id, p] of room.players) {
    if (id === room.id || !p.seen || p.status === 'waiting' || p.status === 'captured' || p.away) continue;
    if (phase === 'active' && p.status !== 'active') continue;
    const sm = room.sample(id);
    const ox = sm ? sm.x : p.x, oz = sm ? sm.z : p.z;
    const dx = pr.state.x - ox, dz = pr.state.z - oz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= d0 * d0) continue;
    const d = Math.sqrt(d2);
    const nx = d > 1e-6 ? dx / d : (room.id < id ? -1 : 1), nz = d > 1e-6 ? dz / d : 0;
    pr.nudge(nx * (d0 - d), nz * (d0 - d));
  }
}

function LocalController({ room, predictor }: { room: TrialRoom; predictor: React.RefObject<Predictor | null> }) {
  const { camera, gl } = useThree();
  const acc = useRef(0);
  const camPos = useRef(new THREE.Vector3());
  const camDist = useRef(5.5);
  const lastThud = useRef(-1);
  const kick = useRef(0);
  /** Smoothed point the camera rig hangs from; position and look target both derive from it. */
  const anchor = useRef<THREE.Vector3 | null>(null);
  const firstMove = useRef<number | null>(null);
  const clock = useRef(0);
  /** Local clock time when we were spotted, for the death cam (decision 037), or null. */
  const spottedAt = useRef<number | null>(null);
  const capHeld = useRef(false);
  /** Agawan Base: the stage (seed) whose start we already faced the camera for. */
  const facedFor = useRef<number | null>(null);
  /** Player-side movement (decision 054): the room's teleport epoch we have applied. */
  const tpSeen = useRef<number | null>(null);
  /** Stage 01: our own red-light detector (decision 054), the same rules the room uses for bots. */
  const watchRed = useRef<RedWatch>({ redDisp: 0, recent: [] });

  useEffect(() => attachInput(gl.domElement), [gl]);

  useFrame((_, dtRaw) => {
    const pr = predictor.current;
    const me = room.self;
    if (!pr || !me) return;
    // Count real time down to 1 fps, so a slow computer still sends 30 inputs per second and walks at
    // full speed. Longer pauses, such as a hidden tab, are dropped rather than replayed as a burst.
    const dt = Math.min(dtRaw, 1.0);
    clock.current += dt;
    const phase = room.round.phase;
    let mobile = canMove(room);
    if (input.respawn) {
      input.respawn = false;
      if (phase === 'lobby') {
        room.send({ t: 'respawn' });
        const sp = activeStage(room).geo.spawns.find((s) => s.index === me.spawn)!;
        pr.reset({ x: sp.x, z: sp.z, vx: 0, vz: 0 });
        firstMove.current = null;
      }
    }
    if (input.emote) {
      // lobby emotes (or a finished player celebrating): visual only, the server rebroadcasts them to everyone.
      // Decision 083: none in Agawan Base (E is the hit key there and Space the boost).
      if ((phase === 'lobby' || me.status === 'finished') && !isAgawan(room)) room.send({ t: 'emote', e: input.emote });
      input.emote = null;
    }
    if (input.skip) {
      input.skip = false;
      if (phase === 'briefing') room.skipBriefing();
    }
    // The Hunt actions (the server validates every one): Q pulse, E hide (hider) or hold to capture (hunter).
    const hp = room.hunt;
    if (hp && phase === 'active') {
      if (input.pulse && hp.role === 'hunter') room.pulse();
      if (input.interactPressed && hp.role === 'hider') room.hide();
      const holding = hp.role === 'hunter' && input.interact;
      if (holding !== capHeld.current) { capHeld.current = holding; room.capture(holding); }
    } else if (capHeld.current && !room.agawan) { capHeld.current = false; room.capture(false); }
    // Agawan Base: hold E; the server decides whether it tags a rival, rescues a teammate or raids a base.
    const ag = room.agawan;
    // Agawan Base starts everyone at their own base: turn the camera to face the plaza (the middle of the map) once.
    if (ag && phase !== 'lobby' && facedFor.current !== room.round.seed) { facedFor.current = room.round.seed; input.yaw = Math.atan2(me.x, me.z); }
    if (ag) {
      const holding = phase === 'active' && !ag.pen && input.interact;
      if (holding !== capHeld.current) { capHeld.current = holding; room.interact(holding); }
    }
    input.pulse = false; input.interactPressed = false;
    // Player-side movement (decision 054): our own position is the truth, except when the room places us itself
    // (a new stage, a respawn, a capture: a new teleport epoch) or we cannot move (briefing, knocked over, frozen).
    if (tpSeen.current !== me.tp) { tpSeen.current = me.tp; pr.reset({ x: me.x, z: me.z, vx: 0, vz: 0 }); }
    // Frozen in ice (Stage 01): hold exactly where we were caught. Snapping to the room's copy of our position (one
    // round trip old) made the contestant and the camera jerk backwards the moment the ice formed (owner, 17 Dec 2026:
    // "When I froze in stage 1 it lags or delay").
    const iced = isFrozen(room);
    if (!mobile && !iced) pr.reset({ x: me.x, z: me.z, vx: 0, vz: 0 });
    else if (iced && (pr.state.vx || pr.state.vz)) pr.reset({ x: pr.state.x, z: pr.state.z, vx: 0, vz: 0 });
    const redLight = phase === 'active' && activeStage(room).def.rules === 'red_light_green_light';
    // Fixed 30 Hz steps, matching the server simulation. Locked phases still send (zero) inputs so acks flow.
    acc.current += dt;
    const frameT = redLight ? signalView(room).elapsed : 0;
    while (acc.current >= SIM_DT) {
      acc.current -= SIM_DT;
      // watching another player (spectator view): your own character stays put
      const mv = mobile && !spectate.target ? inputFromKeys(input.forward, input.right, input.yaw) : { mx: 0, mz: 0 };
      if (phase === 'lobby' && firstMove.current === null && (mv.mx || mv.mz)) firstMove.current = clock.current;
      // Decision 083: the Agawan boost starts on a step that moves (the press is latched until then), like the room's.
      const agawan = isAgawan(room);
      agBoost.left = Math.max(0, agBoost.left - SIM_DT); agBoost.cd = Math.max(0, agBoost.cd - SIM_DT);
      if (!agawan || !mobile) input.boostTap = false;
      else if (input.boostTap && (mv.mx || mv.mz)) {
        input.boostTap = false;
        if (agBoost.cd <= 0) {
          agBoost.left = AGAWAN.boost.durationS; agBoost.cd = AGAWAN.boost.cooldownS; agBoost.startedAt = clock.current;
          groundFx.current?.emit('skid', pr.state.x, pr.state.z);
          sfx.agBoost();
        }
      }
      const before = pr.state;
      const seq = pr.apply(mv);
      const stepX = pr.state.x - before.x, stepZ = pr.state.z - before.z;
      // Decision 083: running into a house, a stall or a jeepney is felt: a thud, a puff of dust and a small camera kick
      // when a wall takes most of the speed in one step (presentation only; the shared step already slides along it).
      if (agawan && mobile && (mv.mx || mv.mz)) {
        const lost = Math.hypot(before.vx, before.vz) - Math.hypot(pr.state.vx, pr.state.vz);
        if (lost > 2.2 && clock.current - lastThud.current > 0.6) {
          lastThud.current = clock.current; kick.current = Math.min(1, lost / 4);
          sfx.bump(true); groundFx.current?.emit('skid', pr.state.x, pr.state.z);
        }
      }
      if (mobile) separate(room, pr);
      // Stage 01 (decision 054): we catch ourselves. Only our own steps count (never a bump), measured against the
      // light we see on our screen, with the same reaction grace and limits the room uses.
      // Each step is judged at its own time (a slow computer runs several steps per frame).
      if (redLight && mobile && me.status === 'active') {
        const stepT = frameT - acc.current;
        const seg = segmentAt(scheduleFor(room.round.seed), stepT);
        if (redStep(watchRed.current, seg?.signal === 'red' ? stepT - seg.start : -1, ROUND.playerGraceS, Math.hypot(stepX, stepZ), SIM_DT)) {
          watchRed.current = { redDisp: 0, recent: [] };
          markCaught();
          room.reportCaught(Math.round(stepT * 1000) / 1000);
          pr.reset({ x: pr.state.x, z: pr.state.z, vx: 0, vz: 0 });
          mobile = false;
        }
      } else watchRed.current = { redDisp: 0, recent: [] };
      const k = room.hunt ? (input.crouch ? 1 : 0) | (input.sprint ? 2 : 0) : agawan && agBoost.left > 0 ? 2 : 0;
      const st = pr.state;
      room.send({ t: 'pos', seq, x: r3(st.x), z: r3(st.z), vx: r3(st.vx), vz: r3(st.vz), yaw: Math.round(input.yaw * 100) / 100, tp: me.tp, ...(k ? { k } : {}) });
    }
    const rp = pr.updateRender(acc.current / SIM_DT, dt);
    // Follow ourselves, or spectate an active player once spotted or while waiting (spec §7).
    let fx = me.x, fz = me.z;
    // Spotted (decision 037): first watch your own fall for SPOTTED_HOLD_S, then spectate other players.
    const out = (me.status === 'spotted' || me.status === 'captured') && !room.agawan;
    if (out) { if (spottedAt.current === null) spottedAt.current = clock.current; } else spottedAt.current = null;
    const deathCam = spottedAt.current !== null ? Math.min(1, (clock.current - spottedAt.current) / SPOTTED_HOLD_S) : -1;
    // Spectator view (owner, 18 Dec 2026): finished, out or waiting players press Tab to watch the others and turn the
    // camera round them with the mouse. Agawan Base: a prisoner may watch the free players, except while a teammate
    // is freeing them (the view snaps back to their own character; Tab works again if the rescue fails).
    const penned = phase === 'active' && !!ag?.pen;
    const canSpec = phase === 'active' && !room.hunt?.hide && (
      me.status === 'finished' || me.status === 'waiting' || (out && deathCam >= 1) || (penned && !ag?.freedBy));
    const others: { id: string; name: string }[] = [];
    if (canSpec) {
      const pub = room.round.agawan;
      const jailed = pub ? new Set(pub.prisoners.map(([id]) => id)) : null;
      room.players.forEach((p, id) => {
        if (id === room.id || !p.seen || p.status === 'waiting') return;
        if (jailed && (jailed.has(id) || p.status !== 'active')) return;
        others.push({ id, name: p.name });
      });
      // the most interesting first: teammates (Agawan Base) or players still racing, then a stable order
      const rank = (id: string) => jailed && ag ? (pub!.teamOf[id] === ag.team ? 0 : 1) : room.players.get(id)!.status === 'active' ? 0 : 1;
      others.sort((x, y) => rank(x.id) - rank(y.id) || (x.id < y.id ? -1 : 1));
    }
    const specId = spectateStep(canSpec, others, me.status === 'finished' || penned);
    const target = specId ? room.players.get(specId) : undefined;
    if (target) {
      fx = target.x; fz = target.z;
    } else if (mobile || iced || me.status === 'finished') {
      fx = rp.x; fz = rp.z;
    } else if (deathCam >= 0 && deathCam < 1) {
      fx = me.x; fz = me.z;
    }
    // Hidden (The Hunt): look out from the hiding place's front.
    if (room.hunt?.hide) {
      const spot = activeStage(room).def.hunt?.layout.hideSpots.find((x) => x.id === room.hunt!.hide);
      if (spot) { fx = spot.fx; fz = spot.fz; }
    }
    const view0 = !!(window as unknown as { __cnView?: unknown }).__cnView;
    // Camera rig: smooth one anchor point, then place the camera and its look target rigidly from it.
    // (Before, the position was smoothed but the look target was not, so every sideways step swung the view.)
    if (!anchor.current) anchor.current = new THREE.Vector3(fx, 0, fz);
    const an = anchor.current;
    if (Math.hypot(fx - an.x, fz - an.z) > 8) an.set(fx, 0, fz); // spectator switch or respawn: cut
    else { const k = 1 - Math.exp(-dt * 14); an.x += (fx - an.x) * k; an.z += (fz - an.z) * k; }
    const fwx = -Math.sin(input.yaw), fwz = -Math.cos(input.yaw);
    if (deathCam >= 0 && deathCam < 1) {
      // Death cam: ease up and back while turning to look down at the body on the ground.
      const e = 1 - Math.pow(1 - Math.min(1, deathCam * 2.2), 3);
      const back = 5.5 + 1.5 * e, up = 2.2 + 1.6 * e, side = 1.8 * e;
      camPos.current.set(an.x - fwx * back + fwz * side, up, an.z - fwz * back - fwx * side);
      camera.position.copy(camPos.current);
      camera.lookAt(an.x + fwx * 4 * (1 - e), 1.4 - 1.1 * e, an.z + fwz * 4 * (1 - e));
    } else {
      // Decision 083: in Agawan Base the camera pulls in (fast) in front of a house behind the player, and eases back out.
      let dist = 5.5;
      if (isAgawan(room) && !view0) {
        agawanCamWalls ??= (getStage(AGAWAN.id).agawan?.layout.walls ?? []).filter((w) => w.kind === 'house' || w.kind === 'shell' || w.kind === 'sarisari' || w.kind === 'stall');
        const reach = 5.5 * Math.cos(input.pitch);
        const t = camBlock(an.x, an.z, an.x - fwx * reach, an.z - fwz * reach, agawanCamWalls, 0.3);
        const want = t >= 1 ? 5.5 : Math.max(1.3, (t * reach) / Math.max(0.2, Math.cos(input.pitch)));
        const k = 1 - Math.exp(-dt * (want < camDist.current ? 30 : 4));
        camDist.current += (want - camDist.current) * k;
        dist = camDist.current;
      } else camDist.current = 5.5;
      camPos.current.set(an.x - fwx * dist * Math.cos(input.pitch), 2.2 - Math.sin(input.pitch) * dist, an.z - fwz * dist * Math.cos(input.pitch));
      // the wall-bump kick: a quick, small shove forward that springs back
      if (kick.current > 0.001) { const kk = kick.current * 0.18; camPos.current.x += fwx * kk; camPos.current.z += fwz * kk; camPos.current.y -= kk * 0.4; kick.current *= Math.exp(-dt * 12); }
      camera.position.copy(camPos.current);
      camera.lookAt(an.x + fwx * 4, 1.4 + Math.sin(input.pitch) * 4, an.z + fwz * 4);
    }
    // Test hook for fixed review viewpoints (tests/e2e/views.mjs); never set by the game itself.
    const view = (window as unknown as { __cnView?: { pos: [number, number, number]; look: [number, number, number] } }).__cnView;
    if (view) { camera.position.set(...view.pos); camera.lookAt(...view.look); }

    const s = pr.state;
    const geo = activeStage(room).geo;
    hud.progress = progress(geo, mobile ? s.z : me.z);
    hud.distance = Math.max(0, (mobile ? s.z : me.z) - geo.finishZ);
    hud.down = me.down;
    hud.status = me.status;
    hud.finishTime = me.finishTime;
    hud.walkTime = phase === 'lobby'
      ? (me.status === 'finished' ? me.finishTime : firstMove.current === null ? 0 : clock.current - firstMove.current)
      : 0;
  }, -1); // before the contestants, so they draw this frame's interpolated position
  return null;
}

function Players({ room, predictor }: { room: TrialRoom; predictor: React.RefObject<Predictor | null> }) {
  const ids = useRef<string[]>([]);
  const [, force] = useState(0);
  useFrame(() => {
    const now: string[] = [];
    room.players.forEach((_p: PlayerView, id: string) => { now.push(id); });
    hud.players = now.length;
    if (now.join() !== ids.current.join()) { ids.current = now; force((n) => n + 1); }
  });
  return <>{ids.current.map((id) => <Contestant key={id} id={id} room={room} local={id === room.id} predictor={predictor} />)}</>;
}

/**
 * Shader warm-up (performance pass, 26 Nov 2026). three.js compiles a material's shader the first time it is drawn,
 * so turning the camera towards something new (or a new effect appearing) used to compile in the middle of play: a
 * visible hitch, and on Intel Macs (Chrome on Metal) each compile can take 100 ms or more. Once the stage and the
 * contestants are loaded, and again after a quality change, everything in the scene is compiled up front, off the
 * critical path where the browser supports parallel compiles (compileAsync), ignoring what the camera can see.
 */
export const shaderWarmup = { key: '', programs: 0, ms: 0 };
/** The start-up probe's verdict on each stage (tests and the perf overlay read it through window.__cn.renderInfo). */
export const startupProbe = { stage: '', steps: [] as string[], renderMs: 0, frameMs: 0, ms: 0 };
const PROBE_SKIP = 3, PROBE_FRAMES = 10;

function ShaderWarmup({ stageId, ready }: { stageId: string; ready: () => boolean }) {
  const { gl, scene, camera } = useThree();
  const setDpr = useThree((st) => st.setDpr);
  const tick = useRef(0);
  const busy = useRef(false);
  const probe = useRef({ n: 0, raf: [] as number[], draw: [] as number[], acc: 0, ups: 0, tries: 0, t0: 0 });
  // A new stage starts on its remembered setting (or the device default), behind the loading screen.
  useEffect(() => {
    restartWarmup();
    stageWarm.since = 0; stageWarm.probing = false;
    const st = startSetting(stageId);
    if (st.dpr !== quality.dpr) { quality.dpr = st.dpr; setDpr(st.dpr); }
    setQuality(st.tier);
    startupProbe.stage = stageId; startupProbe.steps = [`${st.tier}@${st.dpr}x`]; startupProbe.ms = 0;
    probe.current = { n: 0, raf: [], draw: [], acc: 0, ups: 0, tries: 0, t0: performance.now() };
  }, [stageId, setDpr]);
  // Hold every draw until this stage's shaders are compiled in parallel; time the draws while probing.
  useEffect(() => {
    const draw = gl.render;
    const ctx = gl.getContext();
    gl.render = function (sc: THREE.Object3D, c: THREE.Camera) {
      if (stageCompiling(stageId)) return;
      if (!stageWarm.probing) { draw.call(gl, sc, c); return; }
      const t = performance.now();
      draw.call(gl, sc, c);
      ctx.finish();
      probe.current.acc += performance.now() - t;
    };
    return () => { gl.render = draw; };
  }, [gl, stageId]);
  useFrame((_, dt) => {
    if (stageWarm.probing) { probeFrame(dt); return; }
    tick.current += dt;
    if (busy.current || tick.current < 0.1) return;
    tick.current = 0;
    const key = `${stageId}:${quality.tier}:${contestantInstances.size}:${sceneTarget.rt ? 'post' : 'canvas'}`;
    if (shaderWarmup.key === key || !ready() || contestantStatus.state !== 'ready') return;
    busy.current = true;
    const t0 = performance.now();
    const tier = quality.tier;
    // A tier change in play holds the frame from now; a stage still loading keeps its first deadline.
    if (stageWarm.stage === stageId && stageWarm.tier !== tier) stageWarm.since = performance.now();
    // Compile for the target the frame is really drawn into (decision 097); compile() reads it synchronously.
    const prevTarget = gl.getRenderTarget();
    gl.setRenderTarget((sceneTarget.rt as THREE.WebGLRenderTarget | null) ?? null);
    const compiling = gl.compileAsync(scene, camera);
    gl.setRenderTarget(prevTarget);
    compiling.catch(() => undefined).finally(() => {
      shaderWarmup.key = key;
      shaderWarmup.programs = gl.info.programs?.length ?? 0;
      shaderWarmup.ms = Math.round(performance.now() - t0);
      stageWarm.tier = tier;
      busy.current = false;
      restartWarmup();
      if (stageWarm.stage !== stageId) {
        // Hidden frames: post-processing passes (not in the scene graph) compile here too, then the timing.
        stageWarm.probing = true; const p = probe.current; p.n = 0; p.raf = []; p.draw = []; p.acc = 0;
      }
    });
  });
  function finish() {
    stageWarm.probing = false;
    stageWarm.stage = stageId;
    startupProbe.ms = Math.round(performance.now() - probe.current.t0);
    saveSetting(stageId);
    restartWarmup();
  }
  /** One hidden frame of the start-up probe: time it, and once there are enough, decide. */
  function probeFrame(dt: number) {
    const p = probe.current;
    if (quality.urlPinned) { if (++p.n > PROBE_SKIP) finish(); return; } // tests pin the setting: nothing to choose
    if (p.n++ >= PROBE_SKIP) { p.raf.push(dt * 1000); p.draw.push(p.acc); }
    p.acc = 0;
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
    // Clearly too slow already (under 25 fps): decide now instead of sitting through more slow frames.
    if (p.raf.length < PROBE_FRAMES && !(p.raf.length >= 4 && med(p.raf) > 40)) return;
    const frameMs = med(p.raf), renderMs = med(p.draw);
    startupProbe.frameMs = +frameMs.toFixed(1); startupProbe.renderMs = +renderMs.toFixed(1);
    p.n = 0; p.raf = []; p.draw = []; p.tries++;
    // Decision 090: a tighter budget (was 20 / 14 ms), so play starts on a setting with headroom for busy moments.
    const slow = frameMs > 18 || renderMs > 10;
    const timeUp = p.tries >= 6 || performance.now() - stageWarm.since > HOLD_MAX_MS - 1500;
    if (slow && !timeUp) {
      // Lower the resolution by as much as the measured cost asks for (pixels scale with its square), then the tier.
      const factor = Math.max(frameMs / 16.7, renderMs / 12);
      const want = quality.dpr / Math.sqrt(factor);
      const steps = dprSteps();
      const lower = steps.filter((d) => d < quality.dpr - 1e-6);
      const pick = lower.find((d) => d <= want + 1e-6) ?? lower[lower.length - 1];
      const i = QUALITY_ORDER.indexOf(quality.tier);
      if (pick !== undefined && (want >= steps[steps.length - 1] - 1e-6 || quality.pinned || i === 0)) {
        quality.dpr = pick; setDpr(pick);
      } else if (!quality.pinned && i > 0) {
        setQuality(QUALITY_ORDER[i - 1]); // recompiles behind the loading screen, then probes again
        stageWarm.probing = false;
      } else { finish(); return; }
      startupProbe.steps.push(`${quality.tier}@${quality.dpr}x (${frameMs.toFixed(0)}/${renderMs.toFixed(0)} ms)`);
      return;
    }
    // Plenty of headroom on a remembered lower tier: try one tier up once (the setting heals after a bad day).
    const i = QUALITY_ORDER.indexOf(quality.tier);
    const top = weakGpu ? 0 : QUALITY_ORDER.length - 1;
    if (!slow && !timeUp && !quality.pinned && p.ups === 0 && i < top && frameMs < 18 && renderMs < 6) {
      p.ups++;
      setQuality(QUALITY_ORDER[i + 1]);
      stageWarm.probing = false;
      startupProbe.steps.push(`${quality.tier}@${quality.dpr}x (up)`);
      return;
    }
    finish();
  }
  return null;
}

/** Keeps the ice materials in the scene so the shader warm-up compiles them before anyone is caught (decision 054). */
function IceWarmup() {
  const obj = useMemo(() => iceWarmupObject(), []);
  return <primitive object={obj} />;
}

/** Renderer statistics of the last frame, for tests (window.__cn.renderInfo). */
const renderInfo = { calls: 0, triangles: 0, programs: 0, textures: 0, geometries: 0, dpr: 1 };
function RenderInfo() {
  useFrame(({ gl }) => {
    renderInfo.calls = gl.info.render.calls;
    renderInfo.triangles = gl.info.render.triangles;
    renderInfo.programs = gl.info.programs?.length ?? 0;
    renderInfo.textures = gl.info.memory.textures;
    renderInfo.geometries = gl.info.memory.geometries;
    renderInfo.dpr = gl.getPixelRatio();
  });
  return null;
}

/** Shows a readable error instead of a blank or fake stage when an asset fails to load (Prompt 07 contract). */
class StageErrorBoundary extends Component<{ children: ReactNode; onError: (msg: string) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { this.props.onError(e instanceof Error ? e.message : String(e)); }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Re-renders when the server moves the room to another stage (09 A2: the scene module follows round.stage). */
function useStageId(room: TrialRoom): string {
  const [id, setId] = useState(room.round.stage || room.stage);
  useEffect(() => {
    const t = setInterval(() => { const now = room.round.stage || room.stage; setId((old) => (old === now ? old : now)); }, 200);
    return () => clearInterval(t);
  }, [room]);
  return id;
}

/**
 * Decision 083 (owner, 17 Dec 2026): Agawan Base has no dive; Space or Left Shift gives a short burst of speed instead,
 * with Jingle Rush's timing (1.2 s, 8 s cooldown). The browser runs its own timer so the burst starts at once, and
 * reports flag 2 while it lasts; the room keeps the same timer and allows the extra speed.
 */
const isAgawan = (room: TrialRoom) => activeStage(room).def.id === AGAWAN.id;

/** Movement speed for prediction: an Agawan boost, or The Hunt's sprint timer / crouch while C is held. */
function speedFor(room: TrialRoom): number {
  if (isAgawan(room)) return agBoost.left > 0 ? AGAWAN.boost.speed : 1;
  const h = room.hunt;
  if (!h || room.round.phase !== 'active') return 1;
  if (h.sprintLeft > 0) return HUNT.sprint.speed;
  return input.crouch ? HUNT.crouch.speed : 1;
}

export function Scene({ room, onStageError }: { room: TrialRoom; onStageError: (msg: string) => void }) {
  const predictor = useRef<Predictor | null>(null);
  useStageId(room);
  const stage = activeStage(room);
  useEffect(() => { STAGE_SCENES[stage.def.id]?.preload(); }, [stage.def.id]);
  const stageModule = STAGE_SCENES[stage.def.id] ?? Object.values(STAGE_SCENES)[0];
  if (!predictor.current) {
    const me = room.self;
    const sp = stage.geo.spawns.find((s) => s.index === me?.spawn) ?? stage.geo.spawns[0];
    predictor.current = new Predictor({ x: me?.x ?? sp.x, z: me?.z ?? sp.z, vx: 0, vz: 0 }, () => wallsFor(room), () => speedFor(room));
  }
  useEffect(() => {
    (window as unknown as { __cn: unknown }).__cn = {
      roomId: room.room,
      sessionId: room.id,
      stage: stage.def.id,
      players: () => [...room.players.values()].map((p) => ({ id: p.id, name: p.name, x: p.x, z: p.z, status: p.status, finishTime: p.finishTime, colorway: p.colorway, bot: p.bot, down: p.down, frozen: p.frozen, tp: p.tp, seen: p.seen })),
      hunt: () => (room.hunt ? JSON.parse(JSON.stringify(room.hunt)) : null),
      contestants: () => (window as unknown as { __cnContestants?: () => unknown }).__cnContestants?.() ?? null,
      // In Christmas Rush the local kart is the player; elsewhere the walking predictor.
      self: () => (stage.def.rules === 'kart_race' ? { x: localKart.k.x, z: localKart.k.z, h: localKart.k.h, vx: localKart.k.vx, vz: localKart.k.vz, s: localKart.s, lat: localKart.lat } : predictor.current?.state),
      rush: () => (stage.def.rules === 'kart_race' ? { hud: { ...rushHud }, fleet: { ...fleetStatus, frame: fleetFrame(), poses: [...kartPoses].map(([id, p]) => ({ id, frame: p.frame, visible: p.visible, x: p.x, z: p.z })) }, kart: { ...localKart.k }, s: localKart.s, falling: localKart.fallT > 0, pub: room.round.rush ? JSON.parse(JSON.stringify(room.round.rush)) : null, live: { ...rushLive }, fx: { ...rushFx }, ice: { ...rushIce, levels: [...rushIce.levels] }, dressing: { ...dressingStats } } : null),
      round: () => ({ ...room.round }),
      results: () => room.results,
      resultsMeta: () => room.resultsMeta,
      events: () => room.events.map((e) => ({ ...e })),
      watcher: stage.geo.watcher,
      spawns: stage.geo.spawns,
      standings: () => room.standings,
      match: () => ({ ...room.round.match }),
      assets: () => JSON.parse(JSON.stringify(stageModule.assets)),
      quality: () => JSON.parse(JSON.stringify(quality)),
      renderInfo: () => ({ ...renderInfo, warmup: { ...shaderWarmup }, probe: { ...startupProbe, steps: [...startupProbe.steps] } }),
    };
  }, [room, stageModule, stage]);
  const StageScene = stageModule.Scene;
  return (
    // Shadow maps stay enabled; whether anything casts a shadow is up to the tier (only High's moon does).
    // Integrated Intel graphics (old Intel Macs, owner 15 Dec 2026): no multisampling, the costliest per-pixel extra
    <Canvas camera={{ fov: 60, near: 0.1, far: 1500 }} gl={{ antialias: !weakGpu, powerPreference: 'high-performance' }} dpr={quality.dpr}
      shadows={{ type: THREE.PCFShadowMap }}>
      <AdaptiveQuality />
      <RenderInfo />
      <ShaderWarmup stageId={stage.def.id} ready={() => stageModule.assets.environment === 'ready'} />
      <StageErrorBoundary onError={onStageError}>
        <Suspense fallback={null}>
          <StageScene key={stage.def.id} room={room} />
        </Suspense>
      </StageErrorBoundary>
      <IceWarmup />
      <Players room={room} predictor={predictor} />
      {stage.def.rules === 'kart_race' && <KartFleet room={room} />}
      <NameTags room={room} />
      {(stage.def.rules === 'red_light_green_light' || stage.def.rules === 'agawan_base') && <PlayerShadows room={room} />}
      <TeamRings room={room} />
      <EnemyMarkers room={room} />
      <ContestantHooks room={room} />
      <GroundFxLayer />
      {stage.def.rules === 'kart_race' ? <RushController key="rush" room={room} /> : <LocalController room={room} predictor={predictor} />}
      {perfEnabled && <PerfProbe room={room} />}
    </Canvas>
  );
}

// Only the stage being played downloads and decodes its models (owner, 17 Dec 2026: "less loading time when loading
// a stage"). Every stage used to preload at once, so a game starting in Stage 02 or 03 also fetched and decoded
// Stage 01's 4 MB of models and The Watcher on the main thread while its own stage was loading.
