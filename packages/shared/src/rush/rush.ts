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
import { rng, shuffled, ROUND, type Phase, type Placing, type RoundEvents, type RoundPlayer, type Signal, type SignalSegment, type StartOptions } from '../round.ts';
import type { Mode } from '../tournament.ts';
import type { StageEngine } from '../engine.ts';
import { RUSH, RUSH_WALK_SCALE } from './config.ts';
import { constrainToRoad, newKart, sanitizeKartInput, stepKart, type KartState } from './kart.ts';
import { projectOnTrack, sampleAt, type Track } from './track.ts';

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
}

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
}

export type RushEvent =
  | { kind: 'bump'; id: string; by: string; side: number }
  | { kind: 'fall'; id: string }
  | { kind: 'rewind'; id: string; fallback: boolean }
  | { kind: 'checkpoint'; id: string; cp: number }
  | { kind: 'finish'; id: string; place: number; time: number };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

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

  /** Layout props along the course (distance, lane offset, radius), for the bots' steering. */
  private readonly propsOnCourse: { s: number; lat: number; r: number }[];

  constructor(readonly track: Track) {
    this.propsOnCourse = track.props.map((p) => { const q = projectOnTrack(track, p.x, p.z); return { s: q.s, lat: q.lat, r: p.r }; });
  }

  private setPhase(p: Phase, duration: number): void { this.phase = p; this.phaseStart = this.now; this.phaseEnd = this.now + duration; }

  /** Lobby and new arrivals: a kart for this player, at their own grid slot. */
  ensure(p: RushBody): RushState {
    let s = this.state.get(p.id);
    if (!s) {
      const r = rng((this.seed ^ hash(p.id)) >>> 0);
      s = {
        kart: newKart(p.x, p.z, p.yaw), cp: -1, s: 0, hist: [], lastSampleAt: -Infinity, fallEndsAt: 0, protectUntil: 0, ghostUntil: 0,
        boostUntil: 0, boostReadyAt: 0, bumpedAt: -Infinity, finishTime: -1, falls: 0, rewinds: 0, bumps: 0,
        lane: r() * 2 - 1, skill: RUSH.bots.skillMin + (RUSH.bots.skillMax - RUSH.bots.skillMin) * r(), laneDrift: r() * 6.28, stuckSince: -1, reverseUntil: 0,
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
    return this.phase === 'active' && (p.status === 'active' || p.status === 'finished');
  }

  /** The room's report check: the kart's top speed (with a boost when one is running) as a multiple of walking. */
  speedScale(p: RoundPlayer): number {
    const s = this.state.get(p.id);
    return RUSH_WALK_SCALE * (s && s.boostUntil > this.now ? RUSH.boost.speed : 1) * RUSH.reportSlack / 1.3;
  }

  /** Report flags: 2 = Left Shift (boost). The room's speed check follows the boost the browser starts. */
  applyFlags(p: RoundPlayer, flags: number): void {
    const s = this.state.get(p.id);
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
    const r = stepKart(k, sanitizeKartInput(input.mz, input.mx, (flags & 2) !== 0), dt, this.track);
    if (r.boosted) { s.boostUntil = this.now + RUSH.boost.durationS + 0.4; s.boostReadyAt = this.now + RUSH.boost.cooldownS - 0.3; }
    b.x = k.x; b.z = k.z; b.vx = k.vx; b.vz = k.vz; b.yaw = k.h;
    if (r.fell) this.fall(b, s);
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
        break;
      }
      next = gates[s.cp + 1];
    }
    this.record(b, s, lat, i);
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

  /** A fall: no control for fallS, then the rewind. Never reverses points or inventory. */
  private fall(b: RushBody, s: RushState): void {
    if (s.fallEndsAt > 0) return;
    s.fallEndsAt = this.now + RUSH.rewind.fallS;
    s.falls++;
    b.vx = 0; b.vz = 0;
    s.kart.vx = 0; s.kart.vz = 0;
    this.events.push({ kind: 'fall', id: b.id });
  }

  /**
   * Heavy impacts (Phase 02: Santa's sleigh, big hazards) use this too: the kart goes back to where it safely was
   * about five seconds ago, or to its last checkpoint when there is no such sample. Only this kart is moved.
   */
  rewind(b: RushBody, s: RushState): void {
    const want = this.now - RUSH.rewind.backS;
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
    b.x = pick.x; b.z = pick.z; b.yaw = pick.h; b.vx = 0; b.vz = 0;
    s.kart = { ...newKart(pick.x, pick.z, pick.h), boostCd: s.kart.boostCd, hint: projectOnTrack(this.track, pick.x, pick.z).i };
    s.s = pick.s; s.cp = Math.min(s.cp, pick.cp);
    s.fallEndsAt = 0;
    s.protectUntil = this.now + RUSH.rewind.protectS;
    s.rewinds++;
    this.events.push({ kind: 'rewind', id: b.id, fallback });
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
    const live = (karts as RushBody[]).filter((p) => { const s = this.state.get(p.id); return s && s.fallEndsAt === 0 && s.protectUntil <= now && s.ghostUntil <= now; });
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
      if (hitB && this.bump(b, a, now)) out.push({ a: b.id, b: a.id });
      if (hitA && this.bump(a, b, now)) out.push({ a: a.id, b: b.id });
    }
    for (const [key, pr] of this.pairs) if (!touching.has(key)) { if (now - pr.lastBump > B.pairCooldownS) this.pairs.delete(key); else pr.since = Infinity; }
    for (const pr of this.pairs.values()) if (pr.since === Infinity) pr.since = now;
    return out;
  }

  /** `who` was bumped by `by`. Simulated karts get the nudge here; a browser applies it to its kart from the event. */
  private bump(who: RushBody, by: RushBody, now: number): boolean {
    const s = this.state.get(who.id)!;
    if (now - s.bumpedAt < RUSH.bump.selfCooldownS) return false;
    s.bumpedAt = now;
    s.bumps++;
    const rx = Math.cos(who.yaw), rz = -Math.sin(who.yaw);
    const side = Math.sign((who.x - by.x) * rx + (who.z - by.z) * rz) || 1;
    if (!who.clientAuth) {
      s.kart.bumpLeft = RUSH.bump.slowS;
      s.kart.vx += rx * side * RUSH.bump.nudge; s.kart.vz += rz * side * RUSH.bump.nudge;
      who.vx = s.kart.vx; who.vz = s.kart.vz;
    }
    this.events.push({ kind: 'bump', id: who.id, by: by.id, side });
    return true;
  }

  tick(now: number, players: RoundPlayer[]): RoundEvents {
    this.now = now;
    const ev: RoundEvents = { spotted: [], finished: [] };
    const bodies = players as RushBody[];
    // falls end in a rewind (lobby practice too)
    for (const b of bodies) {
      const s = this.state.get(b.id);
      if (s && s.fallEndsAt > 0 && now >= s.fallEndsAt) this.rewind(b, s);
    }
    if (this.phase === 'active') {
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
      checkpoints: Math.max(0, s.cp), falls: s.falls, bumps: s.bumps,
    }));
  }

  remaining(): number { return Math.max(0, this.phaseEnd - this.now); }

  drainEvents(): RushEvent[] { const e = this.events; this.events = []; return e; }

  publicState(): RushPublic {
    const span = this.track.finishS - this.track.startS;
    const cp: Record<string, number> = {}, prog: Record<string, number> = {};
    const falls: string[] = [], ghost: string[] = [];
    for (const [id, s] of this.state) {
      cp[id] = s.cp;
      prog[id] = Math.round(Math.max(0, Math.min(1, (s.s - this.track.startS) / span)) * 1000) / 1000;
      if (s.fallEndsAt > 0) falls.push(id);
      if (s.protectUntil > this.now || s.ghostUntil > this.now) ghost.push(id);
    }
    return { cp, prog, fin: [...this.finishers], falls, ghost, gates: this.track.checkpoints.length - 1 };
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
    if (b.status === 'finished') return { mx: 0, mz: -1, k: 0 }; // roll to a stop past the line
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
    for (const pr of this.propsOnCourse) {
      if (pr.s < s.s - 2 || pr.s > s.s + look + 14) continue;
      const clear = pr.r + RUSH.kart.radius + 1.4;
      if (Math.abs(latT - pr.lat) >= clear) continue;
      const side = Math.sign(latT - pr.lat) || (pr.lat <= 0 ? 1 : -1);
      latT = Math.max(-ahead.half + 1.2, Math.min(ahead.half - 1.2, pr.lat + side * clear));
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
    if (Math.abs(diff) > 0.9 && speed > 6) throttle = -0.4;
    const boost = bend < 0.25 && Math.abs(diff) < 0.12 && k.boostCd <= 0 && this.rand() < 0.04;
    return { mx: steer, mz: throttle, k: boost ? 2 : 0 };
  }
}

function hash(id: string): number { let h = 2166136261; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
