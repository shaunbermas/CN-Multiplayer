// Stage 03 · CHRISTMAS RUSH: THE GREAT NORTH POLE RACE. Every tuning number in one place (owner brief, 14 Dec 2026,
// Phase 01). Server and client both import this file; nothing else hardcodes these values. They are playtesting
// defaults: change them here only. Rationale and measured numbers: docs/STAGE_03_CHRISTMAS_RUSH.md.

export const RUSH = {
  /** Registry id of the stage. */
  id: 'STAGE_03_CHRISTMAS_RUSH',
  /** Full name, as the owner wrote it. */
  title: 'JINGLE RUSH',

  // ---- race flow (seconds)
  /** The race timer (owner: exactly two minutes). */
  raceS: 120,

  // ---- the kart (one shared kart: identical for every colour, no performance difference)
  kart: {
    /** Collision circle radius (m) used for walls, props and other karts. The greybox kart is 1.5 x 2.3 m. */
    radius: 0.95,
    /** Top speed on throttle (m/s, about 65 km/h). */
    maxSpeed: 18,
    /** Forward acceleration (m/s²) at low speed; it tapers to a third near top speed (no rocket starts). */
    accel: 11,
    /** Braking while moving forward (m/s²). */
    brake: 26,
    /** Reverse: acceleration and top speed (m/s², m/s). */
    reverseAccel: 7,
    reverseMax: 5,
    /** Rolling drag with no throttle (m/s²). */
    drag: 4,
    /** Speed above the current limit fades at this rate (m/s², after a boost ends). */
    overspeedDecay: 7,
    /** Yaw rate at full lock (rad/s) at low speed and at top speed (less twitchy when fast). */
    turnLow: 2.6,
    turnHigh: 1.75,
    /** Speed (m/s) at which steering reaches full strength (no spinning on the spot). */
    turnFullAt: 5,
    /** How fast the wheel follows the keys (1/s): steering is smoothed so a tap is a small, predictable correction. */
    steerRate: 9,
    /** Sideways grip (1/s): how fast sideways sliding dies away. High = arcade grip, no excessive drifting. */
    grip: 9,
    /** Decision 086: a firm hit on a prop or moving obstacle bounces back this share of the speed into it, and turns
     *  the kart away by up to propYawKick (rad). */
    propBounce: 0.3, propYawKick: 0.45,
    /** Wall contact: speed kept per scrape step, and the extra loss for a head-on hit (share of the speed into it). */
    scrapeKeep: 0.985,
    wallImpactLoss: 0.6,
  },

  // ---- Space (or Left Shift): quick boost (owner: about +15 %, 1.2 s, 8 s cooldown)
  boost: { speed: 1.15, durationS: 1.2, cooldownS: 8 },
  /** Absolute speed cap (share of top speed): boost, Turbo and pads together never pass it (owner: respect max speed). */
  speedCap: 1.3,

  // ---- player-to-player bumps (owner: a sideways nudge, about 0.8 s slower, a wobble, control kept, no rewind)
  bump: {
    /** Closing speed (m/s) that counts as a bump; slower contacts only push apart. */
    minImpact: 2.5,
    /** Sideways nudge speed given to the bumped kart (m/s), fading with the grip. */
    nudge: 4.5,
    /** Decision 086: the shove along the line between the karts is this share of the closing speed (m/s), at most
     *  maxShove; the hitter loses hitterLoss of it; the kart that was hit turns by up to yawKick (rad). */
    shoveShare: 0.55, maxShove: 7, hitterLoss: 0.35, yawKick: 0.35,
    /** Speed limit while bumped (share of normal) and for how long (s). */
    slowFactor: 0.7,
    slowS: 0.8,
    /** The same two karts cannot bump again for this long (s): no repeated-contact exploits. */
    pairCooldownS: 1.2,
    /** One kart is bumped at most once in this window (s), whoever hits it. */
    selfCooldownS: 0.6,
    /** Two karts touching for this long (s) go ghost for ghostS, so nobody can pin or block another kart. */
    stuckS: 1.5,
    ghostS: 1.0,
  },

  // ---- falls and the five-second rewind (owner: essential)
  rewind: {
    /** Rolling history: one safe sample every 0.5 s, enough for the window plus a margin. */
    sampleS: 0.5,
    keep: 14,
    /** How far back a rewind goes (s). Decision 090 (owner, 18 Dec 2026: "shorten the respawn time to 3 seconds
     *  after falling, falling down, flipping, etc."): 3 s, was 5. */
    backS: 3,
    /** A sample is safe only this far (m) inside the road edge (not hanging over a drop). */
    safeMargin: 1.6,
    /** Owner 16 Dec 2026 ("respawn the player to a safe place"): a kart is put back at least this far (m) from thin
     *  ice and side gaps, never on the coaster, and this far (m) before a ramp gap so it can build speed again. */
    iceClear: 5,
    /** Decision 090 ("If the user falls through the cliff, do not respawn the player in the cliff where they fall.
     *  Respawn them a bit farther away from the cliff"): 60 m before a ramp gap, was 45. */
    rampRunup: 60,
    /** A put-back spot stays this clear (m) of moving obstacles over the next `obstacleLookS` seconds. */
    obstacleLookS: 3,
    /** ...and at least this far (m) inside the road edge. */
    laneMargin: 3,
    /** The fall plays for this long before the kart is put back (s); no control meanwhile. */
    fallS: 1.1,
    /** Recovery protection after a rewind (s): ghost to other karts, cannot be bumped. */
    protectS: 2.0,
    /** A centre this far (m) past an open edge has fallen. */
    edgeOver: 0.35,
  },

  // ---- checkpoints
  /** Checkpoint gates along the course, about this far apart (m). Gates are passed in order; the server checks each. */
  checkpointEveryM: 55,
  /**
   * A gate counts only when the kart crosses it on the road, moving at most this far (m) since the last check (above
   * the room's 1.5 s report bank at boost speed, about 39 m, so a lag burst still counts). A longer jump over a gate
   * puts the kart back just before it: no gate can be skipped, and no kart is ever stranded past a gate it missed.
   */
  checkpointMaxJumpM: 45,

  // ---- bots (they use the same kart controller and rules as people)
  bots: {
    /** Look-ahead (m) plus seconds of speed for the steering target. */
    lookM: 7, lookS: 0.55,
    /** Throttle when the next corner is sharp (share). */
    cornerThrottle: 0.45,
    /** Skill spread: each bot's throttle cap is drawn between these. */
    skillMin: 0.86, skillMax: 1,
  },

  // ---- Phase 02 (reference pack, 15 Dec 2026). Every value is a playtesting default.

  /** North Pole Roller Coaster: a guided ride (no physics). Speeds (m/s) by part of the ride (never over the speed
   *  cap); steering moves the kart across the rails by at most `latMax` (m) at `latRate` m/s. About 7 s in all. */
  coaster: { lift: 16, dropTop: 23, turn: 22, tunnel: 22, exit: 21, latMax: 3.3, latRate: 3.2 },

  /** Surfaces. Ice patches (Frozen Lake only), the Frost Trail, conveyors and the factory boost ramp. */
  surface: {
    iceGrip: 0.3,
    /** A rival on a Frost Trail patch: grip and speed limit while on it and for `frostS` after. */
    frostGrip: 0.35, frostSpeed: 0.8, frostS: 0.6,
    /** Conveyor push along the course (m/s; negative = against the race). */
    conveyor: 3.5,
    /** Boost pad: speed limit multiplier and how long it lasts. */
    padSpeed: 1.25, padS: 1.0,
    /** Ramp gap on the bridge: the slowest forward speed (m/s) that clears it. */
    gapJumpSpeed: 11,
    /** Canyon Cliff Jump (owner, 15 Dec 2026): the slowest forward speed (m/s) that clears the cliff gap (about 80 % of
     *  top speed: drive at it flat out, or drop into the canyon and rewind). */
    cliffJumpSpeed: 14.5,
  },

  /** Flips (owner, 15 Dec 2026: "the logic and behavior of players should be like an actual racing cars, there should
   *  have a chance for them to flip and respawn them to the last 5 seconds before they flipped"). A flip rolls the kart
   *  over for `flipS`, then the usual five-second rewind. Hazards keep the reference pack rule (never a rewind). */
  flip: {
    /** Speed into a barrier or a layout prop (m/s, the part of the velocity going into it) that flips the kart: a
     *  near head-on crash at speed. Scrapes and glancing hits never flip. */
    wallImpact: 11.5,
    /** Landing a jump with the kart turned more than this (rad, about 35 degrees) away from the road flips it. */
    landAngle: 0.6,
    /** Kart-to-kart hits: closing speed (m/s) from which the kart that was hit may flip, and the chance it does. */
    // decision 067 (owner: "When user bump to other players, there should be a chance that the user flip their
    // cars"): a firm hit is enough now, not only a head-on one
    bumpImpact: 9, bumpChance: 0.25,
    /** No flips from kart hits in the first seconds of the race (the whole field leaves the grid together). */
    bumpGraceS: 10,
    /** Decision 067 (owner: "After being flipped, user will start to respawn within 3 seconds ... the flip is 1-2
     *  seconds and ... after being flipped, user will only start tweaking on and off like respawning effect after 2
     *  seconds"): the roll plays for rollS, the kart blinks for respawnS, and the rewind lands at flipS = 3 s. */
    rollS: 2.0,
    respawnS: 1.0,
    flipS: 3.0,
  },

  /** Thin ice (owner, 15 Dec 2026: 4:59 PM "They should fall into the water when they fall in the crack of ice ...
   *  float and freeze similar to stage 1 then de-freeze after 2 seconds"; 7:03 PM "When one player enters this ice
   *  obstacle, when he's done passing through, the ice behind him should start to fall slowly so other players will
   *  fall. So only 1 player will be able to pass this"). The first kart onto a patch cracks it as it crosses and the
   *  ice falls in `trailM` behind it, so nobody can follow it across; once it is across (or after `holdS` on it) the
   *  rest falls in over `collapseS`. Every kart on the fallen part sinks (`sinkS`), floats frozen (`frozenS`) and
   *  thaws onto the snow beside the hole. The hole stays open water for `openS`,
   *  then freezes over. */
  thinIce: { trailM: 2.5, collapseS: 0.8, holdS: 6, openS: 5, sinkS: 0.7, frozenS: 2.0 },

  /** Santa's Reindeer Pursuit (owner: 1.2 s warning, 12 s per-player protection, Bubble Shield blocks one hit). */
  santa: {
    warnS: 1.2,
    /** Charge speed along the lane (m/s, against the race) and the length of a charge (m). */
    chargeSpeed: 27, chargeLen: 70,
    /** Lane half-width hit band (m) and the sleigh's length along the lane (m). */
    hitHalfWidth: 2.3, hitHalfLength: 2.6,
    /** Decision 077: back and forth. Passes per rush (down the zone, then back up it), the turn on the road between
     *  them, and the shortest rest after the last pass (s): he then stays parked on the road where he stopped, a
     *  blocker, until karts come up to a zone again (owner, 16 Dec 2026). */
    passes: 2, turnS: 1.0, restS: 1.4,
    /** A zone charges only when a kart is this far (m) before its end or inside it. */
    triggerAheadM: 55,
    /** Same-player repeated hit protection (s). */
    repeatS: 12,
    /** After a hit: the knock lasts this long before the rewind (s). */
    knockS: 0.7,
  },

  /** Power-ups (owner: one held, F activates, server-authoritative, max 8 boxes, fixed spawns). */
  items: {
    maxBoxes: 8, respawnS: 4, pickupR: 2.2,
    turbo: { speed: 1.3, durationS: 3 },
    /** Decision 096 (owner, 18 Dec 2026: "instead of shield which makes no sense. Can you just replace it with a
     *  blocking reindeer power up"): the Reindeer Roadblock. A reindeer stands across the road `behindM` behind the
     *  kart that used it, for `durationS`; it is solid for everyone, and a rival that runs into it is knocked aside
     *  (the hazards' bump). Two body circles of `r` either side of its middle, `spanM` apart, across the road. */
    block: { durationS: 5, behindM: 10, r: 0.85, spanM: 0.7, edgeM: 1.8, max: 12 },
    frost: { durationS: 3, dropEveryS: 0.25, patchR: 1.8, patchLifeS: 4 },
    /** Decision 086 (owner, 17 Dec 2026: "icicle path that let the players who stepped on it will spin their card
     *  uncontrollably"): a rival who drives on an Icicle Path patch spins out for `spinS` (no steering, no throttle,
     *  speed limit x `spinSlow`), turning `spinRate` rad/s; then `spinCdS` before the next spin can start. */
    spin: { spinS: 1.3, spinRate: 8.5, spinSlow: 0.55, spinCdS: 1.6 },
    /** Bots use an item this long after picking it up (s, range). */
    botUseMinS: 1.5, botUseMaxS: 6,
  },

  /** Water on the road (decision 086, owner 17 Dec 2026: "Add a slippery area since its snowing add the physics water
   *  ... users who stepped on the water part either slow down due to the water depth and some parts wherein the water
   *  is just somewhat not that deep have slippery wherein players will have a hard time controlling their carts for
   *  2-3 seconds (Do not show a UI or timer above)"). Deep water: the speed limit drops to `deepSpeed` while in it
   *  and for `deepAfterS` after. Shallow slush: for `slushS` after touching it the grip is x `slushGrip`, the wheel
   *  answers at x `slushSteer` and the kart drifts (`slushDrift` rad/s). No HUD for either. */
  water: { deepSpeed: 0.5, deepAfterS: 0.35, slushS: 2.5, slushGrip: 0.16, slushSteer: 0.35, slushDrift: 0.7 },

  /** Scripted hazards and moving obstacles: what a hit does (never a rewind). */
  hazards: {
    /** A hit from the same obstacle on the same kart again only after this (s). */
    repeatS: 1.6,
    /** Wobble (snowman): steering wobble with a light slow-down. */
    wobbleS: 0.7, wobbleSlow: 0.8,
    /** Side bump (elf, barriers, carts, swinging canes, falling gifts): nudge (m/s), slow-down share and time. */
    nudge: 5, slow: 0.7, slowS: 0.8,
  },

  // ---- report checks (player-side movement, decision 054): the room's limits on a browser's reported kart moves
  /** Allowed speed over the kart's limit for position reports (lag spikes, rounding). */
  reportSlack: 1.25,
} as const;

/** The kart's top speed as a multiple of the walking speed (4 m/s), for the room's report checks. */
export const RUSH_WALK_SCALE = RUSH.kart.maxSpeed / 4;

/** The power-ups. Decision 086 (owner, 17 Dec 2026: "remove all the gift power ups and retain only 3. The speed
 *  booster, the icicle pathway, and the shield. Remove the rest as those are unecessary"): Peppermint Turbo, Bubble
 *  Shield and Icicle Path only; the Snowglobe Float, Gingerbread Decoy and Jingle Bell Pulse are gone.
 *  Decision 096 (owner, 18 Dec 2026): the Bubble Shield is replaced by the Reindeer Roadblock. */
export const RUSH_ITEMS = ['turbo', 'reindeer', 'frost'] as const;
export type RushItem = (typeof RUSH_ITEMS)[number];
/** What a gift box gives (decision 086: every power-up there is). */
export const RUSH_BOX_ITEMS: readonly RushItem[] = ['turbo', 'reindeer', 'frost'];
export const RUSH_ITEM_NAMES: Record<RushItem, string> = {
  turbo: 'Peppermint Turbo', reindeer: 'Reindeer Roadblock', frost: 'Icicle Path',
};
