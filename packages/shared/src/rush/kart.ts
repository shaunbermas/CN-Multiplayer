// Stage 03 · CHRISTMAS RUSH: the arcade kart controller. One kinematic model, no rigid-body physics: a heading, a
// velocity and a smoothed steering wheel. The SAME pure function runs in the browser (your own kart, every 1/30 s
// step, so steering answers at once) and in the room (bots, and the checks on what browsers report). Every kart is
// identical: colour never changes a number here.
//
// Each step:
//   1. throttle, brake or reverse along the heading; drag with no throttle; anything over the current speed limit
//      (after a boost or a bump) fades back
//   2. steering turns the heading, scaled with speed (no turning on the spot, calmer at top speed); reversing steers
//      the other way, like a real car
//   3. sideways sliding dies away with the surface grip (high on roads, low on the Frozen Lake): no endless drifts
//   4. the road: a candy barrier wall stops the kart and scrubs speed (more for a head-on hit); past an open edge
//      the kart falls (the room then runs the five-second rewind)
//   5. layout props (stall islands, snowmen, rocks) are solid circles
import { RUSH } from './config.ts';
import { projectOnTrack, type Track } from './track.ts';

export interface KartState {
  x: number; z: number;
  vx: number; vz: number;
  /** Heading (yaw 0 faces -Z). */
  h: number;
  /** Smoothed steering wheel, -1 (left) .. 1 (right). */
  steer: number;
  /** Seconds of boost left, and seconds until the next boost may start. */
  boostLeft: number; boostCd: number;
  /** Seconds of bump slow-down left (owner: about 0.8 s). */
  bumpLeft: number;
  /** Course sample index from the last step (keeps the projection local). -1 = unknown. */
  hint: number;
}

export interface KartInput {
  /** 1 = accelerate (W / Up), -1 = brake, then reverse (S / Down). */
  throttle: number;
  /** -1 = left (A / Left), 1 = right (D / Right). */
  steer: number;
  /** Left Shift held: start a boost when it is ready. */
  boost: boolean;
}

export interface KartStepResult {
  /** The kart's centre went past an open edge this step. */
  fell: boolean;
  /** Speed lost against a wall or prop this step (m/s), for the scrape / thud effects. */
  hit: number;
  /** A boost started this step. */
  boosted: boolean;
  /** Distance along the course and offset to the left after the step. */
  s: number; lat: number;
}

export function newKart(x: number, z: number, h: number): KartState {
  return { x, z, vx: 0, vz: 0, h, steer: 0, boostLeft: 0, boostCd: 0, bumpLeft: 0, hint: -1 };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Forward speed (m/s) along the heading. */
export function forwardSpeed(k: KartState): number { return k.vx * -Math.sin(k.h) + k.vz * -Math.cos(k.h); }

/** The kart's speed limit right now (m/s): boost and bump change it, never the colour. */
export function speedLimit(k: Pick<KartState, 'boostLeft' | 'bumpLeft'>): number {
  return RUSH.kart.maxSpeed * (k.boostLeft > 0 ? RUSH.boost.speed : 1) * (k.bumpLeft > 0 ? RUSH.bump.slowFactor : 1);
}

/** Sanitises an untrusted input (server side). */
export function sanitizeKartInput(throttle: unknown, steer: unknown, boost: unknown): KartInput {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, -1, 1) : 0);
  return { throttle: n(throttle), steer: n(steer), boost: boost === true };
}

/**
 * One fixed step of the kart. Mutates and returns `k`. Pure apart from that: the same state and input always give the
 * same result, on the server and in the browser.
 */
export function stepKart(k: KartState, inp: KartInput, dt: number, track: Track): KartStepResult {
  const K = RUSH.kart;
  // timers
  k.boostLeft = Math.max(0, k.boostLeft - dt);
  k.boostCd = Math.max(0, k.boostCd - dt);
  k.bumpLeft = Math.max(0, k.bumpLeft - dt);
  let boosted = false;
  if (inp.boost && k.boostCd <= 0) { k.boostLeft = RUSH.boost.durationS; k.boostCd = RUSH.boost.cooldownS; boosted = true; }

  const fx = -Math.sin(k.h), fz = -Math.cos(k.h);
  const rx = Math.cos(k.h), rz = -Math.sin(k.h);
  let vf = k.vx * fx + k.vz * fz;
  let vl = k.vx * rx + k.vz * rz;
  const limit = speedLimit(k);

  // 1 · throttle / brake / reverse / drag
  const th = clamp(inp.throttle, -1, 1);
  if (th > 0) {
    if (vf < -0.2) vf = Math.min(0, vf + K.brake * th * dt);
    else if (vf < limit * th) {
      const taper = 1 - (2 / 3) * clamp(vf / K.maxSpeed, 0, 1); // strong off the line, gentle near the top
      vf = Math.min(limit * th, vf + K.accel * taper * (k.boostLeft > 0 ? 1.6 : 1) * dt);
    }
  } else if (th < 0) {
    if (vf > 0.2) vf = Math.max(0, vf + K.brake * th * dt);
    else vf = Math.max(-K.reverseMax, vf + K.reverseAccel * th * dt);
  } else {
    const d = K.drag * dt;
    vf = Math.abs(vf) <= d ? 0 : vf - Math.sign(vf) * d;
  }
  if (vf > limit) vf = Math.max(limit, vf - K.overspeedDecay * dt);

  // 2 · steering (smoothed wheel, speed-scaled, reversed when reversing)
  const want = clamp(inp.steer, -1, 1);
  const ds = K.steerRate * dt;
  k.steer += clamp(want - k.steer, -ds, ds);
  const sp = Math.abs(vf);
  const strength = clamp(sp / K.turnFullAt, 0, 1);
  const rate = (K.turnLow + (K.turnHigh - K.turnLow) * clamp(sp / K.maxSpeed, 0, 1)) * strength;
  k.h -= k.steer * rate * dt * (vf < 0 ? -1 : 1); // yaw grows to the left, so steering right lowers it

  // 3 · grip: sideways slide fades (the Frozen Lake grips less)
  let pos = projectOnTrack(track, k.x, k.z, k.hint);
  const grip = K.grip * pos.grip;
  vl *= Math.exp(-grip * dt);

  const nfx = -Math.sin(k.h), nfz = -Math.cos(k.h);
  const nrx = Math.cos(k.h), nrz = -Math.sin(k.h);
  k.vx = nfx * vf + nrx * vl;
  k.vz = nfz * vf + nrz * vl;
  const before = Math.hypot(k.vx, k.vz);
  k.x += k.vx * dt;
  k.z += k.vz * dt;

  // 4 · the road edges
  pos = projectOnTrack(track, k.x, k.z, pos.i);
  k.hint = pos.i;
  let fell = false;
  const room = pos.half - K.radius;
  if (pos.edge === 'open') {
    if (Math.abs(pos.lat) > pos.half + RUSH.rewind.edgeOver) fell = true;
  } else if (Math.abs(pos.lat) > room) {
    const p = track.samples[pos.i];
    const side = Math.sign(pos.lat);
    const over = Math.abs(pos.lat) - room;
    // push back inside along the left normal and remove the velocity going out
    k.x -= p.lx * side * over; k.z -= p.lz * side * over;
    const out = (k.vx * p.lx + k.vz * p.lz) * side;
    if (out > 0) {
      k.vx -= p.lx * side * out; k.vz -= p.lz * side * out;
      const keep = 1 - K.wallImpactLoss * clamp(out / Math.max(1, before), 0, 1);
      k.vx *= keep * K.scrapeKeep; k.vz *= keep * K.scrapeKeep;
    }
  }
  // the start and end of the course are walls too
  if (pos.s < 1 || pos.s > track.length - 1) {
    const p = track.samples[pos.s < 1 ? 0 : track.samples.length - 1];
    const along = (k.x - p.x) * p.tx + (k.z - p.z) * p.tz;
    const lim = pos.s < 1 ? 1 : -1;
    if ((pos.s < 1 && along < lim) || (pos.s > track.length - 1 && along > lim)) {
      k.x += p.tx * (lim - along); k.z += p.tz * (lim - along);
      const into = k.vx * p.tx + k.vz * p.tz;
      if ((pos.s < 1 && into < 0) || (pos.s >= 1 && into > 0)) { k.vx -= p.tx * into; k.vz -= p.tz * into; }
    }
  }

  // 5 · layout props
  for (const pr of track.props) {
    const dx = k.x - pr.x, dz = k.z - pr.z;
    const min = pr.r + K.radius;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) continue;
    const d = Math.sqrt(d2) || 1e-6;
    const nx = dx / d, nz = dz / d;
    k.x = pr.x + nx * min; k.z = pr.z + nz * min;
    const into = k.vx * nx + k.vz * nz;
    if (into < 0) {
      k.vx -= nx * into; k.vz -= nz * into;
      const keep = 1 - K.wallImpactLoss * clamp(-into / Math.max(1, before), 0, 1);
      k.vx *= keep; k.vz *= keep;
    }
  }
  const after = Math.hypot(k.vx, k.vz);
  return { fell, hit: Math.max(0, before - after - 0.01), boosted, s: pos.s, lat: pos.lat };
}

/** Where the kart may stand: on the road and off the props. Returns the corrected point (room checks on reports). */
export function constrainToRoad(track: Track, x: number, z: number, hint: number, win = 14): { x: number; z: number; i: number; fell: boolean; s: number; lat: number } {
  const pos = projectOnTrack(track, x, z, hint, win);
  const room = pos.half - RUSH.kart.radius;
  if (pos.edge === 'open') return { x, z, i: pos.i, fell: Math.abs(pos.lat) > pos.half + RUSH.rewind.edgeOver, s: pos.s, lat: pos.lat };
  if (Math.abs(pos.lat) > room + 0.05) {
    const p = track.samples[pos.i];
    const over = Math.abs(pos.lat) - room;
    const side = Math.sign(pos.lat);
    x -= p.lx * side * over; z -= p.lz * side * over;
  }
  for (const pr of track.props) {
    const dx = x - pr.x, dz = z - pr.z, min = pr.r + RUSH.kart.radius;
    const d = Math.hypot(dx, dz);
    if (d < min - 0.05) { const k = min / (d || 1e-6); x = pr.x + dx * k; z = pr.z + dz * k; }
  }
  return { x, z, i: pos.i, fell: false, s: pos.s, lat: pos.lat };
}
