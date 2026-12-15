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
  if (o) Object.assign(localKart.k, { boostCd: o.boostCd, turboLeft: o.turboLeft, floatLeft: o.floatLeft });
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
}
export const kartPoses = new Map<string, KartPose>();
/** Course sample index per drawn kart, so each projection stays local and cheap. */
const hints = new Map<string, number>();

/** Road height under a drawn kart, plus the hop over a jump, and the course slope (for the kart's pitch). */
export function groundAt(id: string, x: number, z: number): { y: number; pitch: number; s: number; lat: number; half: number; open: boolean } {
  const pos = projectOnTrack(rushTrack, x, z, hints.get(id) ?? -1);
  hints.set(id, pos.i);
  const a = sampleAt(rushTrack, pos.s - 1.5), b = sampleAt(rushTrack, pos.s + 1.5);
  const y = (a.y + b.y) / 2 + jumpLift(rushTrack, pos.s);
  return { y, pitch: Math.atan2(b.y - a.y, 3), s: pos.s, lat: pos.lat, half: pos.half, open: pos.edge === 'open' };
}

export function forgetHint(id: string): void { hints.delete(id); kartPoses.delete(id); }

/** Share of the course covered (start line 0, finish line 1). */
export function courseShare(s: number): number {
  return Math.max(0, Math.min(1, (s - rushTrack.startS) / (rushTrack.finishS - rushTrack.startS)));
}
