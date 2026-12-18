// Values the HUD shows. Written from the render loop, read by React a few times a second
// (avoids React state updates inside useFrame; GDD §7.2).
export const hud = {
  connected: false,
  players: 0,
  name: '',
  progress: 0,
  distance: 0,
  walkTime: 0,
  finishTime: -1,
  status: 'active',
  pingMs: 0,
  /** Name of the player being followed while spectating (Stage 1.5 spectator UI). */
  spectating: '',
  /** Tab spectating is on (finished, caught or waiting; owner 18 Dec 2026). */
  canSpectate: false,
  /** Seconds of collision knock-down left for the local player (0 = standing). */
  down: 0,
};

/**
 * Decision 083 (Agawan Base): the local Space / Left Shift burst. Written by the movement loop (seconds of boost left,
 * seconds until the next one), read by the HUD meter.
 */
export const agBoost = { left: 0, cd: 0, startedAt: -1 };
