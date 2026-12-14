// Stage 03 · CHRISTMAS RUSH: THE GREAT NORTH POLE RACE. Every tuning number in one place (owner brief, 14 Dec 2026,
// Phase 01). Server and client both import this file; nothing else hardcodes these values. They are playtesting
// defaults: change them here only. Rationale and measured numbers: docs/STAGE_03_CHRISTMAS_RUSH.md.

export const RUSH = {
  /** Registry id of the stage. */
  id: 'STAGE_03_CHRISTMAS_RUSH',
  /** Full name, as the owner wrote it. */
  title: 'CHRISTMAS RUSH: THE GREAT NORTH POLE RACE',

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
    /** Wall contact: speed kept per scrape step, and the extra loss for a head-on hit (share of the speed into it). */
    scrapeKeep: 0.985,
    wallImpactLoss: 0.6,
  },

  // ---- Left Shift: quick boost (owner: about +15 %, 1.2 s, 8 s cooldown)
  boost: { speed: 1.15, durationS: 1.2, cooldownS: 8 },

  // ---- player-to-player bumps (owner: a sideways nudge, about 0.8 s slower, a wobble, control kept, no rewind)
  bump: {
    /** Closing speed (m/s) that counts as a bump; slower contacts only push apart. */
    minImpact: 2.5,
    /** Sideways nudge speed given to the bumped kart (m/s), fading with the grip. */
    nudge: 4.5,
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
    /** How far back a rewind goes (s). */
    backS: 5,
    /** A sample is safe only this far (m) inside the road edge (not hanging over a drop). */
    safeMargin: 1.6,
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

  // ---- report checks (player-side movement, decision 054): the room's limits on a browser's reported kart moves
  /** Allowed speed over the kart's limit for position reports (lag spikes, rounding). */
  reportSlack: 1.25,
} as const;

/** The kart's top speed as a multiple of the walking speed (4 m/s), for the room's report checks. */
export const RUSH_WALK_SCALE = RUSH.kart.maxSpeed / 4;
