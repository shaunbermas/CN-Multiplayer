// Stage 03 · CHRISTMAS RUSH rules engine (owner brief, 14 Dec 2026, Phase 01). Server authority for the race start,
// the timer, checkpoints, bumps, falls and the five-second rewind, finishes and the final ranking. Pure and
// deterministic for a seed; the room (apps/server/src/room.ts) calls the same methods for people and bots:
//   start(players, opts)          grid places (seeded shuffle), briefing, countdown, GO
//   move(p, input, dt, flags)     a kart simulated by the room (bots, input-only test clients): stepKart
//   applyFlags(p, flags)          Left Shift boost from a browser's report (the room's speed check allows for it)
//   afterMove(p, ...)             every applied move: road check (wall clamp, fall past an open edge), checkpoints,
//                                 finish, and the rolling history of safe positions
//   contacts(karts, now)          kart-to-kart bumps (sideways nudge, 0.8 s slower, wobble; never a rewind)
//   tick(now, players)            phases, falls ending in a rewind, protection, the race end and the results
// A browser drives its own kart (decision 054): it reports positions, the room checks them here, and anything the
// room decides about that kart (a rewind, a bump) reaches the browser as a teleport epoch or a bump event.
// Phase 02 (reference pack, 15 Dec 2026), all decided here, never by a browser:
//   Santa's Reindeer Pursuit  one Santa, three charge zones: a lane warning (RUSH.santa.warnS), a charge along that lane
//                             against the race, a qualifying hit = a short knock then the five-second rewind; the same
//                             kart cannot be hit again for RUSH.santa.repeatS. No
//                             pathfinding: fixed zones and lanes.
//   Power-ups                 gift boxes on fixed spawns (at most RUSH.items.maxBoxes out), one item held, F uses it
//                             (report flag 4); Peppermint Turbo, Reindeer Roadblock (decision 096), Icicle Path.
//   Hazards                   moving obstacles (obstacles.ts, a function of race time): a bump or a wobble, never a rewind.
import { rng, shuffled, ROUND, type Phase, type Placing, type RoundEvents, type RoundPlayer, type Signal, type SignalSegment, type StartOptions } from '../round.ts';
import type { Mode } from '../tournament.ts';
import type { StageEngine } from '../engine.ts';
import { RUSH, RUSH_BOX_ITEMS, RUSH_WALK_SCALE, type RushItem } from './config.ts';
import { constrainToRoad, newKart, onCoaster, sanitizeKartInput, stepKart, type KartEnv, type KartState } from './kart.ts';
import { obstacleAt, obstacleClock, obstacleHit, obstaclesOf, solidsNear, type Obstacle } from './obstacles.ts';
import { gapSpeed, projectOnTrack, sampleAt, waterAt, zoneAt, type Track } from './track.ts';

/** A player as the engine sees it: the room's player carries its heading, velocity and how it moves. */
export interface RushBody extends RoundPlayer { yaw: number; vx: number; vz: number; bot?: unknown; clientAuth?: boolean }

interface Sample { t: number; x: number; z: number; h: number; s: number; cp: number }

export interface RushState {
  kart: KartState;
  /** Last checkpoint gate passed (0 = the start line), -1 before the start line. */
  cp: number;
  /** Distance along the course (m) at the last check. */
  s: number;
  hist: Sample[];
  lastSampleAt: number;
  /** Room time the current fall ends in a rewind, or 0 when not falling. */
  fallEndsAt: number;
  /** Room time of the fall, flip or knock that the coming rewind answers (decision 090: the rewind reaches back
   *  from the incident, not from the end of the roll). */
  incidentAt: number;
  protectUntil: number;
  ghostUntil: number;
  /** Server-side boost window and cooldown (for the speed check on reports). */
  boostUntil: number; boostReadyAt: number;
  /** Last bump this kart received (room time). */
  bumpedAt: number;
  finishTime: number;
  falls: number; rewinds: number; bumps: number;
  /** Bots: preferred lane (-1..1 of the road), throttle cap, and the stuck / reverse helper. */
  lane: number; skill: number; laneDrift: number; stuckSince: number; reverseUntil: number;
  /** The power-up held (one at most), and when a bot will use it. */
  item: RushItem | null; botUseAt: number;
  /** Power-up windows (room time): Turbo, Icicle Path (and its next patch). */
  turboUntil: number; frostUntil: number; nextFrostAt: number;
  /** Santa: no second hit on this kart before this time. A knock (Santa hit) is running. */
  santaSafeUntil: number; knocked: boolean;
  /** Rolling over after a flip right now (the rewind follows), and flips in the race. */
  flipped: boolean; flips: number;
  /** Thin ice: the patch this kart sank through (-1 = none), and sinkings in the race. */
  sunk: number; dunks: number;
  /** Obstacle id -> last hit time (per-obstacle cooldown). */
  obHit: Map<string, number>;
  /** Lateral offset from the last check (for Santa's lanes and the items). */
  lat: number;
  items: number; santaHits: number;
  /** Rivals knocked by this kart's Reindeer Roadblocks. */
  blockHits: number;
}

/** Santa on his sleigh (public): state, charge zone, lane (lat, m), position along the course, when the state began. */
/** Decision 077: Santa rushes back and forth: a charge against the race (dir 1, zone end to start), a turn on the road,
 *  a charge with the race (dir -1) on a new lane, then a rest parked on the road. He never hovers over the karts. */
export interface RushSanta { st: 'idle' | 'warn' | 'charge' | 'turn' | 'rest'; z: number; lane: number; s: number; at: number; dir?: 1 | -1 }

/** Public race state (everyone): enough for positions, the progress bar and the effects. */
export interface RushPublic {
  /** Player id -> last checkpoint gate passed. */
  cp: Record<string, number>;
  /** Player id -> share of the course covered, 0..1 (start line to finish line). */
  prog: Record<string, number>;
  /** Finishers in finish order. */
  fin: string[];
  /** Karts falling right now (the rewind follows). */
  falls: string[];
  /** Karts in recovery protection or ghosted (no bumps). */
  ghost: string[];
  /** Checkpoint gates in the race, the finish line included. */
  gates: number;
  /** Karts knocked by Santa right now (the rewind follows). */
  spin: string[];
  /** Karts rolling over after a crash or a crooked landing right now (the rewind follows). */
  flip?: string[];
  /** Karts sunk through thin ice right now (they float frozen, then climb out beside the hole). */
  sunk?: string[];
  /** Thin-ice patches (track.ice order): 0 intact, 0..1 cracking under the first kart across, 2..3 collapsing
   *  behind it (2 + how far the collapse has run; 3 = all open water). */
  ice?: number[];
  /** Gift-box spawn ids that hold a box now. */
  boxes: number[];
  /** Player id -> power-up held. */
  inv: Record<string, RushItem>;
  /** Player id -> running effects: T Turbo, R Icicle Path. */
  fx: Record<string, string>;
  /** Icicle Path patches on the road (owner id). */
  frost: { x: number; z: number; o: string }[];
  /** Decision 096: Reindeer Roadblocks standing on the road (centre, the road's heading there, owner id). */
  blocks?: RushBlockPublic[];
  santa: RushSanta;
}

export type RushEvent =
  | { kind: 'bump'; id: string; by: string; side: number; nx?: number; nz?: number; imp?: number }
  | { kind: 'fall'; id: string }
  /** The kart flipped (a crash at speed, a crooked landing, a hard hit from a rival): a roll, then the rewind. */
  | { kind: 'flip'; id: string; why: 'crash' | 'landing' | 'bump' }
  | { kind: 'rewind'; id: string; fallback: boolean }
  /** A thin-ice patch broke open (everyone: the crash of ice, the splash), and froze over again. */
  /** The first kart onto a patch: it cracks as that kart crosses. */
  | { kind: 'iceCrack'; id: string; z: number }
  | { kind: 'iceBreak'; id: 'ICE'; z: number }
  | { kind: 'iceFreeze'; id: 'ICE'; z: number }
  /** A kart sank through the ice of patch z; then it thawed and climbed out beside the hole. */
  | { kind: 'sink'; id: string; z: number }
  | { kind: 'thaw'; id: string }
  | { kind: 'checkpoint'; id: string; cp: number }
  | { kind: 'finish'; id: string; place: number; time: number }
  /** Picked up a power-up (to its player only). */
  | { kind: 'item'; id: string; item: RushItem }
  /** Used a power-up (everyone: sounds and effects). */
  | { kind: 'use'; id: string; item: RushItem }
  /** A hazard or obstacle hit this kart: push-away direction (world) and the effect. */
  | { kind: 'hit'; id: string; by: string; fx: 'bump' | 'wobble'; nx: number; nz: number }
  /** Santa's sleigh hit this kart (a knock, then the rewind). */
  | { kind: 'santa'; id: string }
  /** Santa started a warning (lane flashes, bells) or a charge. */
  | { kind: 'santaWarn'; id: 'SANTA'; z: number; lane: number };

/** Decision 096: a Reindeer Roadblock on the road (public). `h`: the road's heading there (the reindeer stands across it). */
export interface RushBlockPublic { x: number; z: number; h: number; o: string }
interface RushBlock extends RushBlockPublic { id: string; s: number; until: number }

/** The two body circles of a Reindeer Roadblock (across the road: along its left vector). */
export function blockCircles(b: { x: number; z: number; h: number }): { x: number; z: number; r: number }[] {
  const B = RUSH.items.block, lx = -Math.cos(b.h), lz = Math.sin(b.h); // the left of a heading h (tx = -sin h, tz = -cos h)
  return [{ x: b.x + lx * B.spanM, z: b.z + lz * B.spanM, r: B.r }, { x: b.x - lx * B.spanM, z: b.z - lz * B.spanM, r: B.r }];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** One thin-ice patch: `crack` = the first kart's progress across (0..1), `front` = how much has fallen in behind it. */
interface IceState { first: string; since: number; crack: number; front: number; front0: number; collapseAt: number; openUntil: number }
const freshIce = (): IceState => ({ first: '', since: 0, crack: 0, front: 0, front0: 0, collapseAt: 0, openUntil: 0 });

export class RushEngine implements StageEngine {
  readonly rules = 'kart_race' as const;
  phase: Phase = 'lobby';
  phaseStart = 0;
  phaseEnd = Infinity;
  now = 0;
  seed = 0;
  mode: Mode = 'standup';
  target = Infinity;
  obstacles = false;
  goTime = 0;
  schedule: SignalSegment[] = [];
  lastResults: Placing[] = [];
  skipped = new Set<string>();
  resultsS: number = ROUND.resultsS;
  raceS: number = RUSH.raceS;
  state = new Map<string, RushState>();
  finishers: string[] = [];
  private events: RushEvent[] = [];
  private pairs = new Map<string, { since: number; lastBump: number }>();
  private rand: () => number = Math.random;
  readonly hazardList: Obstacle[];
  /** Gift boxes: spawn ids holding a box, and when the taken ones come back. */
  boxes = new Set<number>();
  private boxQueue: number[] = [];
  frost: { x: number; z: number; o: string; until: number }[] = [];
  /** Decision 096: Reindeer Roadblocks on the road. */
  blocks: RushBlock[] = [];
  private blockSeq = 0;
  santa: RushSanta & { prevS: number; passes: number } = { st: 'idle', z: 0, lane: 0, s: 0, at: 0, prevS: 0, dir: 1, passes: 0 };
  /** Thin-ice patches (track.ice order): the kart crossing first (and since when), how far across it is (0..1), when
   *  the collapse started (0 = intact), open water until (room time). */
  ice: IceState[] = [];

  /** Layout props along the course (distance, lane offset, radius), for the bots' steering. */
  private readonly propsOnCourse: { s: number; lat: number; r: number }[];

  constructor(readonly track: Track) {
    this.propsOnCourse = track.props.map((p) => { const q = projectOnTrack(track, p.x, p.z); return { s: q.s, lat: q.lat, r: p.r }; });
    this.hazardList = obstaclesOf(track);
  }

  /** Race time for the obstacles (seconds since GO in the race, 0 otherwise). */
  raceT(): number { return obstacleClock(this.phase, this.now - this.goTime); }

  /** What a kart the room simulates meets on the road: rivals' Frost Trail and solid obstacles near it (Reindeer
   *  Roadblocks included). */
  private env(id: string, s: number): KartEnv {
    const solids = solidsNear(this.hazardList, this.raceT(), s);
    for (const b of this.blocks) if (Math.abs(b.s - s) < 40) solids.push(...blockCircles(b));
    return { self: id, frost: this.frost, solids };
  }

  private setPhase(p: Phase, duration: number): void { this.phase = p; this.phaseStart = this.now; this.phaseEnd = this.now + duration; }

  /** Lobby and new arrivals: a kart for this player, at their own grid slot. */
  ensure(p: RushBody): RushState {
    let s = this.state.get(p.id);
    if (!s) {
      const r = rng((this.seed ^ hash(p.id)) >>> 0);
      s = {
        kart: newKart(p.x, p.z, p.yaw), cp: -1, s: 0, hist: [], lastSampleAt: -Infinity, fallEndsAt: 0, incidentAt: 0, protectUntil: 0, ghostUntil: 0,
        boostUntil: 0, boostReadyAt: 0, bumpedAt: -Infinity, finishTime: -1, falls: 0, rewinds: 0, bumps: 0,
        lane: r() * 2 - 1, skill: RUSH.bots.skillMin + (RUSH.bots.skillMax - RUSH.bots.skillMin) * r(), laneDrift: r() * 6.28, stuckSince: -1, reverseUntil: 0,
        item: null, botUseAt: 0, turboUntil: 0, frostUntil: 0, nextFrostAt: 0,
        santaSafeUntil: 0, knocked: false, flipped: false, flips: 0, sunk: -1, dunks: 0, obHit: new Map(), lat: 0, items: 0, santaHits: 0, blockHits: 0,
      };
      const pos = projectOnTrack(this.track, p.x, p.z);
      s.kart.hint = pos.i; s.s = pos.s;
      this.state.set(p.id, s);
    }
    return s;
  }

  /** Grid places: a seeded shuffle of everyone on the 30 slots (no overlaps). Briefing, countdown, then GO. */
  start(players: RoundPlayer[], opts: StartOptions): Map<string, number> {
    this.seed = opts.seed >>> 0;
    this.rand = rng(this.seed ^ 0x52555348);
    this.resultsS = opts.resultsS ?? ROUND.resultsS;
    this.raceS = typeof opts.roundS === 'number' ? Math.max(5, opts.roundS) : RUSH.raceS;
    this.mode = opts.mode === 'tournament' ? 'tournament' : 'standup';
    this.lastResults = []; this.skipped.clear(); this.state.clear(); this.events = []; this.finishers = []; this.pairs.clear();
    this.frost = []; this.blocks = []; this.boxQueue = [];
    this.ice = this.track.ice.map(freshIce);
    // Gift boxes: the most spread-out maxBoxes of the fixed spawns are filled at the start.
    const n = this.track.boxSpawns.length, want = Math.min(RUSH.items.maxBoxes, n);
    this.boxes = new Set(Array.from({ length: want }, (_, i) => Math.floor((i * n) / want)));
    const z0 = this.track.santaZones[0];
    this.santa = { st: 'idle', z: 0, lane: 0, s: z0 ? z0.s1 : 0, at: 0, prevS: 0, dir: 1, passes: 0 };
    const order = shuffled([...players].sort((a, b) => a.joinOrder - b.joinOrder), this.seed);
    const spawnOf = new Map<string, number>();
    order.forEach((p, i) => {
      const g = this.track.grid[i % this.track.grid.length];
      const b = p as RushBody;
      Object.assign(b, { spawn: g.index, x: g.x, z: g.z, vx: 0, vz: 0, yaw: g.yaw, status: 'active', finishTime: -1, spotTime: -1, redDisp: 0, recent: [], downUntil: 0, immuneUntil: 0, frozenUntil: 0, catches: 0 });
      spawnOf.set(p.id, g.index);
      this.ensure(b);
    });
    this.setPhase('briefing', opts.briefingS ?? ROUND.briefingS);
    return spawnOf;
  }

  skip(id: string, playerIds: string[]): void {
    if (this.phase !== 'briefing') return;
    this.skipped.add(id);
    if (playerIds.every((x) => this.skipped.has(x))) this.phaseEnd = Math.min(this.phaseEnd, this.now);
  }

  signal(): Signal { return 'none'; }

  canMove(p: RoundPlayer): boolean {
    if (p.downUntil > this.now) return false;
    const s = this.state.get(p.id);
    if (s && s.fallEndsAt > 0) return false;
    if (this.phase === 'lobby') return true;
    // Owner (18 Dec 2026): a kart that finished is parked past the finish line and stays there (see park()).
    return this.phase === 'active' && p.status === 'active';
  }

  /** The room's report check: the kart's top speed (with a boost when one is running) as a multiple of walking. */
  speedScale(p: RoundPlayer): number {
    const s = this.state.get(p.id);
    let up = 1;
    if (s) {
      if (s.boostUntil > this.now) up *= RUSH.boost.speed;
      if (s.turboUntil + 0.6 > this.now) up *= RUSH.items.turbo.speed;
      // the coaster ride and the factory boost ramp run faster than the throttle (both capped)
      const pads = this.track.pads[0];
      if (onCoaster(this.track, s.s) || (s.s > this.track.coaster.to - 2 && s.s < this.track.coaster.to + 30) || (pads && s.s > pads.s0 - 2 && s.s < pads.s1 + 40)) up = RUSH.speedCap;
      up = Math.min(RUSH.speedCap, up);
    }
    return RUSH_WALK_SCALE * up * RUSH.reportSlack / 1.3;
  }

  /** Report flags: 2 = Space (boost), 4 = F (use the power-up held). The room's speed check follows the boost. */
  applyFlags(p: RoundPlayer, flags: number): void {
    const s = this.state.get(p.id);
    // 8 = the browser's kart flipped (its own crash or landing, from the shared controller). It only ever costs that
    // player, so the room takes it as reported, once per incident.
    if (s && flags & 8 && (this.phase === 'lobby' || (this.phase === 'active' && p.status === 'active'))) this.flip(p as RushBody, s, 'crash');
    if (s && flags & 4) this.useItem(p as RushBody, s);
    if (!s || !(flags & 2) || this.now < s.boostReadyAt) return;
    s.boostUntil = this.now + RUSH.boost.durationS + 0.4; // a little extra for the boost's fade back to normal speed
    s.boostReadyAt = this.now + RUSH.boost.cooldownS - 0.3; // lag: the browser's cooldown may end a little early
  }

  /** A kart the room simulates (bots, input-only clients): input mx = steer, mz = throttle, flags 2 = boost. */
  move(p: RoundPlayer, input: { mx: number; mz: number }, dt: number, flags = 0): void {
    const b = p as RushBody;
    const s = this.ensure(b);
    const k = s.kart;
    if (Math.hypot(k.x - b.x, k.z - b.z) > 4) { k.hint = projectOnTrack(this.track, b.x, b.z, k.hint, 45).i; k.vx = 0; k.vz = 0; k.h = b.yaw; } // the room moved the kart
    k.x = b.x; k.z = b.z; // the room may have moved the kart (spawn, separation)
    if (flags & 4) this.useItem(b, s);
    const r = stepKart(k, sanitizeKartInput(input.mz, input.mx, (flags & 2) !== 0), dt, this.track, this.env(b.id, s.s));
    if (r.boosted) { s.boostUntil = this.now + RUSH.boost.durationS + 0.4; s.boostReadyAt = this.now + RUSH.boost.cooldownS - 0.3; }
    b.x = k.x; b.z = k.z; b.vx = k.vx; b.vz = k.vz; b.yaw = k.h;
    if (r.fell) this.fall(b, s);
    else if (r.flip) this.flip(b, s, 'crash');
  }

  /**
   * After every applied move (both the room's simulation and a browser's report): keep the kart on the road (a wall
   * clamps, an open edge is a fall), register checkpoints and the finish, and record safe positions for rewinds.
   */
  afterMove(p: RoundPlayer, _dx = 0, _dz = 0, _dt = 0, _ev?: RoundEvents): void {
    const b = p as RushBody;
    const s = this.ensure(b);
    if (s.fallEndsAt > 0) return;
    // A longer jump than one step (a burst of delayed reports) searches wider around where the kart was, never the
    // whole course: progress follows the road, so a report near another part of the course cannot skip ahead.
    const far = Math.hypot(s.kart.x - b.x, s.kart.z - b.z) > 6;
    const c = constrainToRoad(this.track, b.x, b.z, s.kart.hint, far ? 45 : 14);
    s.kart.hint = c.i;
    if (c.fell) { this.fall(b, s); return; }
    // a gap in the bridge deck: a fall unless clearing the ramp gap at speed (lag allowance: 0.85)
    const gap = zoneAt(this.track.gaps, c.s, c.lat);
    if (gap && !(gap.ramp && Math.hypot(b.vx, b.vz) >= gapSpeed(gap) * 0.85)) { this.fall(b, s); return; }
    // broken thin ice is open water: a kart that drives in sinks (a Float passes over)
    if (this.phase === 'active' && b.status === 'active') {
      const zi = this.iceZoneAt(c.s, c.lat);
      if (zi >= 0 && this.iceFallen(zi, c.s)) { b.x = c.x; b.z = c.z; this.sink(b, s, zi); return; }
    }
    s.lat = c.lat;
    b.x = c.x; b.z = c.z;
    if (!b.bot) { s.kart.x = b.x; s.kart.z = b.z; s.kart.vx = b.vx; s.kart.vz = b.vz; s.kart.h = b.yaw; }
    this.progress(b, s, c.s, c.lat, c.i);
  }

  /** Lobby practice: the same road rules and rewinds, no checkpoints. */
  lobbyMove(p: RoundPlayer): void { this.afterMove(p); }

  private progress(b: RushBody, s: RushState, sNow: number, lat: number, i: number): void {
    const prev = s.s;
    s.s = sNow;
    if (this.phase !== 'active' || b.status !== 'active') { this.record(b, s, lat, i); return; }
    const gates = this.track.checkpoints;
    let next = gates[s.cp + 1];
    // Gates count only when crossed on the road, in order, by a plausible move (no section can be skipped). A move
    // that gets past the next gate any other way puts the kart back just before that gate (the room corrects the browser).
    if (next && sNow >= next.s && (prev >= next.s || sNow - prev > RUSH.checkpointMaxJumpM)) {
      const back = sampleAt(this.track, Math.max(0, next.s - 2));
      const l = Math.max(-back.half + RUSH.kart.radius, Math.min(back.half - RUSH.kart.radius, lat));
      b.x = back.x + back.lx * l; b.z = back.z + back.lz * l; b.vx = 0; b.vz = 0;
      s.kart.x = b.x; s.kart.z = b.z; s.kart.vx = 0; s.kart.vz = 0; s.kart.hint = projectOnTrack(this.track, b.x, b.z, i, 45).i;
      s.s = back.s;
      this.record(b, s, l, s.kart.hint);
      return;
    }
    while (next && prev < next.s && sNow >= next.s) {
      s.cp++;
      if (s.cp > 0) this.events.push({ kind: 'checkpoint', id: b.id, cp: s.cp });
      if (s.cp === gates.length - 1) {
        b.status = 'finished';
        s.finishTime = r3(this.now - this.goTime);
        b.finishTime = s.finishTime;
        this.finishers.push(b.id);
        this.events.push({ kind: 'finish', id: b.id, place: this.finishers.length, time: s.finishTime });
        this.park(b, s, this.finishers.length - 1);
        return;
      }
      next = gates[s.cp + 1];
    }
    this.record(b, s, lat, i);
  }

  /**
   * Owner (18 Dec 2026: "the racing carts are moving backwards. Just compile them at the very end of the track and
   * stay as is"): a kart that crosses the finish line is parked in the finish area at the end of the road, in rows of
   * five in finishing order, facing down the road, and stays still for the rest of the race. The browser takes the
   * new position from the teleport epoch, like a rewind.
   */
  park(b: RushBody, s: RushState, n: number): void {
    const row = Math.floor(n / 5), col = n % 5;
    const room = this.track.length - this.track.finishS;
    const at = sampleAt(this.track, Math.min(this.track.length - 3, this.track.finishS + Math.min(12, room * 0.3) + row * 4.6));
    const gap = Math.min(5 * 1.5, Math.max(2.4, (at.half - RUSH.kart.radius - 0.6) / 2));
    const lat = (col - 2) * gap + (row % 2 ? 0.9 : -0.9);
    b.x = at.x + at.lx * lat; b.z = at.z + at.lz * lat; b.yaw = at.yaw; b.vx = 0; b.vz = 0;
    s.kart = { ...newKart(b.x, b.z, at.yaw), boostCd: s.kart.boostCd, hint: projectOnTrack(this.track, b.x, b.z, s.kart.hint, 45).i };
    s.s = at.s; s.lat = lat;
  }

  /** Rolling history of SAFE positions (on the road, away from a drop, not falling), every sampleS. */
  private record(b: RushBody, s: RushState, lat: number, i: number): void {
    if (this.now - s.lastSampleAt < RUSH.rewind.sampleS) return;
    const half = this.track.samples[i].half;
    if (Math.abs(lat) > half - RUSH.rewind.safeMargin) return;
    s.lastSampleAt = this.now;
    s.hist.push({ t: this.now, x: b.x, z: b.z, h: b.yaw, s: s.s, cp: s.cp });
    if (s.hist.length > RUSH.rewind.keep) s.hist.shift();
  }

  /** A flip (RUSH.flip): the kart rolls over for flipS, then the five-second rewind, like a fall. */
  flip(b: RushBody, s: RushState, why: 'crash' | 'landing' | 'bump'): void {
    if (s.fallEndsAt > 0 || s.protectUntil > this.now || b.status === 'finished') return;
    s.fallEndsAt = this.now + RUSH.flip.flipS;
    s.incidentAt = this.now;
    s.knocked = false; s.flipped = true; s.flips++;
    b.vx = 0; b.vz = 0; s.kart.vx = 0; s.kart.vz = 0;
    this.events.push({ kind: 'flip', id: b.id, why });
  }

  /** A fall: no control for fallS, then the rewind. Never reverses points or inventory. */
  private fall(b: RushBody, s: RushState, santa = false): void {
    if (s.fallEndsAt > 0) return; // one incident, one rewind: never overlapping rewinds
    s.fallEndsAt = this.now + (santa ? RUSH.santa.knockS : RUSH.rewind.fallS);
    s.incidentAt = this.now;
    s.knocked = santa; s.flipped = false;
    if (santa) s.santaHits++; else s.falls++;
    b.vx = 0; b.vz = 0;
    s.kart.vx = 0; s.kart.vz = 0;
    this.events.push(santa ? { kind: 'santa', id: b.id } : { kind: 'fall', id: b.id });
  }

  /**
   * Heavy impacts (Phase 02: Santa's sleigh, big hazards) use this too: the kart goes back to where it safely was
   * about five seconds ago, or to its last checkpoint when there is no such sample. Only this kart is moved.
   */
  rewind(b: RushBody, s: RushState): void {
    const want = (s.incidentAt > 0 ? s.incidentAt : this.now) - RUSH.rewind.backS;
    s.incidentAt = 0;
    let pick: Sample | undefined;
    for (let i = s.hist.length - 1; i >= 0; i--) if (s.hist[i].t <= want) { pick = s.hist[i]; break; }
    let fallback = false;
    if (!pick) {
      fallback = true;
      if (s.cp >= 0) {
        const g = this.track.checkpoints[s.cp];
        const at = sampleAt(this.track, g.s + 2);
        pick = { t: this.now, x: at.x, z: at.z, h: at.yaw, s: at.s, cp: s.cp };
      } else {
        const g = this.track.grid.find((x) => x.index === b.spawn) ?? this.track.grid[0];
        pick = { t: this.now, x: g.x, z: g.z, h: g.yaw, s: projectOnTrack(this.track, g.x, g.z).s, cp: -1 };
      }
    }
    // Later samples are dropped: the next rewind (if any) reaches back past this one, not to the drop.
    s.hist = s.hist.filter((h) => h.t <= pick!.t);
    // owner 16 Dec 2026: "respawn the player to a safe place": never onto thin ice, a gap or its run-up, the coaster
    // or a prop, and facing down the road near its middle
    const spot = this.safeSpot(pick.s, projectOnTrack(this.track, pick.x, pick.z, s.kart.hint, 200).lat);
    pick = { ...pick, x: spot.x, z: spot.z, h: spot.h, s: spot.s };
    b.x = pick.x; b.z = pick.z; b.yaw = pick.h; b.vx = 0; b.vz = 0;
    s.kart = { ...newKart(pick.x, pick.z, pick.h), boostCd: s.kart.boostCd, hint: projectOnTrack(this.track, pick.x, pick.z, s.kart.hint, 200).i };
    s.s = pick.s; s.cp = Math.min(s.cp, pick.cp);
    s.fallEndsAt = 0;
    s.knocked = false; s.flipped = false; s.sunk = -1;
    s.protectUntil = this.now + RUSH.rewind.protectS;
    s.rewinds++;
    this.events.push({ kind: 'rewind', id: b.id, fallback });
  }

  /** Is distance s along the course a bad place to put a kart back (thin ice, a gap or its run-up, the coaster)? */
  unsafeAt(sNow: number): boolean {
    const t = this.track, R = RUSH.rewind;
    for (const z of t.ice) if (sNow > z.s0 - R.iceClear && sNow < z.s1 + R.iceClear) return true;
    for (const g of t.gaps) if (sNow > g.s0 - (g.ramp ? R.rampRunup : R.iceClear) && sNow < g.s1 + R.iceClear) return true;
    if (t.coaster.to > t.coaster.from && sNow > t.coaster.from - 4 && sNow < t.coaster.to + 4) return true;
    return false;
  }

  /**
   * A safe place to put a kart back near (s, lat): stepping back along the course past any unsafe stretch, then a
   * lane well inside the road (nearer the middle where the edge is open) that no prop or moving obstacle is on,
   * facing down the road.
   */
  safeSpot(sAt: number, lat: number): { x: number; z: number; h: number; s: number; lat: number } {
    let sNow = Math.max(0, sAt);
    for (let k = 0; k < 200 && sNow > 0 && (this.unsafeAt(sNow) || this.unsafeAt(sNow + 1.5)); k++) sNow = Math.max(0, sNow - 2);
    const p = sampleAt(this.track, sNow);
    const inner = Math.max(0, p.half - RUSH.rewind.laneMargin);
    // decision 090: on a road with an open edge (the cliff road, the bridge) the kart goes back to the middle
    const want = Math.max(-inner, Math.min(inner, p.edge === 'open' ? 0 : lat));
    // clear of props, of where the moving obstacles will be over the next few seconds, and of water (decision 090:
    // "The rewind or respawn area should always be in the safe place ... or in any obstacles")
    const solids: { x: number; z: number; r: number }[] = [...this.track.props];
    for (let dt = 0; dt <= RUSH.rewind.obstacleLookS + 1e-6; dt += 0.5) solids.push(...solidsNear(this.hazardList, this.raceT() + dt, sNow, 14));
    const clear = (l: number) => {
      const x = p.x + p.lx * l, z = p.z + p.lz * l;
      if (waterAt(this.track.water, sNow, l)) return false;
      return solids.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + RUSH.kart.radius + 1);
    };
    const lanes = [want, 0, inner * 0.5, -inner * 0.5, inner, -inner];
    const l = lanes.find(clear) ?? want;
    return { x: p.x + p.lx * l, z: p.z + p.lz * l, h: p.yaw, s: sNow, lat: l };
  }

  /** The thin-ice patch at (s, lat), or -1. */
  iceZoneAt(sNow: number, lat: number): number {
    const z = this.track.ice;
    for (let i = 0; i < z.length; i++) if (sNow >= z[i].s0 && sNow <= z[i].s1 && lat >= z[i].lat0 && lat <= z[i].lat1) return i;
    return -1;
  }

  /** How much of patch zi has fallen in (0..1 of its length, from the near end), or -1 while it is whole. */
  iceFront(zi: number): number {
    const z = this.ice[zi];
    if (!z || !z.first || (z.openUntil && z.openUntil <= this.now)) return -1;
    if (!z.collapseAt) return z.front;
    return z.front0 + (1 - z.front0) * Math.max(0, Math.min(1, (this.now - z.collapseAt) / RUSH.thinIce.collapseS));
  }

  /** Whether the ice at distance s on patch zi has fallen in. */
  iceFallen(zi: number, sNow: number): boolean {
    const f = this.iceFront(zi), z = this.track.ice[zi];
    return f > 0 && sNow <= z.s0 + (z.s1 - z.s0) * f;
  }

  /**
   * Thin ice (RUSH.thinIce, owner 15 Dec 2026 7:03 PM): the first kart onto a patch cracks it as it crosses and the
   * ice falls in `trailM` behind it, so nobody can follow; once it is across, the rest falls in. Every kart on the
   * fallen part sinks. The open water freezes over `openS` later.
   */
  private thinIce(bodies: RushBody[]): void {
    const T = RUSH.thinIce;
    if (this.ice.length !== this.track.ice.length) this.ice = this.track.ice.map(freshIce);
    this.ice.forEach((z, i) => {
      const zone = this.track.ice[i], len = zone.s1 - zone.s0;
      if (z.openUntil && z.openUntil <= this.now) { Object.assign(z, freshIce()); this.events.push({ kind: 'iceFreeze', id: 'ICE', z: i }); return; }
      if (!z.first) {
        // the first kart onto the patch (a Float hovers over it and does not count)
        let lead: RushBody | undefined, ls = -1;
        for (const b of bodies) {
          const s = this.state.get(b.id);
          if (!s || b.status !== 'active' || s.fallEndsAt > 0) continue;
          if (this.iceZoneAt(s.s, s.lat) === i && s.s > ls) { lead = b; ls = s.s; }
        }
        if (!lead) return;
        z.first = lead.id; z.since = this.now; z.crack = 0; z.front = 0;
        this.events.push({ kind: 'iceCrack', id: lead.id, z: i });
      } else if (!z.collapseAt) {
        const st = this.state.get(z.first);
        const lead = bodies.find((b) => b.id === z.first);
        const gone = !st || !lead || lead.status !== 'active' || st.fallEndsAt > 0;
        const across = !gone && (st!.s > zone.s1 || this.iceZoneAt(st!.s, st!.lat) !== i);
        if (!gone && !across) {
          z.crack = Math.max(z.crack, Math.min(1, (st!.s - zone.s0) / len));
          z.front = Math.max(z.front, Math.min(1, (st!.s - T.trailM - zone.s0) / len));
        }
        if (gone || across || this.now - z.since > T.holdS) {
          z.crack = 1; z.front0 = z.front;
          z.collapseAt = this.now;
          z.openUntil = this.now + T.collapseS + T.openS;
          this.events.push({ kind: 'iceBreak', id: 'ICE', z: i });
        }
      }
      // the fallen part swallows every kart on it (the first kart stays ahead of it)
      for (const b of bodies) {
        const s = this.state.get(b.id);
        if (!s || b.status !== 'active' || s.fallEndsAt > 0) continue;
        if (this.iceZoneAt(s.s, s.lat) === i && this.iceFallen(i, s.s)) this.sink(b, s, i);
      }
    });
  }

  /** Through the ice: no control, the kart sinks and floats frozen, then thaws beside the hole (no rewind). */
  private sink(b: RushBody, s: RushState, zi: number): void {
    if (s.fallEndsAt > 0 || b.status !== 'active') return;
    s.fallEndsAt = this.now + RUSH.thinIce.sinkS + RUSH.thinIce.frozenS;
    s.sunk = zi; s.dunks++;
    s.knocked = false; s.flipped = false;
    b.vx = 0; b.vz = 0; s.kart.vx = 0; s.kart.vz = 0;
    this.events.push({ kind: 'sink', id: b.id, z: zi });
  }

  /** Thawed: the kart climbs out onto the solid snow beside the hole, at the same point of the course, facing on. */
  private thaw(b: RushBody, s: RushState): void {
    const z = this.track.ice[s.sunk];
    const at = sampleAt(this.track, Math.max(z.s0, Math.min(z.s1, s.s)));
    const m = RUSH.kart.radius + 0.6;
    const right = at.half - z.lat1, left = z.lat0 + at.half;
    const lat = right >= left ? Math.min(at.half - m, z.lat1 + Math.max(m, right / 2)) : Math.max(-at.half + m, z.lat0 - Math.max(m, left / 2));
    b.x = at.x + at.lx * lat; b.z = at.z + at.lz * lat; b.yaw = at.yaw; b.vx = 0; b.vz = 0;
    s.kart = { ...newKart(b.x, b.z, at.yaw), boostCd: s.kart.boostCd, hint: projectOnTrack(this.track, b.x, b.z, s.kart.hint, 45).i };
    s.s = at.s; s.lat = lat;
    s.fallEndsAt = 0; s.sunk = -1;
    s.protectUntil = this.now + RUSH.rewind.protectS;
    this.events.push({ kind: 'thaw', id: b.id });
  }

  /**
   * Kart-to-kart contact (owner: controlled overlap detection, no rigid bodies). Overlapping karts are pushed apart
   * (karts the room simulates; a browser keeps its own kart clear of the others it draws). A real hit (closing speed
   * over bump.minImpact) bumps the kart that was hit, or both in a head-on: a sideways nudge, bump.slowS slower,
   * a wobble, control kept. Pair and self cooldowns stop repeated-contact exploits; two karts stuck together go ghost.
   */
  contacts(karts: RoundPlayer[], now: number): { a: string; b: string }[] {
    const B = RUSH.bump, R2 = RUSH.kart.radius * 2;
    const out: { a: string; b: string }[] = [];
    // parked finishers (park()) are never pushed or bumped
    const live = (karts as RushBody[]).filter((p) => { const s = this.state.get(p.id); return s && s.fallEndsAt === 0 && s.protectUntil <= now && s.ghostUntil <= now && !(this.phase === 'active' && p.status === 'finished'); });
    const touching = new Set<string>();
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const dx = b.x - a.x, dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= R2 * R2) continue;
      const d = Math.sqrt(d2) || 1e-6;
      const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
      const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      touching.add(key);
      let pr = this.pairs.get(key);
      if (!pr) { pr = { since: now, lastBump: -Infinity }; this.pairs.set(key, pr); }
      // separation: the room moves only karts it simulates; half each, or all of it when the other is a browser's
      const push = R2 - d;
      const aSim = !a.clientAuth, bSim = !b.clientAuth;
      const share = aSim && bSim ? 0.5 : 1;
      if (aSim) { a.x -= nx * push * share; a.z -= nz * push * share; }
      if (bSim) { b.x += nx * push * share; b.z += nz * push * share; }
      // stuck together too long: both go ghost for a moment (nobody can pin or block another kart)
      if (now - pr.since > B.stuckS) {
        for (const p of [a, b]) this.state.get(p.id)!.ghostUntil = now + B.ghostS;
        pr.since = now;
        continue;
      }
      const aIn = a.vx * nx + a.vz * nz; // a's speed toward b
      const bIn = -(b.vx * nx + b.vz * nz); // b's speed toward a
      if (aIn + bIn < B.minImpact || now - pr.lastBump < B.pairCooldownS) continue;
      pr.lastBump = now;
      const hitA = bIn > aIn - 1.5, hitB = aIn > bIn - 1.5; // the kart that was hit; both in a head-on
      // a hard hit at racing speed may roll the kart that was hit (RUSH.flip: a chance, like a real crash)
      const hard = aIn + bIn >= RUSH.flip.bumpImpact;
      if (hitB && this.bump(b, a, now, aIn + bIn) && !(hard && this.flipRoll(b, now))) out.push({ a: b.id, b: a.id });
      if (hitA && this.bump(a, b, now, aIn + bIn) && !(hard && this.flipRoll(a, now))) out.push({ a: a.id, b: b.id });
    }
    for (const [key, pr] of this.pairs) if (!touching.has(key)) { if (now - pr.lastBump > B.pairCooldownS) this.pairs.delete(key); else pr.since = Infinity; }
    for (const pr of this.pairs.values()) if (pr.since === Infinity) pr.since = now;
    return out;
  }

  /** A hard hit: the kart flips with RUSH.flip.bumpChance (seeded by the race and the moment, so it is fair and
   *  repeatable in tests). */
  private flipRoll(who: RushBody, now: number): boolean {
    if (this.phase !== 'active' || who.status !== 'active') return false;
    if (now - this.phaseStart < RUSH.flip.bumpGraceS) return false; // never in the opening scramble off the grid
    const r = rng((this.seed ^ hash(who.id) ^ Math.floor(now * 30)) >>> 0)();
    if (r >= RUSH.flip.bumpChance) return false;
    this.flip(who, this.state.get(who.id)!, 'bump');
    return true;
  }

  /** `who` was bumped by `by`. Simulated karts get the nudge here; a browser applies it to its kart from the event. */
  private bump(who: RushBody, by: RushBody, now: number, closing: number = RUSH.bump.minImpact): boolean {
    const s = this.state.get(who.id)!;
    if (now - s.bumpedAt < RUSH.bump.selfCooldownS) return false;
    s.bumpedAt = now;
    s.bumps++;
    const rx = Math.cos(who.yaw), rz = -Math.sin(who.yaw);
    const side = Math.sign((who.x - by.x) * rx + (who.z - by.z) * rz) || 1;
    // decision 086 (owner: "fix more the physics ... bumping cars"): the shove follows the line between the two karts
    // and grows with how hard they met, like a real knock; the hitter loses some of its speed into the other kart
    const d = Math.hypot(who.x - by.x, who.z - by.z) || 1;
    const nx = (who.x - by.x) / d, nz = (who.z - by.z) / d;
    const imp = Math.max(RUSH.bump.nudge * 0.6, Math.min(RUSH.bump.maxShove, closing * RUSH.bump.shoveShare));
    if (!who.clientAuth) {
      s.kart.bumpLeft = RUSH.bump.slowS;
      s.kart.vx += nx * imp; s.kart.vz += nz * imp;
      s.kart.h += side * RUSH.bump.yawKick * Math.min(1, imp / RUSH.bump.maxShove);
      who.vx = s.kart.vx; who.vz = s.kart.vz;
    }
    const bs = this.state.get(by.id);
    if (bs && !by.clientAuth) { bs.kart.vx -= nx * imp * RUSH.bump.hitterLoss; bs.kart.vz -= nz * imp * RUSH.bump.hitterLoss; by.vx = bs.kart.vx; by.vz = bs.kart.vz; }
    this.events.push({ kind: 'bump', id: who.id, by: by.id, side, nx: Math.round(nx * 100) / 100, nz: Math.round(nz * 100) / 100, imp: Math.round(imp * 10) / 10 });
    return true;
  }

  tick(now: number, players: RoundPlayer[]): RoundEvents {
    this.now = now;
    const ev: RoundEvents = { spotted: [], finished: [] };
    const bodies = players as RushBody[];
    // falls end in a rewind (lobby practice too)
    for (const b of bodies) {
      const s = this.state.get(b.id);
      if (s && s.fallEndsAt > 0 && now >= s.fallEndsAt) { if (s.sunk >= 0) this.thaw(b, s); else this.rewind(b, s); }
    }
    if (this.phase === 'active') {
      this.thinIce(bodies);
      this.hazards(bodies);
      this.runSanta(bodies);
      this.runItems(bodies);
      // Everyone still connected has finished: the race ends now (owner: all finished, or the two-minute timer).
      const racing = bodies.filter((b) => b.status === 'active' && !(b as { away?: boolean }).away);
      if (bodies.length && racing.length === 0) this.phaseEnd = now;
    }
    if (this.phase === 'lobby' || now < this.phaseEnd) return ev;
    switch (this.phase) {
      case 'briefing': this.setPhase('countdown', ROUND.countdownS); break;
      case 'countdown': this.setPhase('active', this.raceS); this.goTime = now; break;
      case 'active':
        this.lastResults = this.results(bodies);
        ev.results = this.lastResults;
        this.setPhase('results', this.resultsS);
        break;
      case 'results': this.setPhase('lobby', Infinity); break;
    }
    ev.phase = this.phase;
    return ev;
  }

  /** Owner's ranking: finish order, then checkpoints passed, then distance along the course. */
  results(players: RushBody[]): Placing[] {
    const span = this.track.finishS - this.track.startS;
    const rows = players.map((p) => ({ p, s: this.ensure(p) }));
    const finishedAt = new Map(this.finishers.map((id, i) => [id, i]));
    rows.sort((x, y) => {
      const fx = finishedAt.get(x.p.id), fy = finishedAt.get(y.p.id);
      if (fx !== undefined || fy !== undefined) return (fx ?? Infinity) - (fy ?? Infinity);
      return y.s.cp - x.s.cp || y.s.s - x.s.s || x.p.joinOrder - y.p.joinOrder;
    });
    return rows.map(({ p, s }, i) => ({
      id: p.id, place: i + 1, status: finishedAt.has(p.id) ? 'finished' : 'active', finishTime: finishedAt.has(p.id) ? s.finishTime : -1,
      progress: r3(Math.max(0, Math.min(1, (s.s - this.track.startS) / span))), qualified: false,
      checkpoints: Math.max(0, s.cp), falls: s.falls, bumps: s.bumps, gifts: s.items, rewinds: s.rewinds, flips: s.flips,
    }));
  }

  remaining(): number { return Math.max(0, this.phaseEnd - this.now); }

  drainEvents(): RushEvent[] { const e = this.events; this.events = []; return e; }

  publicState(): RushPublic {
    const span = this.track.finishS - this.track.startS;
    const cp: Record<string, number> = {}, prog: Record<string, number> = {};
    const falls: string[] = [], ghost: string[] = [], spin: string[] = [], flip: string[] = [], sunk: string[] = [];
    const inv: Record<string, RushItem> = {}, fx: Record<string, string> = {};
    const t = this.now;
    for (const [id, s] of this.state) {
      cp[id] = s.cp;
      prog[id] = Math.round(Math.max(0, Math.min(1, (s.s - this.track.startS) / span)) * 1000) / 1000;
      if (s.fallEndsAt > 0) (s.sunk >= 0 ? sunk : s.knocked ? spin : s.flipped ? flip : falls).push(id);
      if (s.protectUntil > t || s.ghostUntil > t) ghost.push(id);
      if (s.item) inv[id] = s.item;
      const f = (s.turboUntil > t ? 'T' : '') + (s.frostUntil > t ? 'R' : '');
      if (f) fx[id] = f;
    }
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const sa = this.santa;
    return {
      cp, prog, fin: [...this.finishers], falls, ghost, gates: this.track.checkpoints.length - 1, spin, flip, sunk,
      ice: this.ice.map((z, i) => (z.collapseAt ? 2 + Math.max(0, this.iceFront(i)) : z.first ? Math.min(0.99, z.crack) : 0)).map((v) => Math.round(v * 100) / 100),
      boxes: [...this.boxes].sort((a, b) => a - b), inv, fx,
      frost: this.frost.map((f) => ({ x: r1(f.x), z: r1(f.z), o: f.o })),
      ...(this.blocks.length ? { blocks: this.blocks.map((b) => ({ x: r1(b.x), z: r1(b.z), h: Math.round(b.h * 100) / 100, o: b.o })) } : {}),
      santa: { st: sa.st, z: sa.z, lane: sa.lane, s: r1(sa.s), at: Math.round((sa.at - this.goTime) * 100) / 100, dir: sa.dir },
    };
  }

  // ------------------------------------------------------------------ Phase 02: hazards, Santa, power-ups
  /** Racing karts that can be hit right now (not falling, not in rewind protection, not finished). */
  private hittable(bodies: RushBody[]): { b: RushBody; s: RushState }[] {
    const out: { b: RushBody; s: RushState }[] = [];
    for (const b of bodies) {
      if (b.status !== 'active') continue;
      const s = this.state.get(b.id);
      if (!s || s.fallEndsAt > 0 || s.protectUntil > this.now) continue;
      out.push({ b, s });
    }
    return out;
  }

  /** A minor hit on a kart (obstacle, hazard): never a rewind. The room applies it to the karts it simulates;
   *  a browser applies it to its own kart from the event. */
  private minorHit(b: RushBody, s: RushState, by: string, fx: 'bump' | 'wobble', nx: number, nz: number): void {
    const H = RUSH.hazards;
    if (!b.clientAuth) {
      const k = s.kart;
      if (fx === 'bump') { k.bumpLeft = H.slowS; k.vx += nx * H.nudge; k.vz += nz * H.nudge; }
      else k.wobbleLeft = H.wobbleS;
      b.vx = k.vx; b.vz = k.vz;
    }
    s.bumps++;
    this.events.push({ kind: 'hit', id: b.id, by, fx, nx: Math.round(nx * 100) / 100, nz: Math.round(nz * 100) / 100 });
  }

  /** Moving obstacles and scripted hazards against every racing kart (per-obstacle cooldown). */
  private hazards(bodies: RushBody[]): void {
    const t = this.raceT();
    const near = this.hittable(bodies);
    if (!near.length) return;
    for (const o of this.hazardList) {
      let now: ReturnType<typeof obstacleAt> | null = null;
      for (const { b, s } of near) {
        if (Math.abs(s.s - o.s) > 8) continue;
        now ??= obstacleAt(o, t);
        if (!now.out) break;
        const h = obstacleHit(now, b.x, b.z);
        if (!h) continue;
        const last = s.obHit.get(o.id) ?? -Infinity;
        if (this.now - last < RUSH.hazards.repeatS) continue;
        s.obHit.set(o.id, this.now);
        this.minorHit(b, s, o.id, o.effect, h.nx, h.nz);
      }
    }
    // decision 096: a rival that runs into a Reindeer Roadblock is knocked aside (its owner just drives round it)
    for (const bl of this.blocks) {
      const n = { id: bl.id, out: true, warn: false, circles: blockCircles(bl), a: 0 };
      for (const { b, s } of near) {
        if (b.id === bl.o || Math.abs(s.s - bl.s) > 6) continue;
        const h = obstacleHit(n, b.x, b.z);
        if (!h) continue;
        if (this.now - (s.obHit.get(bl.id) ?? -Infinity) < RUSH.hazards.repeatS) continue;
        s.obHit.set(bl.id, this.now);
        const os = this.state.get(bl.o);
        if (os) os.blockHits++;
        this.minorHit(b, s, 'REINDEER', 'bump', h.nx, h.nz);
      }
    }
  }

  /**
   * Santa's Reindeer Pursuit: wait beside the zone ahead of the most karts, then warn (lane flashes, bells: warnS),
   * charge along that lane against the race, turn on the road, warn and charge back with the race on the busiest
   * lane, rest parked on the road, repeat (decision 077: back and forth, never hovering over the karts).
   * Fair by rule: one lane of three, a clear warning, and no kart hit twice within repeatS.
   */
  private runSanta(bodies: RushBody[]): void {
    const S = RUSH.santa, Z = this.track.santaZones, sa = this.santa;
    if (!Z.length) return;
    const zone = Z[sa.z];
    const el = this.now - sa.at;
    const go = (st: RushSanta['st']) => { sa.st = st; sa.at = this.now; };
    // the next rush: the zone with the most karts coming up to it (karts recently hit or rewound do not count)
    const start = (): boolean => {
      let best = -1, bestN = 0;
      Z.forEach((z, i) => {
        let n = 0;
        for (const b of bodies) {
          const st = this.state.get(b.id);
          if (b.status === 'active' && st && st.fallEndsAt === 0 && st.santaSafeUntil <= this.now && st.s > z.s0 - S.triggerAheadM && st.s < z.s1 - 12) n++;
        }
        if (n > bestN) { bestN = n; best = i; }
      });
      if (best < 0) return false;
      sa.z = best;
      const zz = Z[best];
      sa.lane = this.santaLane(bodies, zz);
      sa.s = zz.s1; sa.prevS = zz.s1; sa.dir = 1; sa.passes = 0;
      go('warn');
      this.events.push({ kind: 'santaWarn', id: 'SANTA', z: sa.z, lane: sa.lane });
      return true;
    };
    switch (sa.st) {
      case 'idle': start(); break;
      case 'warn': if (el >= S.warnS) { go('charge'); sa.prevS = sa.s; } break;
      case 'charge': {
        // dir 1: from the zone's end back toward its start (against the race); dir -1: with the race, from behind
        sa.prevS = sa.s;
        sa.s = sa.dir === 1 ? Math.max(zone.s0, zone.s1 - S.chargeSpeed * el) : Math.min(zone.s1, zone.s0 + S.chargeSpeed * el);
        this.santaHits(bodies, Math.min(sa.s, sa.prevS) - S.hitHalfLength, Math.max(sa.s, sa.prevS) + S.hitHalfLength);
        if (sa.dir === 1 ? sa.s <= zone.s0 : sa.s >= zone.s1) { sa.passes++; go(sa.passes >= S.passes ? 'rest' : 'turn'); }
        break;
      }
      case 'turn':
        // the sleigh swings round on the road (a blocker while it does), then warns again on the busiest lane
        this.santaHits(bodies, sa.s - S.hitHalfLength, sa.s + S.hitHalfLength);
        if (el >= S.turnS) {
          sa.lane = this.santaLane(bodies, zone);
          sa.dir = sa.dir === 1 ? -1 : 1;
          go('warn');
          this.events.push({ kind: 'santaWarn', id: 'SANTA', z: sa.z, lane: sa.lane });
        }
        break;
      case 'rest':
        // owner, 16 Dec 2026 6:55 PM: "after charging and rushing on players, retain santa's last stop position as a
        // blocker on the track". He stays parked where the last charge stopped (a blocking obstacle) and only leaves
        // that spot to warn and charge again, once restS has passed and karts come up to a zone.
        this.santaHits(bodies, sa.s - S.hitHalfLength, sa.s + S.hitHalfLength);
        if (el >= S.restS) start();
        break;
    }
  }

  /** The lane for Santa's next rush: the one most karts in and before the zone use (ties: seeded). */
  private santaLane(bodies: RushBody[], zz: { s0: number; s1: number }): number {
    const S = RUSH.santa;
    const count = this.track.santaLanes.map(() => 0);
    for (const b of bodies) {
      const st = this.state.get(b.id);
      if (!st || b.status !== 'active' || st.s < zz.s0 - S.triggerAheadM || st.s > zz.s1) continue;
      count[this.track.santaLanes.indexOf(this.nearestLane(st.lat))]++;
    }
    const top = Math.max(...count);
    const picks = this.track.santaLanes.filter((_, i) => count[i] === top);
    return picks[Math.floor(this.rand() * picks.length) % picks.length];
  }

  /** Santa's sleigh hits karts in his lane between lo and hi. */
  private santaHits(bodies: RushBody[], lo: number, hi: number): void {
    const S = RUSH.santa, sa = this.santa;
    for (const { b, s } of this.hittable(bodies)) {
      if (s.s < lo || s.s > hi || Math.abs(s.lat - sa.lane) > S.hitHalfWidth || s.santaSafeUntil > this.now) continue;
      s.santaSafeUntil = this.now + S.repeatS;
      this.fall(b, s, true);
    }
  }

  private nearestLane(lat: number): number {
    let best = this.track.santaLanes[0];
    for (const l of this.track.santaLanes) if (Math.abs(l - lat) < Math.abs(best - lat)) best = l;
    return best;
  }

  /** Gift boxes (pickup, respawn), Icicle Path patches running out. */
  private runItems(bodies: RushBody[]): void {
    const I = RUSH.items, t = this.now;
    // boxes come back respawnS after one is taken, on a free spawn (never the same one straight away)
    while (this.boxQueue.length && this.boxQueue[0] <= t && this.boxes.size < I.maxBoxes) {
      this.boxQueue.shift();
      // the free spawn with the most karts coming up to it (boxes stay in front of the racers, not behind them)
      let best = -1, bestN = -1;
      for (const sp of this.track.boxSpawns) {
        if (this.boxes.has(sp.id) || sp.id === this.lastTaken) continue;
        let n = 0;
        for (const st of this.state.values()) if (st.s < sp.s - 15 && st.s > sp.s - 160) n++;
        if (n > bestN) { bestN = n; best = sp.id; }
      }
      if (best >= 0) this.boxes.add(best);
    }
    for (const b of bodies) {
      if (b.status !== 'active') continue;
      const s = this.state.get(b.id);
      if (!s || s.fallEndsAt > 0) continue;
      // Frost Trail: a patch behind the kart every dropEveryS
      if (s.frostUntil > t && t >= s.nextFrostAt) {
        s.nextFrostAt = t + I.frost.dropEveryS;
        const bx = b.x + Math.sin(b.yaw) * 1.6, bz = b.z + Math.cos(b.yaw) * 1.6;
        this.frost.push({ x: bx, z: bz, o: b.id, until: t + I.frost.patchLifeS });
      }
      if (s.item) continue;
      for (const id of this.boxes) {
        const sp = this.track.boxSpawns[id];
        if (Math.abs(sp.s - s.s) > 6 || Math.hypot(sp.x - b.x, sp.z - b.z) > I.pickupR) continue;
        if (!this.clearLine(b.x, b.z, sp.x, sp.z)) continue; // no pickup through an obstacle
        this.boxes.delete(id);
        this.lastTaken = id;
        this.boxQueue.push(t + I.respawnS);
        s.item = RUSH_BOX_ITEMS[Math.floor(this.rand() * RUSH_BOX_ITEMS.length) % RUSH_BOX_ITEMS.length];
        s.items++;
        s.botUseAt = t + I.botUseMinS + (I.botUseMaxS - I.botUseMinS) * this.rand();
        this.events.push({ kind: 'item', id: b.id, item: s.item });
        break;
      }
    }
    if (this.frost.length) this.frost = this.frost.filter((f) => f.until > t);
    if (this.blocks.length) this.blocks = this.blocks.filter((b) => b.until > t);
  }
  private lastTaken = -1;

  /** Nothing solid (a prop or an obstacle that is out) between two points. */
  private clearLine(ax: number, az: number, bx: number, bz: number): boolean {
    const solids = [...this.track.props, ...solidsNear(this.hazardList, this.raceT(), projectOnTrack(this.track, bx, bz).s, 12)];
    const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1e-9;
    for (const c of solids) {
      const u = Math.max(0, Math.min(1, ((c.x - ax) * ex + (c.z - az) * ez) / l2));
      if (Math.hypot(ax + ex * u - c.x, az + ez * u - c.z) < c.r) return false;
    }
    return true;
  }

  /** F: use the power-up held (server-validated: one held, only while racing, never twice). */
  useItem(b: RushBody, s: RushState): void {
    const it = s.item;
    if (!it || this.phase !== 'active' || b.status !== 'active' || s.fallEndsAt > 0) return;
    s.item = null;
    const I = RUSH.items, t = this.now, k = s.kart;
    switch (it) {
      case 'turbo': s.turboUntil = t + I.turbo.durationS; if (!b.clientAuth) k.turboLeft = I.turbo.durationS; break;
      case 'reindeer': this.placeBlock(b, s); break;
      case 'frost': s.frostUntil = t + I.frost.durationS; s.nextFrostAt = t; break;
    }
    this.events.push({ kind: 'use', id: b.id, item: it });
  }

  /** Decision 096: a Reindeer Roadblock behind the kart, across the road, kept inside the barriers (never over an
   *  edge, a gap or open water: then it stands at the nearest solid road behind). */
  private placeBlock(b: RushBody, s: RushState): void {
    const B = RUSH.items.block, T = this.track;
    let at = Math.max(T.startS, s.s - B.behindM);
    for (let tries = 0; tries < 8 && (zoneAt(T.gaps, at, s.lat) || zoneAt(T.ice, at, s.lat) || onCoaster(T, at)); tries++) at -= 4;
    const p = sampleAt(T, at), room = Math.max(0, p.half - B.edgeM);
    const lat = Math.max(-room, Math.min(room, s.lat));
    this.blocks.push({ id: `BLOCK_${++this.blockSeq}`, s: at, x: p.x + p.lx * lat, z: p.z + p.lz * lat, h: p.yaw, o: b.id, until: this.now + B.durationS });
    if (this.blocks.length > B.max) this.blocks.shift();
  }


  // ------------------------------------------------------------------ bots
  /**
   * A bot's controls this step: steer at a point ahead on its own lane (narrower lanes over open edges), ease off for
   * sharp corners and on ice, boost on straights, reverse out when stuck. Same controller and rules as people.
   */
  botInput(p: RoundPlayer): { mx: number; mz: number; k: number } {
    const b = p as RushBody;
    const s = this.ensure(b);
    if (this.phase === 'countdown' || this.phase === 'briefing' || this.phase === 'results' || !this.canMove(b)) return { mx: 0, mz: 0, k: 0 };
    if (this.phase === 'lobby') return { mx: 0, mz: 0, k: 0 }; // bots wait on the grid in the lobby
    if (b.status === 'finished') return { mx: 0, mz: 0, k: 0 }; // parked past the line (park())
    const k = s.kart;
    const speed = Math.hypot(k.vx, k.vz);
    const B = RUSH.bots;
    // stuck (against a wall or another kart): back off for a moment
    if (speed < 1) { if (s.stuckSince < 0) s.stuckSince = this.now; } else s.stuckSince = -1;
    if (s.stuckSince >= 0 && this.now - s.stuckSince > 1.6) { s.reverseUntil = this.now + 0.9; s.stuckSince = -1; }
    const here = this.track.samples[Math.max(0, k.hint)];
    const look = B.lookM + speed * B.lookS;
    const ahead = sampleAt(this.track, s.s + look);
    s.laneDrift += 0.0035;
    const laneShare = ahead.edge === 'open' || here.edge === 'open' ? 0.18 : 0.55;
    const lane = Math.max(-1, Math.min(1, s.lane * 0.8 + Math.sin(s.laneDrift) * 0.35)) * laneShare;
    let latT = lane * ahead.half;
    // steer round a prop (tree, stall, snowman) on the way: pass it on the side the lane is already on
    // a gift box close to its line: go and get it (no item held)
    if (!s.item) for (const id of this.boxes) {
      const sp = this.track.boxSpawns[id];
      if (sp.s > s.s + 4 && sp.s < s.s + look + 10 && Math.abs(sp.lat - latT) < 4.5) { latT = sp.lat; break; }
    }
    // thin ice another kart is crossing (it will collapse behind it), or collapsing / open: keep to the snow beside it (before the
    // prop check below, so the line it picks still steers round the lake's props)
    {
      // only the next patch on the way decides (the patches alternate sides of the lake)
      const i = this.track.ice.findIndex((z) => s.s <= z.s1);
      const z = this.track.ice[i], ic = this.ice[i];
      const onIt = z && s.s > z.s0 - 1 && s.lat >= z.lat0 && s.lat <= z.lat1; // a late swerve on the slippery ice only ends in the barrier
      if (z && ic && (ic.collapseAt || (ic.first && ic.first !== b.id)) && s.s + look + 8 >= z.s0 && !onIt && latT >= z.lat0 - 1.6 && latT <= z.lat1 + 1.6) {
        // the widest clear lane on the snow beside it, between the patch, the lake's props and the barrier
        const right = ahead.half - z.lat1, left = z.lat0 + ahead.half, sgn = right >= left ? 1 : -1;
        const edges: [number, number][] = [];
        for (const pr of this.propsOnCourse) if (pr.s > s.s && pr.s < z.s1 + 4) edges.push([sgn * pr.lat - pr.r - RUSH.kart.radius - 0.4, sgn * pr.lat + pr.r + RUSH.kart.radius + 0.4]);
        edges.sort((a, c) => a[0] - c[0]);
        let from = sgn > 0 ? z.lat1 + 0.8 : -z.lat0 + 0.8, best = { w: -1, mid: from };
        for (const [lo, hi] of [...edges, [ahead.half - 1, 1e9] as [number, number]]) {
          if (hi < from) continue;
          if (lo - from > best.w) best = { w: lo - from, mid: (from + Math.min(lo, ahead.half - 1)) / 2 };
          from = Math.max(from, hi);
        }
        latT = sgn * best.mid;
        // decision 077: when the next patch lies on the other side of the lake soon after this one, keep close to
        // this patch's edge, so the move across to the next safe side is short
        const nz = this.track.ice[i + 1];
        if (nz && nz.s0 - z.s1 < 40 && s.s > z.s0 + (z.s1 - z.s0) * 0.4) {
          const nsgn = ahead.half - nz.lat1 >= nz.lat0 + ahead.half ? 1 : -1;
          if (nsgn !== sgn) latT = sgn * ((sgn > 0 ? z.lat1 : -z.lat0) + 2.6);
        }
      }
    }
    // and round the moving obstacles that are out right now, as they are now
    const t = this.raceT();
    const avoid = [...this.propsOnCourse];
    for (const o of this.hazardList) {
      if (o.s < s.s - 2 || o.s > s.s + look + 14) continue;
      for (const c of obstacleAt(o, t).circles) { const q = projectOnTrack(this.track, c.x, c.z, k.hint, 30); avoid.push({ s: q.s, lat: q.lat, r: c.r }); }
    }
    for (const bl of this.blocks) {
      if (bl.s < s.s - 2 || bl.s > s.s + look + 14) continue;
      const q = projectOnTrack(this.track, bl.x, bl.z, k.hint, 30);
      avoid.push({ s: q.s, lat: q.lat, r: RUSH.items.block.spanM + RUSH.items.block.r });
    }
    for (const pr of avoid) {
      if (pr.s < s.s - 2 || pr.s > s.s + look + 14) continue;
      const clear = pr.r + RUSH.kart.radius + 1.4;
      // where the kart's line will be as it passes the prop (it is still sliding over from its lane to latT)
      const f = Math.max(0.35, Math.min(1, (pr.s - s.s) / look));
      const at = s.lat + (latT - s.lat) * f;
      if (Math.abs(at - pr.lat) >= clear) continue;
      const side = Math.sign(at - pr.lat) || (pr.lat <= 0 ? 1 : -1);
      latT = Math.max(-ahead.half + 1.2, Math.min(ahead.half - 1.2, s.lat + (pr.lat + side * clear - s.lat) / f));
    }
    let iceSqueeze = false;
    // decision 077: whatever the props asked for, never aim into broken or claimed thin ice ahead (a prop beside a
    // patch could push the line back onto it); stay on the snow side of the patch with a margin
    {
      const i = this.track.ice.findIndex((z) => s.s <= z.s1);
      const z = this.track.ice[i], ic = this.ice[i];
      const onIt = z && s.s > z.s0 - 1 && s.lat >= z.lat0 && s.lat <= z.lat1;
      if (z && ic && (ic.collapseAt || (ic.first && ic.first !== b.id)) && s.s + look + 8 >= z.s0 && !onIt && latT > z.lat0 - 1.4 && latT < z.lat1 + 1.4) {
        const right = ahead.half - z.lat1, left = z.lat0 + ahead.half;
        latT = right >= left ? Math.min(ahead.half - 1.2, z.lat1 + 1.4) : Math.max(-ahead.half + 1.2, z.lat0 - 1.4);
      }
      // a big sideways move to make before the patch starts: ease off so the kart can get across in time
      if (z && ic && (ic.collapseAt || (ic.first && ic.first !== b.id)) && !onIt && s.s < z.s0 && (s.lat > z.lat0 - 0.8 && s.lat < z.lat1 + 0.8)) iceSqueeze = Math.abs(latT - s.lat) > (z.s0 - s.s) * 0.3;
    }
    // gaps in the bridge deck: drive on the solid half (the ramp gap is cleared at speed)
    let rampAhead = false;
    for (const g of this.track.gaps) {
      if (g.s1 < s.s - 1 || g.s0 > s.s + look + 16) continue;
      if (g.ramp) { rampAhead = true; if (g.cliff) latT = Math.max(-2, Math.min(2, latT)); continue; }
      latT = g.lat0 >= 0 ? -1.9 : 1.9;
      break; // the nearest gap decides (the next one may be on the other side)
    }
    // Santa's warned lane: get out of it
    const sa = this.santa, zone = this.track.santaZones[sa.z];
    const parked = (sa.st === 'rest' || sa.st === 'turn') && s.s > sa.s - 35 && s.s < sa.s + RUSH.santa.hitHalfLength;
    if (zone && (parked || ((sa.st === 'warn' || sa.st === 'charge') && s.s > zone.s0 - RUSH.santa.triggerAheadM && s.s < zone.s1)) ) {
      if (Math.abs(latT - sa.lane) < RUSH.santa.hitHalfWidth + 1.4) latT = sa.lane + (sa.lane > 0 ? -5.4 : sa.lane < 0 ? 5.4 : (s.lane >= 0 ? 5.4 : -5.4));
    }
    const tx = ahead.x + ahead.lx * latT, tz = ahead.z + ahead.lz * latT;
    const want = Math.atan2(-(tx - b.x), -(tz - b.z));
    const diff = wrap(want - k.h);
    if (this.now < s.reverseUntil) return { mx: Math.sign(diff) || 1, mz: -1, k: 0 };
    const steer = Math.max(-1, Math.min(1, -diff * 2.4));
    const far = sampleAt(this.track, s.s + 22 + speed * 0.8);
    const bend = Math.abs(wrap(far.yaw - here.yaw));
    let throttle = s.skill;
    if (bend > 0.75 && speed > RUSH.kart.maxSpeed * 0.62) throttle = B.cornerThrottle;
    if (here.grip < 1 && bend > 0.5 && speed > RUSH.kart.maxSpeed * 0.55) throttle = Math.min(throttle, 0.3);
    if (here.grip < 1 && Math.abs(latT - s.lat) > 4 && speed > RUSH.kart.maxSpeed * 0.5) throttle = Math.min(throttle, 0.2); // changing lanes on the ice: ease off
    if (Math.abs(diff) > 0.9 && speed > 6) throttle = -0.4;
    if (iceSqueeze) throttle = Math.min(throttle, -0.2);
    if (rampAhead) throttle = 1;
    const boost = (bend < 0.25 && Math.abs(diff) < 0.12 && k.boostCd <= 0 && this.rand() < 0.04) || (rampAhead && k.boostCd <= 0 && speed < RUSH.surface.cliffJumpSpeed + 1.5);
    return { mx: steer, mz: throttle, k: (boost ? 2 : 0) | (this.botWantsItem(b, s) ? 4 : 0) };
  }

  /** When a bot uses its power-up: at the right moment for it, or after a while anyway. */
  private botWantsItem(b: RushBody, s: RushState): boolean {
    if (!s.item || this.now < s.botUseAt) return false;
    const late = this.now > s.botUseAt + 8;
    switch (s.item) {
      // a roadblock is worth dropping with a rival close behind
      case 'reindeer': return late || [...this.state.entries()].some(([id, o]) => id !== b.id && o.s < s.s - 3 && o.s > s.s - 30 && Math.abs(o.lat - s.lat) < 4);
      default: return true;
    }
  }
}

function hash(id: string): number { let h = 2166136261; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
