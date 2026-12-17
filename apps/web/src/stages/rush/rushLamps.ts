// Jingle Rush street lamps (decision 081, owner 17 Dec 2026: "remove the lights on the light scenery. In the dark
// scenery, adjust the lighting similar to the effect in stage 1 and 2 ... add a post of cane umbrella as a post for
// the lights instead. And slightly make it darker more on the dark scenery as those are the only lights visible").
// One list, shared by the lamp models (RushDressing), their glows and road pools (RushArt) and the few real lights
// that follow the camera (RushArt). Lamps stand only where the course is at night.
import { sampleAt } from '@cn-trials/shared';
import { rushTrack as track } from './rushClient.ts';

/** Night level along the course: 0 by day (plaza to the coaster), rising through the coaster tunnel, 1 after it. */
export function nightAt(s: number): number {
  const tun = track.coaster.parts.find((p) => p.key === 'tunnel')!;
  const a = tun.from - 6, b = tun.to + 14;
  const t = Math.max(0, Math.min(1, (s - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export interface RushLamp {
  s: number;
  /** The foot of the cane post, beside the barrier. */
  x: number; y: number; z: number;
  /** Unit vector from the post toward the road (the hook bends that way). */
  ix: number; iz: number;
  /** The bulb, under the umbrella at the end of the hook. */
  bx: number; by: number; bz: number;
}

export const LAMP = {
  /** Post height (m) and the hook's radius: the bulb hangs about 1.3 m in over the road edge. */
  h: 4.3, hook: 0.62, rod: 0.12,
  /** Every this many metres along the night stretch, alternating sides (Low: further apart). */
  every: 30, everyLow: 46,
};

const cache: Record<string, RushLamp[]> = {};
export function rushLamps(low: boolean): RushLamp[] {
  const key = low ? 'low' : 'hi';
  if (cache[key]) return cache[key];
  const out: RushLamp[] = [];
  const step = low ? LAMP.everyLow : LAMP.every;
  let i = 0;
  for (let s = 12; s < track.length - 4; s += step) {
    const p = sampleAt(track, s);
    if (nightAt(s) < 0.5 || p.edge === 'open' || p.sec === 3) continue;
    const side = i++ % 2 ? 1 : -1;
    const x = p.x + p.lx * side * (p.half + 1.3), z = p.z + p.lz * side * (p.half + 1.3);
    const ix = -p.lx * side, iz = -p.lz * side;
    const reach = LAMP.hook * 2;
    out.push({ s, x, y: p.y, z, ix, iz, bx: x + ix * reach, by: p.y + LAMP.h - 0.55, bz: z + iz * reach });
  }
  return (cache[key] = out);
}
