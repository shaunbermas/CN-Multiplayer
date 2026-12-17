// Christmas Rush (Stage 03, decision 060): browser-side kart state shared by the controller (your own kart), the
// contestants (each driver's pose) and the kart fleet (one set of instanced meshes for every kart).
// Presentation and prediction only: the room checks every reported position and owns checkpoints, falls, rewinds,
// bumps and results.
import { RUSH, getStage, jumpLift, newKart, obstacleClock, obstaclesOf, projectOnTrack, sampleAt, type KartState, type Obstacle, type Track } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';

export const rushTrack: Track = getStage(RUSH.id).rush!.track;
/** The moving obstacles and hazards (the same list the room uses). */
export const rushObstacles: Obstacle[] = obstaclesOf(rushTrack);

/** Race time for the obstacles and Santa (seconds since GO, smoothed between snapshots; 0 outside the race). */
export function rushRaceT(room: TrialRoom): number {
  const r = room.round;
  if (r.phase !== 'active') return 0;
  return obstacleClock(r.phase, r.elapsed + (r.paused ? 0 : (Date.now() - room.roundAt) / 1000));
}

/** Your own kart: the browser simulates it (stepKart) and reports where it is. */
export const localKart = {
  k: newKart(0, 0, 0) as KartState,
  /** State before the latest fixed step, for interpolation. */
  prev: { x: 0, z: 0, h: 0 },
  /** Interpolated position and heading to draw this frame. */
  render: { x: 0, z: 0, h: 0 },
  /** Seconds since this kart went over an open edge (falling), or -1. */
  fallT: -1,
  /** Last step's distance along the course and offset (for the HUD and the drop). */
  s: 0, lat: 0,
  /** Seconds of the wobble after a bump (presentation). */
  wobble: 0,
  /** Decision 086: seconds of an Icicle Path spin-out left (presentation), and the water under the kart now. */
  spinOutFx: 0, water: '' as '' | 'deep' | 'slush',
  /** Seconds of the speed-line / boost glow left. */
  boostFx: 0,
  /** Seconds of the "rewind" screen effect left. */
  rewindFx: 0,
  /** Seconds of Santa's knock (the kart spins) left. */
  spinFx: 0,
  /** Seconds since your kart flipped (rolling over until the rewind), or -1. */
  flipT: -1,
  /** Cliff jump notice: seconds left (set when the kart reaches the kicker). */
  cliffFx: 0,
  /** Seconds since your kart sank through broken thin ice (floating frozen until it climbs out), or -1. */
  sinkT: -1,
  active: false,
};

export function resetLocalKart(x: number, z: number, h: number): void {
  // The room moved the kart (a correction, a rewind): the boost cooldown and running power-ups carry over, like the
  // room's own kart.
  const o = localKart.k;
  localKart.k = newKart(x, z, h);
  if (o) Object.assign(localKart.k, { boostCd: o.boostCd, turboLeft: o.turboLeft });
  localKart.prev = { x, z, h };
  localKart.render = { x, z, h };
  localKart.fallT = -1;
  localKart.flipT = -1;
  localKart.sinkT = -1;
}

/** How each kart is drawn this frame (written by the contestants, read by the kart fleet after them). */
export interface KartPose {
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number;
  speed: number; steer: number; spin: number; visible: boolean; colorway: string; ghost: boolean; frame: number;
  /** Ghosted or respawning after a flip: the kart blinks, so some frames leave it out on purpose. */
  blinks?: boolean;
  /** The road height under the kart (its contact shadow stays there through hops, floats and flips); -1e9 = none (sunk, falling). */
  gy?: number;
}
export const kartPoses = new Map<string, KartPose>();
/** Course sample index per drawn kart, so each projection stays local and cheap. */
const hints = new Map<string, number>();

/** Road height under a drawn kart, plus the hop over a jump, and the course slope (for the kart's pitch). */
/** How much the road surface shakes a kart (0 glassy .. 1 cobbles), by section: plaza, market, bridge, coaster, lake, pursuit, factory. */
const ROUGH = [0.25, 1, 0.8, 0.35, 0.15, 0.55, 0.25];

export function groundAt(id: string, x: number, z: number): { y: number; pitch: number; s: number; lat: number; half: number; open: boolean; rough: number } {
  let pos = projectOnTrack(rushTrack, x, z, hints.get(id) ?? -1);
  // a stale hint (a rewind, a thaw, a room correction moved the kart far): search the whole course again, or the kart
  // takes the height of the wrong stretch of road and sinks into (or floats over) the raised track (owner, 15 Dec 2026)
  if (Math.abs(pos.lat) > pos.half + 4) pos = projectOnTrack(rushTrack, x, z);
  hints.set(id, pos.i);
  const a = sampleAt(rushTrack, pos.s - 1.5), b = sampleAt(rushTrack, pos.s + 1.5);
  // the road under the kart's middle (the road mesh is straight between samples: this is the drawn surface), plus a
  // jump: the cliff kicker is a real ramp (always), a small jump is a hop that needs speed (a stopped kart sits on
  // the road instead of hovering)
  const mid = sampleAt(rushTrack, pos.s);
  const y = mid.y + jumpLift(rushTrack, pos.s) * hopScale(id, pos.s);
  return { y, pitch: Math.atan2(b.y - a.y, 3), s: pos.s, lat: pos.lat, half: pos.half, open: pos.edge === 'open', rough: ROUGH[mid.sec] ?? 0.3 };
}

export function forgetHint(id: string): void { hints.delete(id); kartPoses.delete(id); hopSpeed.delete(id); }

/** Small jumps need speed for the hop: the kart's speed as it entered the jump decides how much of it plays. */
const hopSpeed = new Map<string, { s: number; v: number; t: number }>();
function hopScale(id: string, s: number): number {
  const j = rushTrack.jumps.find((x) => s >= x.s && s <= x.s + x.len);
  if (!j) { hopSpeed.delete(id); return 1; }
  const cliff = rushTrack.gaps.find((g) => g.cliff);
  if (cliff && j.s < cliff.s0 && j.s + j.len > cliff.s0) return 1; // the kicker ramp is drawn: always ride it
  const now = performance.now() / 1000;
  let h = hopSpeed.get(id);
  if (!h || now - h.t > 1.5) { h = { s, v: -1, t: now }; hopSpeed.set(id, h); }
  else if (h.v < 0 && now > h.t) { h.v = Math.abs(s - h.s) / (now - h.t); }
  return h.v < 0 ? 0 : Math.max(0, Math.min(1, (h.v - 3) / 9));
}

/** Share of the course covered (start line 0, finish line 1). */
export function courseShare(s: number): number {
  return Math.max(0, Math.min(1, (s - rushTrack.startS) / (rushTrack.finishS - rushTrack.startS)));
}

// test hooks (review shots): course distance of a point, and how a kart is drawn against the road under it
if (typeof window !== 'undefined') {
  const w = window as unknown as Record<string, unknown>;
  w.__cnRushS = (x: number, z: number) => projectOnTrack(rushTrack, x, z).s;
  w.__cnAt = (s: number, lat = 0) => { const p = sampleAt(rushTrack, s); return { x: p.x + p.lx * lat, y: p.y, z: p.z + p.lz * lat, yaw: p.yaw, tx: p.tx, tz: p.tz, lx: p.lx, lz: p.lz, half: p.half }; };
  w.__cnTrackInfo = () => ({ sections: rushTrack.sections.map((x) => [x.key, x.from, x.to]), ice: rushTrack.ice, props: rushTrack.props.map((p) => ({ id: p.id, kind: p.kind, x: p.x, z: p.z, r: p.r })), startS: rushTrack.startS, finishS: rushTrack.finishS, gaps: rushTrack.gaps, jumps: rushTrack.jumps });
  w.__cnKartInfo = (id: string) => { const p = kartPoses.get(id); if (!p) return null; const q = projectOnTrack(rushTrack, p.x, p.z); return { poseY: p.y, roadY: sampleAt(rushTrack, q.s).y, s: q.s, lat: q.lat, pitch: p.pitch }; };
}
