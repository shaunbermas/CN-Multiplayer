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
//   5. layout props (stall islands, snowmen, rocks) and the moving obstacles that are solid right now are circles
// Phase 01.5 / 02 (reference pack, 15 Dec 2026): grip drops only on the Frozen Lake's marked ice patches (and on a
// rival's Frost Trail); the roller coaster is a guided ride (see rideCoaster); a kart over a bridge gap falls unless
// it floats or clears the ramp gap at speed; conveyors carry karts; the boost ramp and the power-ups change the speed
// limit, never past RUSH.speedCap.
import { RUSH } from './config.ts';
import { gapSpeed, projectOnTrack, sampleAt, zoneAt, type Track, type TrackPos } from './track.ts';

export interface KartState {
  x: number; z: number;
  vx: number; vz: number;
  /** Heading (yaw 0 faces -Z). */
  h: number;
  /** Smoothed steering wheel, -1 (left) .. 1 (right). */
  steer: number;
  /** Seconds of boost left, and seconds until the next boost may start. */
  boostLeft: number; boostCd: number;
  /** Seconds of bump slow-down left (owner: about 0.8 s; hazard side bumps use it too). */
  bumpLeft: number;
  /** Power-up and hazard timers (s): Peppermint Turbo, Snowglobe Float, Jingle Bell Pulse stun, steering wobble,
   *  boost ramp, and a rival's Frost Trail under the kart. */
  turboLeft: number; floatLeft: number; stunLeft: number; wobbleLeft: number; padLeft: number; frostLeft: number;
  /** Decision 086: spinning out on a rival's Icicle Path (s left, and the wait before another spin can start), deep
   *  water's drag (s left) and slush's slipperiness (s left). Optional so older saved states still step. */
  spinLeft?: number; spinCd?: number; wetLeft?: number; slipLeft?: number;
  /** Offset across the coaster rails (m) while riding it. */
  rideLat: number;
  /** Course sample index from the last step (keeps the projection local). -1 = unknown. */
  hint: number;
  /** Over a ramp gap (in the air) at the end of the last step: landing is checked on the step that leaves it. */
  air?: boolean;
}

export interface KartInput {
  /** 1 = accelerate (W / Up), -1 = brake, then reverse (S / Down). */
  throttle: number;
  /** -1 = left (A / Left), 1 = right (D / Right). */
  steer: number;
  /** Space (or Left Shift): start a boost when it is ready. */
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
  /** On the guided roller-coaster ride this step. */
  ride: boolean;
  /** Decision 086: a spin-out started this step (an Icicle Path), or the kart touched water ('deep' or 'slush'). */
  spun?: boolean; water?: 'deep' | 'slush';
  /** The kart flipped this step (a crash into a barrier or prop at speed, or a crooked landing): RUSH.flip. */
  flip?: boolean;
}

/** What else is on the road this step (both sides pass the same): rivals' Frost Trail patches and the moving
 *  obstacles that are solid right now. */
export interface KartEnv {
  self?: string;
  /** Decision 086: this kart's Bubble Shield is up (icicles cannot spin it). */
  shield?: boolean;
  frost?: readonly { x: number; z: number; o: string }[];
  solids?: readonly { x: number; z: number; r: number }[];
}

export function newKart(x: number, z: number, h: number): KartState {
  return { x, z, vx: 0, vz: 0, h, steer: 0, boostLeft: 0, boostCd: 0, bumpLeft: 0, turboLeft: 0, floatLeft: 0, stunLeft: 0, wobbleLeft: 0, padLeft: 0, frostLeft: 0, spinLeft: 0, spinCd: 0, wetLeft: 0, slipLeft: 0, rideLat: 0, hint: -1 };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Forward speed (m/s) along the heading. */
export function forwardSpeed(k: KartState): number { return k.vx * -Math.sin(k.h) + k.vz * -Math.cos(k.h); }

type Limits = Pick<KartState, 'boostLeft' | 'bumpLeft'> & Partial<Pick<KartState, 'turboLeft' | 'padLeft' | 'stunLeft' | 'wobbleLeft' | 'frostLeft' | 'spinLeft' | 'wetLeft'>>;

/** The kart's speed limit right now (m/s): boosts, bumps and power-ups change it, never the colour. Boost, Turbo and
 *  the boost ramp together never pass RUSH.speedCap. */
export function speedLimit(k: Limits): number {
  const up = Math.min(RUSH.speedCap, (k.boostLeft > 0 ? RUSH.boost.speed : 1) * ((k.turboLeft ?? 0) > 0 ? RUSH.items.turbo.speed : 1) * ((k.padLeft ?? 0) > 0 ? RUSH.surface.padSpeed : 1));
  const down = (k.bumpLeft > 0 ? RUSH.bump.slowFactor : 1) * ((k.stunLeft ?? 0) > 0 ? RUSH.items.pulse.slow : 1)
    * ((k.wobbleLeft ?? 0) > 0 ? RUSH.hazards.wobbleSlow : 1) * ((k.frostLeft ?? 0) > 0 ? RUSH.surface.frostSpeed : 1)
    * ((k.spinLeft ?? 0) > 0 ? RUSH.items.spin.spinSlow : 1) * ((k.wetLeft ?? 0) > 0 ? RUSH.water.deepSpeed : 1);
  return RUSH.kart.maxSpeed * up * down;
}

/** Speed (m/s) of the guided coaster ride at a distance along the course, or 0 off the ride. */
export function coasterSpeed(track: Track, s: number): number {
  const C = RUSH.coaster;
  const part = track.coaster.parts.find((p) => s >= p.from && s < p.to);
  if (!part) return 0;
  const t = (s - part.from) / Math.max(1, part.to - part.from);
  switch (part.key) {
    case 'lift': return C.lift;
    case 'drop': return C.lift + (C.dropTop - C.lift) * Math.sqrt(t);
    case 'turn': return C.turn;
    case 'tunnel': return C.tunnel;
    default: return C.exit;
  }
}

/** Is this point on the guided coaster ride? */
export function onCoaster(track: Track, s: number): boolean { return s >= track.coaster.from && s < track.coaster.to; }

/** Sanitises an untrusted input (server side). */
export function sanitizeKartInput(throttle: unknown, steer: unknown, boost: unknown): KartInput {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, -1, 1) : 0);
  return { throttle: n(throttle), steer: n(steer), boost: boost === true };
}

/**
 * One fixed step of the kart. Mutates and returns `k`. Pure apart from that: the same state and input always give the
 * same result, on the server and in the browser.
 */
export function stepKart(k: KartState, inp: KartInput, dt: number, track: Track, env: KartEnv = {}): KartStepResult {
  const K = RUSH.kart;
  // timers
  k.boostLeft = Math.max(0, k.boostLeft - dt);
  k.boostCd = Math.max(0, k.boostCd - dt);
  k.bumpLeft = Math.max(0, k.bumpLeft - dt);
  k.turboLeft = Math.max(0, k.turboLeft - dt);
  k.floatLeft = Math.max(0, k.floatLeft - dt);
  k.stunLeft = Math.max(0, k.stunLeft - dt);
  k.wobbleLeft = Math.max(0, k.wobbleLeft - dt);
  k.padLeft = Math.max(0, k.padLeft - dt);
  k.frostLeft = Math.max(0, k.frostLeft - dt);
  k.spinLeft = Math.max(0, (k.spinLeft ?? 0) - dt);
  k.spinCd = Math.max(0, (k.spinCd ?? 0) - dt);
  k.wetLeft = Math.max(0, (k.wetLeft ?? 0) - dt);
  k.slipLeft = Math.max(0, (k.slipLeft ?? 0) - dt);
  let boosted = false;
  if (inp.boost && k.boostCd <= 0) { k.boostLeft = RUSH.boost.durationS; k.boostCd = RUSH.boost.cooldownS; boosted = true; }
  const pre = projectOnTrack(track, k.x, k.z, k.hint);
  if (onCoaster(track, pre.s) && forwardSpeed(k) > -0.5) return rideCoaster(k, inp, dt, track, pre, boosted);
  k.rideLat = 0;
  // a rival's Icicle Path under the kart (your own never affects you; a Bubble Shield blocks it): it spins you out
  let spun = false;
  if (env.frost && !env.shield) {
    const R2 = RUSH.items.frost.patchR * RUSH.items.frost.patchR;
    for (const f of env.frost) if (f.o !== env.self && (k.x - f.x) ** 2 + (k.z - f.z) ** 2 < R2) {
      k.frostLeft = RUSH.surface.frostS;
      if (k.spinLeft <= 0 && k.spinCd <= 0) { k.spinLeft = RUSH.items.spin.spinS; k.spinCd = RUSH.items.spin.spinS + RUSH.items.spin.spinCdS; spun = true; }
      break;
    }
  }
  if (zoneAt(track.pads, pre.s, pre.lat)) k.padLeft = RUSH.surface.padS;
  // water on the road (decision 086): deep water drags, slush leaves the kart slippery for a while
  const wz = k.floatLeft > 0 ? undefined : zoneAt(track.water, pre.s, pre.lat);
  const water: 'deep' | 'slush' | undefined = wz ? (wz.deep ? 'deep' : 'slush') : undefined;
  if (wz?.deep) k.wetLeft = RUSH.water.deepAfterS;
  else if (wz) k.slipLeft = RUSH.water.slushS;

  const fx = -Math.sin(k.h), fz = -Math.cos(k.h);
  const rx = Math.cos(k.h), rz = -Math.sin(k.h);
  let vf = k.vx * fx + k.vz * fz;
  let vl = k.vx * rx + k.vz * rz;
  const limit = speedLimit(k);

  // 1 · throttle / brake / reverse / drag (no throttle while spinning out)
  const spinning = k.spinLeft > 0;
  const th = spinning ? 0 : clamp(inp.throttle, -1, 1);
  if (th > 0) {
    if (vf < -0.2) vf = Math.min(0, vf + K.brake * th * dt);
    else if (vf < limit * th) {
      const taper = 1 - (2 / 3) * clamp(vf / K.maxSpeed, 0, 1); // strong off the line, gentle near the top
      vf = Math.min(limit * th, vf + K.accel * taper * (k.boostLeft > 0 || k.turboLeft > 0 || k.padLeft > 0 ? 1.6 : 1) * dt);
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
  // a wobble (pop-up snowman, Jingle Bell Pulse) shakes the wheel; control stays with the driver
  const shake = k.wobbleLeft > 0 || k.stunLeft > 0 ? Math.sin((k.wobbleLeft + k.stunLeft) * 23) * 0.55 : 0;
  const want = spinning ? 0 : clamp(inp.steer + shake, -1, 1);
  const slip = k.slipLeft > 0;
  const ds = K.steerRate * dt * (slip ? RUSH.water.slushSteer : 1); // on slush the wheel answers late
  k.steer += clamp(want - k.steer, -ds, ds);
  const sp = Math.abs(vf);
  const strength = clamp(sp / K.turnFullAt, 0, 1);
  const rate = (K.turnLow + (K.turnHigh - K.turnLow) * clamp(sp / K.maxSpeed, 0, 1)) * strength;
  k.h -= k.steer * rate * dt * (vf < 0 ? -1 : 1); // yaw grows to the left, so steering right lowers it
  if (spinning) {
    // a spin-out: the kart whirls round (the way it was already sliding), the speed bleeds away
    const dir = (k.steer || vl) >= 0 ? -1 : 1;
    k.h += dir * RUSH.items.spin.spinRate * dt * Math.min(1, 0.35 + k.spinLeft / RUSH.items.spin.spinS);
  } else if (slip) {
    // slush: the tail wanders, a slow sway the driver has to catch (deterministic, the same on both sides)
    k.h += Math.sin(k.slipLeft * 4.1 + k.x * 0.3) * RUSH.water.slushDrift * dt * clamp(sp / K.maxSpeed, 0, 1);
  }

  // 3 · grip: sideways slide fades (less on the Frozen Lake's marked ice patches and on a rival's Frost Trail)
  let pos = pre;
  const ice = zoneAt(track.ice, pos.s, pos.lat) ? RUSH.surface.iceGrip : 1;
  const grip = K.grip * pos.grip * ice * (k.frostLeft > 0 ? RUSH.surface.frostGrip : 1) * (slip || spinning ? RUSH.water.slushGrip : 1);
  vl *= Math.exp(-grip * dt);

  const nfx = -Math.sin(k.h), nfz = -Math.cos(k.h);
  const nrx = Math.cos(k.h), nrz = -Math.sin(k.h);
  k.vx = nfx * vf + nrx * vl;
  k.vz = nfz * vf + nrz * vl;
  const before = Math.hypot(k.vx, k.vz);
  k.x += k.vx * dt;
  k.z += k.vz * dt;
  // conveyors in the Toy Factory carry the kart along (or against) the course
  const belt = zoneAt(track.conveyors, pos.s, pos.lat);
  if (belt) { const p = track.samples[pos.i]; k.x += p.tx * belt.dir * RUSH.surface.conveyor * dt; k.z += p.tz * belt.dir * RUSH.surface.conveyor * dt; }

  // 4 · the road edges (a floating kart treats an open edge as a wall: the float crosses gaps, it never leaves the road)
  pos = projectOnTrack(track, k.x, k.z, pos.i);
  k.hint = pos.i;
  let fell = false;
  let flip = false;
  const room = pos.half - K.radius;
  if (pos.edge === 'open' && k.floatLeft <= 0) {
    if (Math.abs(pos.lat) > pos.half + RUSH.rewind.edgeOver) fell = true;
  } else if (Math.abs(pos.lat) > room) {
    const p = track.samples[pos.i];
    const side = Math.sign(pos.lat);
    const over = Math.abs(pos.lat) - room;
    // push back inside along the left normal and remove the velocity going out
    k.x -= p.lx * side * over; k.z -= p.lz * side * over;
    const out = (k.vx * p.lx + k.vz * p.lz) * side;
    if (out >= RUSH.flip.wallImpact) flip = true; // a near head-on crash into the barrier at speed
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

  // gaps in the bridge deck: a fall, unless floating, or clearing the ramp gap at speed
  const wasAir = !!k.air;
  k.air = false;
  if (!fell && k.floatLeft <= 0) {
    const g = zoneAt(track.gaps, pos.s, pos.lat);
    if (g && !(g.ramp && forwardSpeed(k) >= gapSpeed(g))) fell = true;
    else if (g?.ramp) k.air = true;
  }
  // landing a ramp jump turned well away from the road: the kart tips over (owner: like a real racing car)
  if (wasAir && !k.air && !fell) {
    const road = track.samples[pos.i].yaw;
    if (Math.abs(Math.atan2(Math.sin(k.h - road), Math.cos(k.h - road))) > RUSH.flip.landAngle) flip = true;
  }

  // 5 · layout props and moving obstacles that are solid right now
  const solids = env.solids ? [...track.props, ...env.solids] : track.props;
  const fixed = track.props.length; // layout props can flip a kart; moving hazards never do (reference pack rule)
  for (let si = 0; si < solids.length; si++) {
    const pr = solids[si];
    const dx = k.x - pr.x, dz = k.z - pr.z;
    const min = pr.r + K.radius;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) continue;
    const d = Math.sqrt(d2) || 1e-6;
    const nx = dx / d, nz = dz / d;
    k.x = pr.x + nx * min; k.z = pr.z + nz * min;
    const into = k.vx * nx + k.vz * nz;
    if (into < 0) {
      if (si < fixed && -into >= RUSH.flip.wallImpact) flip = true;
      // decision 086 (owner: "bumping on houses or decorations or obstacles"): a firm knock bounces the kart back a
      // little and turns it off the prop, instead of gluing it on and sliding round
      const bounce = -into > 3 ? K.propBounce : 0;
      k.vx -= nx * into * (1 + bounce); k.vz -= nz * into * (1 + bounce);
      const keep = 1 - K.wallImpactLoss * clamp(-into / Math.max(1, before), 0, 1);
      k.vx *= keep; k.vz *= keep;
      const across = (k.vx * -Math.sin(k.h) + k.vz * -Math.cos(k.h)) >= 0 ? 1 : -1;
      const sideHit = nx * Math.cos(k.h) - nz * Math.sin(k.h); // + when the prop is on the kart's left
      k.h -= across * Math.sign(sideHit) * K.propYawKick * clamp(-into / K.maxSpeed, 0, 1);
    }
  }
  const after = Math.hypot(k.vx, k.vz);
  return { fell, hit: Math.max(0, before - after - 0.01), boosted, s: pos.s, lat: pos.lat, ride: false, flip: flip && !fell && !env.shield, spun, water }; // a shield also saves you from a crash
}

/**
 * The North Pole Roller Coaster (reference pack): a guided ride along the rails, about 7 s from the lift hill to the
 * exit ramp. The speed follows the ride (slow lift, fast drop, banked turn, tunnel, exit); steering only slides the
 * kart a little across the rails (RUSH.coaster.latMax), so nobody can fall or crash and nobody loses much either.
 */
function rideCoaster(k: KartState, inp: KartInput, dt: number, track: Track, pre: TrackPos, boosted: boolean): KartStepResult {
  const C = RUSH.coaster;
  const ds = RUSH.kart.steerRate * dt;
  k.steer += clamp(clamp(inp.steer, -1, 1) - k.steer, -ds, ds);
  if (k.rideLat === 0) k.rideLat = clamp(pre.lat, -C.latMax, C.latMax);
  k.rideLat = clamp(k.rideLat - k.steer * C.latRate * dt, -C.latMax, C.latMax); // steering right moves to the right (lat falls)
  const v = coasterSpeed(track, pre.s);
  const ns = Math.min(track.length - 1, pre.s + v * dt);
  const p = sampleAt(track, ns);
  // ease back on to the rails at the start of the ride
  const lat = pre.lat + clamp(k.rideLat - pre.lat, -C.latRate * 2 * dt, C.latRate * 2 * dt);
  k.x = p.x + p.lx * lat; k.z = p.z + p.lz * lat;
  k.h = p.yaw;
  k.vx = p.tx * v; k.vz = p.tz * v;
  k.hint = projectOnTrack(track, k.x, k.z, pre.i).i;
  if (!onCoaster(track, ns)) k.rideLat = 0;
  return { fell: false, hit: 0, boosted, s: ns, lat, ride: true };
}

/** Where the kart may stand: on the road and off the props. Returns the corrected point (room checks on reports). */
export function constrainToRoad(track: Track, x: number, z: number, hint: number, win = 14, float = false): { x: number; z: number; i: number; fell: boolean; s: number; lat: number } {
  const pos = projectOnTrack(track, x, z, hint, win);
  const room = pos.half - RUSH.kart.radius;
  if (pos.edge === 'open' && !float) return { x, z, i: pos.i, fell: Math.abs(pos.lat) > pos.half + RUSH.rewind.edgeOver, s: pos.s, lat: pos.lat };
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
