// Contestant movement shared by the server (authority) and the client (prediction).
// Kinematic, flat ground (ADR 0001). Yaw 0 faces -Z, the course direction.
import { ACCEL, DECEL, MOVEMENT } from './constants.ts';
import type { Rect } from './stage.ts';

export interface MoveState { x: number; z: number; vx: number; vz: number }
/** Desired move direction in world X/Z, length 0..1. */
export interface MoveInput { mx: number; mz: number }

export function forwardOf(yaw: number): [number, number] {
  return [-Math.sin(yaw), -Math.cos(yaw)];
}
export function rightOf(yaw: number): [number, number] {
  return [Math.cos(yaw), -Math.sin(yaw)];
}

/** Camera-relative keys to a world direction. forward/right are -1..1. */
export function inputFromKeys(forward: number, right: number, yaw: number): MoveInput {
  const [fx, fz] = forwardOf(yaw);
  const [rx, rz] = rightOf(yaw);
  let mx = fx * forward + rx * right;
  let mz = fz * forward + rz * right;
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  return { mx, mz };
}

/** Clamp untrusted input to a valid direction (server side). */
export function sanitizeInput(mx: unknown, mz: unknown): MoveInput {
  const x = typeof mx === 'number' && Number.isFinite(mx) ? mx : 0;
  const z = typeof mz === 'number' && Number.isFinite(mz) ? mz : 0;
  const len = Math.hypot(x, z);
  return len > 1 ? { mx: x / len, mz: z / len } : { mx: x, mz: z };
}

/** Push a circle out of an axis-aligned rectangle (walls). Returns the corrected position. */
function resolveRect(x: number, z: number, r: number, w: Rect): [number, number, boolean] {
  const cx = Math.max(w.minX, Math.min(x, w.maxX));
  const cz = Math.max(w.minZ, Math.min(z, w.maxZ));
  const dx = x - cx;
  const dz = z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return [x, z, false];
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    return [cx + (dx / d) * r, cz + (dz / d) * r, true];
  }
  // Centre inside the rectangle: leave along the shortest axis.
  const pushes = [w.maxX + r - x, x - (w.minX - r), w.maxZ + r - z, z - (w.minZ - r)];
  const i = pushes.indexOf(Math.min(...pushes));
  if (i === 0) return [w.maxX + r, z, true];
  if (i === 1) return [w.minX - r, z, true];
  if (i === 2) return [x, w.maxZ + r, true];
  return [x, w.minZ - r, true];
}

/** One fixed simulation step. Pure function: same inputs, same result on server and client. */
export function step(s: MoveState, input: MoveInput, dt: number, walls: Rect[], speedScale = 1): MoveState {
  // speedScale: The Hunt sprint and crouch (1 everywhere else, so Stage 01 movement is unchanged).
  const tx = input.mx * MOVEMENT.walkSpeed * speedScale;
  const tz = input.mz * MOVEMENT.walkSpeed * speedScale;
  const moving = input.mx !== 0 || input.mz !== 0;
  const rate = (moving ? ACCEL : DECEL) * Math.max(1, speedScale) * dt;
  let dvx = tx - s.vx;
  let dvz = tz - s.vz;
  const dl = Math.hypot(dvx, dvz);
  if (dl > rate) { dvx = (dvx / dl) * rate; dvz = (dvz / dl) * rate; }
  let vx = s.vx + dvx;
  let vz = s.vz + dvz;
  // Decision 081 (owner, 17 Dec 2026: "fix more the physics of all stages, like collision ... bumping on ...
  // obstacles"): the move is split into sub-steps no longer than a third of the capsule radius, and each sub-step
  // settles against every wall up to three times. Before, one pass could push a capsule out of one barricade piece
  // and into the next (the pieces of a scattered row overlap at their ends), which read as jitter and snagging in
  // corners, and a fast move could skip through the thin edge of a box.
  const r = MOVEMENT.capsuleRadius;
  const n = Math.min(8, Math.max(1, Math.ceil((Math.hypot(vx, vz) * dt) / (r / 3))));
  let x = s.x, z = s.z;
  for (let k = 0; k < n; k++) {
    x += (vx * dt) / n;
    z += (vz * dt) / n;
    for (let pass = 0; pass < 3; pass++) {
      let any = false;
      for (const w of walls) {
        const [nx, nz, hit] = resolveRect(x, z, r, w);
        if (!hit) continue;
        any = true;
        // Remove the velocity component pointing into the wall (slide along it).
        const px = nx - x, pz = nz - z;
        const pl = Math.hypot(px, pz);
        if (pl > 1e-9) {
          const ux = px / pl, uz = pz / pl;
          const into = vx * ux + vz * uz;
          if (into < 0) { vx -= into * ux; vz -= into * uz; }
        }
        x = nx; z = nz;
      }
      if (!any) break;
    }
  }
  return { x, z, vx, vz };
}

/** Pushes a capsule centre out of every wall (used after a player-to-player separation push). */
export function pushOutOfWalls(x: number, z: number, walls: Rect[]): [number, number] {
  // Up to three passes (decision 081): leaving one box must not leave the capsule inside its neighbour.
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (const w of walls) {
      const [nx, nz, hit] = resolveRect(x, z, MOVEMENT.capsuleRadius, w);
      if (hit) { any = true; x = nx; z = nz; }
    }
    if (!any) break;
  }
  return [x, z];
}

/**
 * Moves a capsule by (dx, dz) in short steps, sliding along walls on the way (decision 081). Used for knock-backs:
 * a straight jump to the end point could land past the middle of a 1.2 m barricade and be pushed out on its far
 * side, so a hazard could throw a player through a wall.
 */
export function sweepThroughWalls(x: number, z: number, dx: number, dz: number, walls: Rect[]): [number, number] {
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (MOVEMENT.capsuleRadius / 3)));
  for (let k = 0; k < n; k++) [x, z] = pushOutOfWalls(x + dx / n, z + dz / n, walls);
  return [x, z];
}
