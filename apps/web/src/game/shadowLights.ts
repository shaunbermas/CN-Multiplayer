// Decision 098 (owner, 18 Dec 2026: "make the shadow more shaped to the character and based it on the lighting physics
// where the light comes from, that's where the shadow should be"): the lights that throw the contestants' shadows in
// Stages 01 and 02. Each stage registers its real light sources here (Stage 01: the floodlight towers; Stage 02: the
// street lamps, windows and parols above their warm pools). PlayerShadows (Scene.tsx) points every shadow away from
// the lights near that contestant, as long as the light is high, as faint as the light is far. No shadow maps, no
// extra lights: the shapes are drawn by one instanced quad, so a crowd of 30 costs one draw call.

/** A light source: position (y = height above the ground), how far it reaches, and how strong it is (1 = full). */
export interface ShadowLight { x: number; y: number; z: number; reach: number; power: number; /** falloff exponent */ sharp: number }

export const shadowLights: ShadowLight[] = [];

export function setShadowLights(list: ShadowLight[]): void {
  shadowLights.length = 0;
  shadowLights.push(...list);
}
