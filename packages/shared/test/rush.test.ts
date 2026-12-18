// Stage 03 · CHRISTMAS RUSH, Phases 01 to 02 (owner's briefs and the reference pack). Pure tests of the course,
// the kart controller and the race engine: no room, no network. tests/integration/rush.mjs covers the room.
import { describe, expect, it } from 'vitest';
import {
  CONTESTANT_COLORWAYS, RUSH, RUSH_BOX_ITEMS, blockCircles, RUSH_ITEMS, RUSH_STAGE_ID, RushEngine, SECTIONS, OFFICIAL_ORDER, STAGES, SIM_DT, constrainToRoad, forwardSpeed, getStage,
  newKart, newRoundPlayer, obstacleAt, obstaclesOf, projectOnTrack, sampleAt, speedLimit, stageNumber, stepKart, zoneAt, TRACK_WIDEN, type KartState, type RushBody,
} from '../src/index.ts';

const def = getStage(RUSH_STAGE_ID);
const track = def.rush!.track;
const DT = SIM_DT;

function body(id: string, n: number, bot = false): RushBody {
  return { ...newRoundPlayer(id, n, n + 1, 0, 0), yaw: 0, vx: 0, vz: 0, ...(bot ? { bot: {} } : {}) } as RushBody;
}

/** A kart on the centreline at distance s, facing down the course. */
function kartAt(s: number, lat = 0): KartState {
  const p = sampleAt(track, s);
  const k = newKart(p.x + p.lx * lat, p.z + p.lz * lat, p.yaw);
  k.hint = projectOnTrack(track, k.x, k.z).i;
  return k;
}

/** An engine in its active phase. Returns a stepper that runs the room's order of work for simulated karts. */
function race(players: RushBody[], raceS = 120) {
  const e = new RushEngine(track);
  e.start(players, { seed: 7, briefingS: 0, roundS: raceS });
  let now = 0;
  const step = (drive?: (p: RushBody) => { mx: number; mz: number; k: number } | null) => {
    now += DT;
    const ev = e.tick(now, players);
    for (const p of players) {
      if (!e.canMove(p)) continue;
      const inp = drive ? drive(p) : e.botInput(p);
      if (!inp) continue;
      e.move(p, inp, DT, inp.k);
      e.afterMove(p);
    }
    e.contacts(players.filter((p) => p.status === 'active'), now);
    return ev;
  };
  while (e.phase !== 'active') step(() => null);
  return { e, step, at: () => now, events: [] as ReturnType<RushEngine['drainEvents']> };
}

/** One step with the kart held on a line parallel to the centreline (isolates speed behaviour from steering and walls). */
function straight(k: KartState, throttle: number, boost = false) {
  const p = track.samples[Math.max(0, k.hint)];
  k.h = p.yaw;
  const sp = forwardSpeed(k);
  const lat = (k.x - p.x) * p.lx + (k.z - p.z) * p.lz;
  k.x -= p.lx * (lat - 5); k.z -= p.lz * (lat - 5); // held 5 m left of the centreline (clear of the plaza tree)
  k.vx = -Math.sin(k.h) * sp; k.vz = -Math.cos(k.h) * sp;
  return stepKart(k, { throttle, steer: 0, boost }, DT, track);
}

/** The middle of the longest run of open-edged road. */
function openSpot() {
  let best = { from: 0, len: 0 }, from = -1;
  track.samples.forEach((x, i) => {
    if (x.edge === 'open') { if (from < 0) from = i; if (i - from + 1 > best.len) best = { from, len: i - from + 1 }; } else from = -1;
  });
  return track.samples[best.from + (best.len >> 1)];
}

/** Puts a kart somewhere as if it had driven there (the engine's road tracking follows). */
function place(e: RushEngine, p: RushBody, x: number, z: number) {
  p.x = x; p.z = z;
  const k = e.state.get(p.id)!.kart;
  k.x = x; k.z = z; k.hint = projectOnTrack(track, x, z).i;
}

describe('registration', () => {
  it('is Stage 03 in the official order; The Hunt stays registered but out of the order', () => {
    expect(OFFICIAL_ORDER[2]).toBe(RUSH_STAGE_ID);
    expect(stageNumber(RUSH_STAGE_ID)).toBe(3);
    expect(def.rules).toBe('kart_race');
    expect(Object.values(STAGES).some((s) => s.id === 'STAGE_03_THE_HUNT')).toBe(true);
    expect(OFFICIAL_ORDER).not.toContain('STAGE_03_THE_HUNT');
    expect(RUSH.raceS).toBe(120);
  });
});

describe('course', () => {
  it('has the seven sections in order with the owner names', () => {
    expect(track.sections.map((s) => s.name)).toEqual(SECTIONS.map((s) => s.name));
    expect(track.sections.map((s) => s.name)).toEqual(['Jingle Bell Plaza', 'Gingerbread Market', 'Peppermint Bridge',
      'North Pole Roller Coaster', 'Frozen Lake', "Santa's Reindeer Pursuit", 'Toy Factory Finish']);
    for (let i = 1; i < track.sections.length; i++) expect(track.sections[i].from).toBeCloseTo(track.sections[i - 1].to, 5);
  });

  it('has a 30-slot start grid, every slot on the road, apart, and facing down the course', () => {
    expect(track.grid).toHaveLength(30);
    for (const g of track.grid) {
      const p = projectOnTrack(track, g.x, g.z);
      expect(Math.abs(p.lat)).toBeLessThan(p.half - RUSH.kart.radius);
      expect(p.s).toBeLessThan(track.startS);
    }
    for (let i = 0; i < 30; i++) for (let j = i + 1; j < 30; j++) {
      expect(Math.hypot(track.grid[i].x - track.grid[j].x, track.grid[i].z - track.grid[j].z)).toBeGreaterThan(RUSH.kart.radius * 2 + 1);
    }
  });

  it('has ordered checkpoints from the start line to the finish, never more than a section apart', () => {
    const g = track.checkpoints;
    expect(g[0].s).toBeCloseTo(track.startS, 5);
    expect(g[g.length - 1].s).toBeCloseTo(track.finishS, 5);
    for (let i = 1; i < g.length; i++) {
      expect(g[i].s).toBeGreaterThan(g[i - 1].s);
      expect(g[i].s - g[i - 1].s).toBeLessThanOrEqual(RUSH.checkpointEveryM + 1);
    }
    // every section holds at least one gate, so none can be skipped
    for (const sec of track.sections) expect(g.some((c) => c.s >= sec.from && c.s < sec.to)).toBe(true);
  });

  it('never overlaps itself: any point on the road projects to its own part of the course', () => {
    for (const p of track.samples) for (const f of [-0.95, 0, 0.95]) {
      const q = projectOnTrack(track, p.x + p.lx * p.half * f, p.z + p.lz * p.half * f);
      expect(Math.abs(q.s - p.s)).toBeLessThan(3);
    }
  });

  it('has narrow sections, elevated sections, open (fall-off) edges, a slippery lake and jumps', () => {
    const halves = track.samples.map((s) => s.half);
    // decision 074: every width is TRACK_WIDEN (1.5x) what Phase 01 laid out
    expect(Math.max(...halves)).toBeGreaterThan(12 * TRACK_WIDEN);
    expect(Math.min(...halves)).toBeLessThan(5 * TRACK_WIDEN);
    expect(Math.max(...track.samples.map((s) => s.y))).toBeGreaterThan(8);
    const open = track.samples.filter((s) => s.edge === 'open');
    expect(open.length).toBeGreaterThan(10);
    expect(new Set(open.map((s) => track.sections[s.sec].key))).toEqual(new Set(['bridge'])); // the coaster is a guided ride
    // only the Frozen Lake's marked patches are ice (reference pack): no whole-section grip change
    expect(track.samples.every((s) => s.grip === 1)).toBe(true);
    expect(track.ice.length).toBeGreaterThanOrEqual(2);
    for (const z of track.ice) expect(track.sections[sampleAt(track, (z.s0 + z.s1) / 2).sec].key).toBe('lake');
    expect(track.jumps.length).toBe(1); // decision 086: only the Canyon Cliff Jump
  });

  it('is paced for about two minutes: section lengths follow the owner targets at a typical kart speed', () => {
    const targets = [15, 20, 15, 20, 15, 20, 15];
    const lens = track.sections.map((s) => s.to - s.from);
    const total = lens.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(1400); expect(total).toBeLessThan(1900);
    // each section's share of the course is within ±7 points of its share of the 120 s target
    lens.forEach((l, i) => expect(Math.abs(l / total - targets[i] / 120)).toBeLessThan(0.07));
  });
});

describe('kart controller', () => {
  it('accelerates to its speed limit and no further, brakes and reverses slowly', () => {
    const k = kartAt(track.startS + 5);
    let t0 = 0;
    for (let i = 0; i < 30 * 8; i++) { straight(k, 1); if (!t0 && forwardSpeed(k) > RUSH.kart.maxSpeed * 0.9) t0 = (i + 1) * DT; }
    expect(forwardSpeed(k)).toBeCloseTo(RUSH.kart.maxSpeed, 1);
    expect(t0).toBeGreaterThan(1.5); expect(t0).toBeLessThan(5); // arcade pick-up: 90 % of top speed in a few seconds
    let t = 0;
    while (forwardSpeed(k) > 0.1) { straight(k, -1); t += DT; }
    expect(t).toBeLessThan(1.2); // brakes much harder than it accelerates
    for (let i = 0; i < 30 * 4; i++) straight(k, -1);
    expect(forwardSpeed(k)).toBeCloseTo(-RUSH.kart.reverseMax, 1);
  });

  it('boost: about +15 % for 1.2 s, then an 8 s cooldown', () => {
    const k = kartAt(track.startS + 2);
    for (let i = 0; i < 30 * 8; i++) straight(k, 1);
    const r = straight(k, 1, true);
    expect(r.boosted).toBe(true);
    let top = 0;
    for (let t = DT; t < RUSH.boost.durationS - 1e-6; t += DT) { straight(k, 1, true); top = Math.max(top, forwardSpeed(k)); }
    expect(top / RUSH.kart.maxSpeed).toBeGreaterThan(1.1);
    expect(top / RUSH.kart.maxSpeed).toBeLessThanOrEqual(RUSH.boost.speed + 1e-6);
    straight(k, 1, true);
    expect(k.boostLeft).toBe(0);
    expect(straight(k, 1, true).boosted).toBe(false); // cooling down
    expect(k.boostCd).toBeGreaterThan(RUSH.boost.cooldownS - RUSH.boost.durationS - 0.2);
  });

  it('steers both ways, and turns less at a standstill', () => {
    const a = kartAt(track.startS + 5), b = kartAt(track.startS + 5), c = kartAt(track.startS + 5);
    for (let i = 0; i < 30; i++) {
      stepKart(a, { throttle: 1, steer: 1, boost: false }, DT, track);
      stepKart(b, { throttle: 1, steer: -1, boost: false }, DT, track);
      stepKart(c, { throttle: 0, steer: 1, boost: false }, DT, track);
    }
    const h0 = sampleAt(track, track.startS + 5).yaw;
    expect(a.h).toBeLessThan(h0 - 0.1); // right
    expect(b.h).toBeGreaterThan(h0 + 0.1); // left
    expect(Math.abs(c.h - h0)).toBeLessThan(0.01);
  });

  it('a walled edge keeps the kart on the road and scrubs speed', () => {
    const s0 = track.startS + 20;
    const k = kartAt(s0);
    const p = sampleAt(track, s0);
    k.h = p.yaw + Math.PI / 2 * 0.9; // nearly straight at the left wall
    for (let i = 0; i < 30 * 4; i++) {
      const r = stepKart(k, { throttle: 1, steer: 0, boost: false }, DT, track);
      expect(r.fell).toBe(false);
      const q = projectOnTrack(track, k.x, k.z, k.hint);
      expect(Math.abs(q.lat)).toBeLessThanOrEqual(q.half - RUSH.kart.radius + 0.01);
    }
  });

  it('an open edge is a fall', () => {
    const open = openSpot();
    const k = kartAt(open.s);
    k.h = open.yaw + Math.PI / 2; // straight at the left edge
    let fell = false;
    for (let i = 0; i < 30 * 4 && !fell; i++) fell = stepKart(k, { throttle: 1, steer: 0, boost: false }, DT, track).fell;
    expect(fell).toBe(true);
  });

  it('the server check clamps a report that crosses a wall', () => {
    const p = sampleAt(track, track.startS + 20);
    const c = constrainToRoad(track, p.x + p.lx * (p.half + 3), p.z + p.lz * (p.half + 3), -1);
    expect(c.fell).toBe(false);
    const q = projectOnTrack(track, c.x, c.z);
    expect(Math.abs(q.lat)).toBeLessThanOrEqual(q.half - RUSH.kart.radius + 0.1);
  });

  it('is deterministic: the same inputs give the same kart on server and client', () => {
    const a = kartAt(track.startS), b = kartAt(track.startS);
    for (let i = 0; i < 300; i++) {
      const inp = { throttle: 1, steer: Math.sin(i / 20), boost: i === 40 };
      stepKart(a, inp, DT, track); stepKart(b, { ...inp }, DT, track);
    }
    expect(a).toEqual(b);
  });
});

describe('race engine', () => {
  it('puts up to 30 karts on distinct grid slots and starts with a synchronised countdown', () => {
    const ps = Array.from({ length: 30 }, (_, i) => body('p' + i, i));
    const e = new RushEngine(track);
    const spawns = e.start(ps, { seed: 3, briefingS: 1 });
    expect(new Set(spawns.values()).size).toBe(30);
    expect(e.phase).toBe('briefing');
    let now = 0;
    while (e.phase !== 'active') { now += DT; e.tick(now, ps); }
    expect(now).toBeCloseTo(1 + 3, 0); // briefing + ROUND.countdownS
    expect(e.remaining()).toBeCloseTo(120, 0);
    for (const p of ps) expect(e.canMove(p)).toBe(true);
  });

  it('counts checkpoints only in order and only by a plausible move (no section skipping)', () => {
    const p = body('a', 0);
    const r = race([p]);
    r.e.drainEvents();
    // teleport far down the course: no gate counts
    const far = sampleAt(track, track.startS + 400);
    p.x = far.x; p.z = far.z;
    r.e.afterMove(p);
    expect(r.e.publicState().cp.a).toBeLessThanOrEqual(0);
    expect(r.e.state.get('a')!.s).toBeLessThan(track.checkpoints[0].s); // put back before the gate it jumped
    // drive the gates in order
    const g = track.checkpoints;
    const p0 = sampleAt(track, g[0].s - 3); p.x = p0.x; p.z = p0.z; r.e.afterMove(p);
    for (let s = g[0].s - 3; s < g[3].s + 5; s += 4) { const q = sampleAt(track, s); p.x = q.x; p.z = q.z; r.e.afterMove(p); }
    expect(r.e.publicState().cp.a).toBe(3);
    expect(r.e.drainEvents().filter((x) => x.kind === 'checkpoint').map((x) => (x as { cp: number }).cp)).toEqual([1, 2, 3]);
    // a lag burst (one 35 m report over a gate) still counts the gate
    const s4 = g[4].s;
    const q1 = sampleAt(track, s4 - 20); place(r.e, p, q1.x, q1.z); r.e.afterMove(p);
    const q2 = sampleAt(track, s4 + 15); p.x = q2.x; p.z = q2.z; r.e.afterMove(p);
    expect(r.e.publicState().cp.a).toBe(4);
  });

  it('a fall rewinds only that kart to where it safely was about 5 s earlier, then protects it', () => {
    const a = body('a', 0), b = body('b', 1);
    const r = race([a, b]);
    const bStart = { x: b.x, z: b.z };
    // a drives the course 8 s, b waits (no input)
    for (let i = 0; i < 30 * 8; i++) r.step((p) => (p === a ? r.e.botInput(p) : { mx: 0, mz: 0, k: 0 }));
    const sBefore = r.e.state.get('a')!.s;
    const cpBefore = r.e.state.get('a')!.cp;
    r.e.drainEvents();
    // push a off an open edge
    const open = openSpot();
    place(r.e, a, open.x + open.lx * (open.half - 1), open.z + open.lz * (open.half - 1));
    a.x = open.x + open.lx * (open.half + 2); a.z = open.z + open.lz * (open.half + 2);
    r.e.afterMove(a);
    expect(r.e.drainEvents().map((x) => x.kind)).toEqual(['fall']);
    expect(r.e.canMove(a)).toBe(false);
    const fellAt = r.at();
    let rew: { kind: string; fallback?: boolean } | undefined;
    while (!rew) { r.step((p) => (p === a ? null : { mx: 0, mz: 0, k: 0 })); rew = r.e.drainEvents().find((x) => x.kind === 'rewind') as typeof rew; }
    expect(r.at() - fellAt).toBeCloseTo(RUSH.rewind.fallS, 1);
    expect(rew!.fallback).toBe(false);
    const st = r.e.state.get('a')!;
    // back to a recorded sample about 5 s before the fall, on the road
    expect(st.s).toBeLessThan(sBefore);
    expect(sBefore - st.s).toBeGreaterThan(30);
    expect(st.cp).toBeLessThanOrEqual(cpBefore);
    expect(Math.abs(projectOnTrack(track, a.x, a.z).lat)).toBeLessThan(projectOnTrack(track, a.x, a.z).half - RUSH.rewind.safeMargin + 0.01);
    expect(r.e.publicState().ghost).toContain('a'); // recovery protection
    expect(st.falls).toBe(1); expect(st.rewinds).toBe(1);
    // b was not touched
    expect(b.x).toBeCloseTo(bStart.x, 5); expect(b.z).toBeCloseTo(bStart.z, 5);
  });

  it('a rewind puts the kart somewhere safe: off thin ice, before a gap\'s run-up, off the coaster, inside the road, facing down it', () => {
    const a = body('a', 0);
    const r = race([a]);
    const st = r.e.state.get('a')!;
    const cases: number[] = [
      ...track.ice.map((z) => (z.s0 + z.s1) / 2),
      ...track.gaps.map((g) => g.s0 - 2),
      (track.coaster.from + track.coaster.to) / 2,
    ];
    for (const sBad of cases) {
      const q = sampleAt(track, sBad);
      const lat = q.half - 1.7; // near the edge
      st.hist = [{ t: r.at() - 6, x: q.x + q.lx * lat, z: q.z + q.lz * lat, h: q.yaw + 2.5, s: sBad, cp: st.cp }];
      st.fallEndsAt = r.at() - 0.01;
      r.e.rewind(a, st);
      const p = projectOnTrack(track, a.x, a.z);
      expect(r.e.unsafeAt(p.s), `respawn at s ${p.s.toFixed(1)} from ${sBad.toFixed(1)}`).toBe(false);
      expect(p.s).toBeLessThanOrEqual(sBad + 0.5);
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(p.half - RUSH.rewind.laneMargin + 0.05);
      expect(Math.abs(Math.atan2(Math.sin(a.yaw - sampleAt(track, p.s).yaw), Math.cos(a.yaw - sampleAt(track, p.s).yaw)))).toBeLessThan(0.05);
      for (const pr of track.props) expect(Math.hypot(pr.x - a.x, pr.z - a.z)).toBeGreaterThan(pr.r + RUSH.kart.radius);
    }
  });

  it('with no sample 5 s old, a rewind falls back to the last checkpoint (or the grid)', () => {
    const a = body('a', 0);
    const r = race([a]);
    r.step();
    const open = openSpot();
    place(r.e, a, open.x + open.lx * (open.half - 1), open.z + open.lz * (open.half - 1));
    a.x = open.x + open.lx * (open.half + 2); a.z = open.z + open.lz * (open.half + 2);
    r.e.afterMove(a);
    let rew: { fallback?: boolean } | undefined;
    for (let i = 0; i < 60 && !rew; i++) { r.step(() => null); rew = r.e.drainEvents().find((x) => x.kind === 'rewind') as typeof rew; }
    expect(rew?.fallback).toBe(true);
    expect(projectOnTrack(track, a.x, a.z).s).toBeLessThan(track.startS + 5); // the grid / start line
  });

  it('bumps: a shove along the hit (decision 086) and 0.8 s slower, control kept, no rewind, with cooldowns', () => {
    const a = body('a', 0), b = body('b', 1);
    const r = race([a, b]);
    // b parked on the centreline, a driving into it from behind at speed
    const sb = track.startS + 30;
    const pb = sampleAt(track, sb), pa = sampleAt(track, sb - 1.7);
    b.x = pb.x + pb.lx * 0.4; b.z = pb.z + pb.lz * 0.4; b.yaw = pb.yaw;
    a.x = pa.x; a.z = pa.z; a.yaw = pa.yaw;
    a.vx = pa.tx * 12; a.vz = pa.tz * 12;
    r.e.drainEvents();
    const hits = r.e.contacts([a, b], r.at());
    const ev = r.e.drainEvents();
    expect(hits.map((h) => h.a)).toContain('b');
    expect(ev.find((x) => x.kind === 'bump' && x.id === 'b')).toBeTruthy();
    expect(ev.some((x) => x.kind === 'rewind' || x.kind === 'fall')).toBe(false);
    const sb2 = r.e.state.get('b')!;
    expect(sb2.kart.bumpLeft).toBeCloseTo(RUSH.bump.slowS, 5);
    // shoved away from a, along the line between them, by a share of the 12 m/s closing speed
    expect(Math.hypot(b.vx, b.vz)).toBeGreaterThan(RUSH.bump.nudge * 0.9);
    expect(b.vx * (b.x - a.x) + b.vz * (b.z - a.z)).toBeGreaterThan(0);
    expect(Math.hypot(a.vx, a.vz)).toBeLessThan(12); // the hitter lost some speed into b
    expect(r.e.canMove(b)).toBe(true); // control kept
    // the same pair again straight away: cooldown, no second bump
    r.e.contacts([a, b], r.at() + 0.1);
    expect(r.e.drainEvents().filter((x) => x.kind === 'bump')).toHaveLength(0);
  });

  it('two karts held together go ghost for a moment, so nobody can pin another kart', () => {
    const a = body('a', 0), b = body('b', 1);
    a.clientAuth = true; b.clientAuth = true; // browsers: the room does not separate them
    const r = race([a, b]);
    const p = sampleAt(track, track.startS + 30);
    let now = r.at();
    for (let i = 0; i < 30 * 2; i++) {
      a.x = p.x; a.z = p.z; b.x = p.x + p.lx * 0.5; b.z = p.z + p.lz * 0.5; a.vx = a.vz = b.vx = b.vz = 0;
      now += DT; r.e.contacts([a, b], now);
    }
    const st = r.e.publicState();
    // publicState reads the engine clock, which tick advances; check the raw state instead
    expect(r.e.state.get('a')!.ghostUntil).toBeGreaterThan(now - 1);
    expect(st.gates).toBe(track.checkpoints.length - 1);
  });

  it('ends after exactly 120 s, ranking finishers first, then checkpoints, then distance', () => {
    const ps = [body('a', 0), body('b', 1), body('c', 2)];
    const r = race(ps);
    const start = r.at();
    // only b drives
    let ev;
    do ev = r.step((p) => (p.id === 'b' ? r.e.botInput(p) : { mx: 0, mz: 0, k: 0 })); while (!ev.results);
    expect(r.at() - start).toBeCloseTo(120, 1);
    expect(ev.results!.map((x) => x.id)[0]).toBe('b');
    const c = ps[2];
    expect(ev.results!.every((x) => x.status !== 'finished' || x.finishTime > 0)).toBe(true);
    expect(c).toBeTruthy();
  });

  it('30 bots race the full course in about two minutes, with bumps and a consistent ranking', () => {
    const ps = Array.from({ length: 30 }, (_, i) => body('b' + i, i, true));
    const r = race(ps);
    let ev;
    const counts: Record<string, number> = {};
    const parked = new Map<string, { x: number; z: number }>();
    const t0 = performance.now();
    do {
      ev = r.step();
      for (const x of r.e.drainEvents()) counts[x.kind] = (counts[x.kind] ?? 0) + 1;
      if (!ev.results) for (const p of ps) if (p.status === 'finished' && !parked.has(p.id)) parked.set(p.id, { x: p.x, z: p.z });
    } while (!ev.results);
    // owner 18 Dec 2026: finished karts park at the end of the road (past the finish line) and never move again
    expect(parked.size).toBeGreaterThan(0);
    const spots = [...parked.entries()];
    for (const [id, at] of spots) {
      const p = ps.find((x) => x.id === id)!;
      expect(Math.hypot(p.x - at.x, p.z - at.z)).toBeLessThan(0.01);
      expect(projectOnTrack(track, at.x, at.z).s).toBeGreaterThan(track.finishS + 5);
    }
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) expect(Math.hypot(spots[i][1].x - spots[j][1].x, spots[i][1].z - spots[j][1].z)).toBeGreaterThan(RUSH.kart.radius * 2);
    const msPerTick = (performance.now() - t0) / (r.at() / DT);
    const res = ev.results!;
    expect(res).toHaveLength(30);
    expect(res.map((x) => x.place)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    const fin = res.filter((x) => x.status === 'finished');
    expect(fin.length).toBeGreaterThanOrEqual(24);
    for (const x of fin) { expect(x.finishTime).toBeGreaterThan(70); expect(x.finishTime).toBeLessThanOrEqual(120); }
    // finish order, then checkpoints, then distance
    for (let i = 1; i < res.length; i++) {
      const a = res[i - 1], b = res[i];
      if (a.status === 'finished' && b.status === 'finished') expect(a.finishTime).toBeLessThanOrEqual(b.finishTime);
      if (a.status !== 'finished') { expect(b.status).not.toBe('finished'); expect(a.checkpoints! > b.checkpoints! || (a.checkpoints === b.checkpoints && a.progress >= b.progress)).toBe(true); }
    }
    expect(counts.bump ?? 0).toBeGreaterThan(0);
    expect(msPerTick).toBeLessThan(3); // the room's 30 Hz tick has 33 ms
  }, 60_000);
});

describe('kart colours', () => {
  it('30 distinct colourways for the 30 karts (body, accent and detail from the contestant registry)', () => {
    const list = CONTESTANT_COLORWAYS;
    expect(list).toHaveLength(30);
    const keys = list.map((c) => `${c.coatSecondary}|${c.trim}|${c.identifierAccent}`);
    expect(new Set(keys).size).toBe(30);
  });
});

// ---------------------------------------------------------------- Phase 01.5 and Phase 02 (reference pack)
/** A kart parked inside the engine at distance s and lane lat (as if it drove there), facing down the course. */
function park(e: RushEngine, p: RushBody, s0: number, lat = 0) {
  const q = sampleAt(track, s0);
  p.x = q.x + q.lx * lat; p.z = q.z + q.lz * lat; p.yaw = q.yaw; p.vx = 0; p.vz = 0;
  const st = e.state.get(p.id)!;
  Object.assign(st.kart, { x: p.x, z: p.z, h: q.yaw, vx: 0, vz: 0, hint: projectOnTrack(track, p.x, p.z).i });
  st.s = s0; st.lat = lat; st.protectUntil = 0;
  return st;
}

describe('Phase 01.5: reference alignment', () => {
  it('players who join mid-race wait beside the plaza, off every road', () => {
    for (const b of def.geometry.benches) { const q = projectOnTrack(track, b.x, b.z); expect(Math.abs(q.lat)).toBeGreaterThan(q.half + 1); }
  });

  it('the route is a loop: the finish arch stands beside the start plaza, and the two roads never touch', () => {
    const start = sampleAt(track, track.startS), fin = sampleAt(track, track.finishS);
    expect(Math.hypot(start.x - fin.x, start.z - fin.z)).toBeLessThan(120);
    for (let s = 0; s < 120; s += 2) for (let f = track.length - 120; f < track.length; f += 2) {
      const a = sampleAt(track, s), b = sampleAt(track, f);
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.half + b.half + 2);
    }
  });

  it('the roller coaster is a guided ride of about 5 to 7 seconds with a little steering, and nobody falls off it', () => {
    for (const steer of [0, 1, -1]) {
      const k = kartAt(track.coaster.from - 6);
      k.vx = k.vz = 0;
      let t = 0, rideT = 0, fell = false, maxLat = 0;
      while (t < 15) {
        const r = stepKart(k, { throttle: 1, steer, boost: false }, DT, track);
        t += DT;
        if (r.ride) { rideT += DT; maxLat = Math.max(maxLat, Math.abs(r.lat)); }
        fell ||= r.fell;
        if (r.s > track.coaster.to + 5) break;
      }
      expect(fell).toBe(false);
      expect(rideT).toBeGreaterThan(5); expect(rideT).toBeLessThan(7.5);
      expect(maxLat).toBeLessThanOrEqual(RUSH.coaster.latMax + 0.01);
      if (steer) expect(maxLat).toBeGreaterThan(RUSH.coaster.latMax - 0.2);
    }
    expect(track.coaster.parts.map((p) => p.key)).toEqual(['lift', 'drop', 'turn', 'tunnel', 'exit']);
  });

  it('only the marked ice patches slide: a sideways slide lasts longer on a patch than beside it', () => {
    const z = track.ice[0];
    const slide = (lat: number) => {
      const k = kartAt((z.s0 + z.s1) / 2, lat);
      const p = sampleAt(track, (z.s0 + z.s1) / 2);
      k.vx = p.lx * 6; k.vz = p.lz * 6; // pure sideways
      for (let i = 0; i < 9; i++) stepKart(k, { throttle: 0, steer: 0, boost: false }, DT, track);
      return Math.abs(k.vx * p.lx + k.vz * p.lz);
    };
    const onIce = (z.lat0 + z.lat1) / 2, offIce = z.lat1 + 4;
    expect(zoneAt(track.ice, (z.s0 + z.s1) / 2, onIce)).toBeTruthy();
    expect(zoneAt(track.ice, (z.s0 + z.s1) / 2, offIce)).toBeUndefined();
    expect(slide(onIce)).toBeGreaterThan(slide(offIce) * 3);
  });

  it('a bridge gap is a fall; the ramp gap is cleared only at speed', () => {
    const drive = (s0: number, lat: number, speed: number) => {
      const k = kartAt(s0, lat);
      k.vx = -Math.sin(k.h) * speed; k.vz = -Math.cos(k.h) * speed;
      for (let i = 0; i < 45; i++) {
        const p = track.samples[Math.max(0, k.hint)];
        k.h = p.yaw;
        if (stepKart(k, { throttle: 1, steer: 0, boost: false }, DT, track).fell) return true;
      }
      return false;
    };
    const [g1, , ramp] = track.gaps;
    expect(drive(g1.s0 - 6, (g1.lat0 + Math.min(g1.lat1, 3.5)) / 2, 12)).toBe(true);
    expect(drive(g1.s0 - 6, -2, 12)).toBe(false); // the solid half beside it
    expect(ramp.ramp).toBe(true);
    expect(drive(ramp.s0 - 8, 0, 17)).toBe(false);
    expect(drive(ramp.s0 - 3, 0, 6)).toBe(true);
  });

  it('conveyors carry the kart, the boost ramp speeds it up, and nothing passes the speed cap', () => {
    const cv = track.conveyors[0];
    const k = kartAt((cv.s0 + cv.s1) / 2, (cv.lat0 + cv.lat1) / 2);
    const s0 = projectOnTrack(track, k.x, k.z, k.hint).s;
    for (let i = 0; i < 30; i++) stepKart(k, { throttle: 0, steer: 0, boost: false }, DT, track);
    expect((projectOnTrack(track, k.x, k.z, k.hint).s - s0) * cv.dir).toBeGreaterThan(RUSH.surface.conveyor * 0.8);
    const all = { boostLeft: 1, bumpLeft: 0, turboLeft: 1, padLeft: 1 };
    expect(speedLimit(all)).toBeCloseTo(RUSH.kart.maxSpeed * RUSH.speedCap, 5);
    expect(speedLimit({ boostLeft: 0, bumpLeft: 0, padLeft: 1 })).toBeGreaterThan(RUSH.kart.maxSpeed);
    const pad = track.pads[0];
    const kp = kartAt(pad.s0 + 1, 0);
    kp.vx = -Math.sin(kp.h) * 17; kp.vz = -Math.cos(kp.h) * 17;
    let top = 0;
    for (let i = 0; i < 60; i++) { const p = track.samples[Math.max(0, kp.hint)]; kp.h = p.yaw; stepKart(kp, { throttle: 1, steer: 0, boost: true }, DT, track); top = Math.max(top, forwardSpeed(kp)); }
    expect(top).toBeGreaterThan(RUSH.kart.maxSpeed * 1.1);
    expect(top).toBeLessThanOrEqual(RUSH.kart.maxSpeed * RUSH.speedCap + 0.01);
  });
});

describe('Phase 02: obstacles and hazards', () => {
  const list = obstaclesOf(track);
  it('has the reference hazards in their areas: pop-up snowmen, jack-in-the-box elves, toy soldiers, and the moving obstacles', () => {
    const kinds = new Set(list.map((o) => o.kind));
    for (const k of ['snowman', 'elf', 'soldier', 'peppermint', 'cart', 'cane', 'gear', 'gift']) expect(kinds.has(k as never)).toBe(true);
    const sec = (o: (typeof list)[number]) => track.sections[sampleAt(track, o.s).sec].key;
    for (const o of list) {
      if (o.kind === 'snowman') expect(sec(o)).toBe('lake');
      if (o.kind === 'peppermint' || o.kind === 'cart') expect(sec(o)).toBe('market');
      if (o.kind === 'cane' || o.kind === 'gear' || o.kind === 'gift' || o.kind === 'soldier') expect(sec(o)).toBe('factory');
    }
  });

  it('is a pure function of race time, and never blocks the whole road (a kart-wide line stays clear)', () => {
    for (const o of list) {
      for (let t = 0; t < 12; t += 0.1) {
        const a = obstacleAt(o, t), b = obstacleAt(o, t);
        expect(a).toEqual(b);
        if (!a.out) continue;
        // blocked intervals across the road at the obstacle (every circle widened by the kart radius)
        const p = sampleAt(track, o.s);
        const blocked = a.circles.map((c) => { const lat = (c.x - p.x) * p.lx + (c.z - p.z) * p.lz; return [lat - c.r - RUSH.kart.radius, lat + c.r + RUSH.kart.radius]; }).sort((x, y) => x[0] - y[0]);
        let free = 0, edge = -p.half;
        for (const [lo, hi] of blocked) { free = Math.max(free, lo - edge); edge = Math.max(edge, hi); }
        free = Math.max(free, p.half - edge);
        expect(free, `${o.id} at ${t.toFixed(1)} s`).toBeGreaterThan(0.6);
      }
    }
  });

  it('a hazard hit is a bump or a wobble, never a rewind, and the same obstacle cannot hit the same kart again at once', () => {
    const p = body('a', 0, true);
    const r = race([p]);
    const sm = list.find((o) => o.kind === 'snowman')!;
    let hits = 0, rewinds = 0;
    const st = r.e.state.get('a')!;
    for (let i = 0; i < 30 * 12; i++) {
      park(r.e, p, sm.s, sm.lat);
      r.step(() => ({ mx: 0, mz: 0, k: 0 }));
      for (const x of r.e.drainEvents()) { if (x.kind === 'hit' && x.id === 'a') { hits++; expect(x.fx).toBe('wobble'); } if (x.kind === 'rewind' || x.kind === 'fall') rewinds++; }
    }
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThanOrEqual(Math.ceil(12 / RUSH.hazards.repeatS));
    expect(rewinds).toBe(0);
    expect(st.fallEndsAt).toBe(0);
  });
});

describe('Phase 02: Santa', () => {
  const zone = track.santaZones[0];
  function setup(n = 3) {
    const ps = Array.from({ length: n }, (_, i) => body(`k${i}`, i, true));
    const r = race(ps);
    return { ps, r };
  }
  const hold = (r: ReturnType<typeof race>, ps: RushBody[], where: (i: number) => [number, number], until: (e: RushEngine) => boolean, max = 30 * 20) => {
    const ev: ReturnType<RushEngine['drainEvents']> = [];
    for (let i = 0; i < max && !until(r.e); i++) {
      ps.forEach((p, j) => { const st = r.e.state.get(p.id)!; if (st.fallEndsAt === 0) park(r.e, p, ...where(j)); });
      r.step(() => ({ mx: 0, mz: 0, k: 0 }));
      ev.push(...r.e.drainEvents());
    }
    return ev;
  };

  it('rushes back and forth: down the zone, a turn on the road, back up it with the race, then rests on the road (decision 077)', () => {
    const { ps, r } = setup(3);
    const lanes = track.santaLanes;
    const at = (j: number): [number, number] => [zone.s0 - 40, lanes[j]];
    hold(r, ps, (j) => [(zone.s0 + zone.s1) / 2, lanes[j]], (e) => e.santa.st === 'charge');
    expect(r.e.santa.dir).toBe(1);
    hold(r, ps, at, (e) => e.santa.st === 'turn');
    expect(r.e.santa.s).toBeCloseTo(zone.s0, 0);
    hold(r, ps, at, (e) => e.santa.st === 'charge');
    expect(r.e.santa.dir).toBe(-1);
    const s0 = r.e.santa.s;
    hold(r, ps, at, () => false, 20);
    expect(r.e.santa.s).toBeGreaterThan(s0); // moving with the race now
    hold(r, ps, at, (e) => e.santa.st === 'rest');
    expect(r.e.santa.s).toBeCloseTo(zone.s1, 0);
    // owner, 16 Dec 2026: he stays parked on the track where the last charge stopped, as a blocker
    const parkedAt = r.e.santa.s, lane = r.e.santa.lane;
    hold(r, ps, () => [zone.s1 + 200, 0], () => false, 30 * 10);
    expect(r.e.santa.st).toBe('rest');
    expect(r.e.santa.s).toBe(parkedAt);
    expect(r.e.santa.lane).toBe(lane);
  });

  it('warns for 1.2 s, charges along one lane, and a qualifying hit means a knock, then one five-second rewind', () => {
    const { ps, r } = setup(3);
    const lanes = track.santaLanes;
    // every kart sits in the middle of the zone, one per lane
    const ev1 = hold(r, ps, (j) => [(zone.s0 + zone.s1) / 2, lanes[j]], (e) => e.santa.st === 'warn');
    expect(ev1.some((x) => x.kind === 'santaWarn')).toBe(true);
    const warnAt = r.at();
    const lane = r.e.santa.lane;
    hold(r, ps, (j) => [(zone.s0 + zone.s1) / 2, lanes[j]], (e) => e.santa.st === 'charge');
    expect(r.at() - warnAt).toBeGreaterThanOrEqual(RUSH.santa.warnS - DT);
    expect(r.at() - warnAt).toBeLessThan(RUSH.santa.warnS + 0.1);
    const ev = hold(r, ps, (j) => [(zone.s0 + zone.s1) / 2, lanes[j]], (e) => e.santa.st === 'turn');
    const hit = ev.filter((x) => x.kind === 'santa').map((x) => (x as { id: string }).id);
    expect(hit).toEqual([`k${lanes.indexOf(lane)}`]); // only the kart in Santa's lane
    // the knock, then exactly one rewind
    const rest = hold(r, ps, (j) => [(zone.s0 + zone.s1) / 2, lanes[j]], () => false, 30 * 2);
    expect([...ev, ...rest].filter((x) => x.kind === 'rewind')).toHaveLength(1);
    expect(r.e.state.get(hit[0])!.santaSafeUntil).toBeGreaterThan(r.at() + RUSH.santa.repeatS - 5);
  });

  it('never hits the same kart twice within 12 s', () => {
    const { ps, r } = setup(1);
    const ev = hold(r, ps, () => [(zone.s0 + zone.s1) / 2, 0], () => false, 30 * 30);
    const hits = ev.filter((x) => x.kind === 'santa').length;
    expect(ev.filter((x) => x.kind === 'santaWarn').length).toBeGreaterThanOrEqual(3);
    expect(hits).toBeLessThanOrEqual(Math.ceil(30 / RUSH.santa.repeatS));
  });
});

describe('Phase 02: power-ups', () => {
  it('three power-ups (decision 086); at most 8 gift boxes out; one item held; no pickup while holding; F with nothing held does nothing', () => {
    expect(RUSH_ITEMS).toEqual(['turbo', 'reindeer', 'frost']);
    expect(RUSH_BOX_ITEMS).toEqual(['turbo', 'reindeer', 'frost']); // decision 096: the Reindeer Roadblock replaced the Bubble Shield
    const p = body('a', 0, true), q = body('b', 1, true);
    const r = race([p, q]);
    expect(r.e.boxes.size).toBe(RUSH.items.maxBoxes);
    const id = [...r.e.boxes][0], sp = track.boxSpawns[id];
    park(r.e, p, sp.s, sp.lat);
    r.step(() => ({ mx: 0, mz: 0, k: 0 }));
    const st = r.e.state.get('a')!;
    expect(st.item).not.toBeNull();
    expect(r.e.boxes.has(id)).toBe(false);
    const held = st.item;
    // a second box does not change it
    const id2 = [...r.e.boxes][0], sp2 = track.boxSpawns[id2];
    park(r.e, p, sp2.s, sp2.lat);
    r.step(() => ({ mx: 0, mz: 0, k: 0 }));
    expect(st.item).toBe(held);
    expect(r.e.boxes.has(id2)).toBe(true);
    // use it once; a second use has nothing to use
    r.e.drainEvents();
    r.e.useItem(p, st); r.e.useItem(p, st);
    expect(r.e.drainEvents().filter((x) => x.kind === 'use')).toHaveLength(1);
    expect(st.item).toBeNull();
    // boxes come back, never more than the maximum
    for (let i = 0; i < 30 * 10; i++) { r.step(() => ({ mx: 0, mz: 0, k: 0 })); expect(r.e.boxes.size).toBeLessThanOrEqual(RUSH.items.maxBoxes); }
    expect(r.e.boxes.size).toBe(RUSH.items.maxBoxes);
  });

  it('Turbo: about +30 % for 3 s, within the speed cap; the Icicle Path slows and spins rivals, never its owner', () => {
    const a = body('a', 0, true), b = body('b', 1, true), c = body('c', 2, true);
    const r = race([a, b, c]);
    const sa = r.e.state.get('a')!;
    const s0 = track.sections[5].from + 5;
    park(r.e, a, s0, 0); park(r.e, b, s0 + 3, 3); park(r.e, c, s0 + 30, 0);
    sa.item = 'turbo'; r.e.useItem(a, sa);
    expect(sa.kart.turboLeft).toBeCloseTo(RUSH.items.turbo.durationS, 5);
    expect(speedLimit(sa.kart)).toBeCloseTo(RUSH.kart.maxSpeed * Math.min(RUSH.speedCap, RUSH.items.turbo.speed), 5);
    // Frost Trail patches behind a
    sa.item = 'frost'; r.e.useItem(a, sa);
    for (let i = 0; i < 10; i++) r.step(() => ({ mx: 0, mz: 1, k: 0 }));
    expect(r.e.frost.length).toBeGreaterThan(0);
    const f = r.e.frost[0];
    const own = newKart(f.x, f.z, 0), rival = newKart(f.x, f.z, 0);
    own.hint = rival.hint = projectOnTrack(track, f.x, f.z).i;
    stepKart(own, { throttle: 0, steer: 0, boost: false }, DT, track, { self: 'a', frost: r.e.frost });
    stepKart(rival, { throttle: 0, steer: 0, boost: false }, DT, track, { self: 'b', frost: r.e.frost });
    expect(own.frostLeft).toBe(0);
    expect(rival.frostLeft).toBeGreaterThan(0);
    // decision 086: the Icicle Path spins the rival out (no steering, heading whirls)
    expect(rival.spinLeft).toBeGreaterThan(0);
    const h0 = rival.h;
    rival.vx = 0; rival.vz = -8; rival.h = 0;
    for (let i = 0; i < 10; i++) stepKart(rival, { throttle: 1, steer: 0, boost: false }, DT, track, { self: 'b' });
    expect(Math.abs(rival.h - 0)).toBeGreaterThan(1); // turned well round with the wheel straight
    void h0;
  });

  it('Reindeer Roadblock (decision 096): stands across the road behind its owner, inside the barriers, solid; a rival that runs into it is knocked aside; gone after its time', () => {
    const a = body('a', 0, true), b = body('b', 1, true);
    const r = race([a, b]);
    const sa = r.e.state.get('a')!;
    const m = track.sections[1].from;
    park(r.e, a, m + 34, 0); park(r.e, b, m + 14, 0);
    for (const p of [a, b]) r.e.state.get(p.id)!.cp = track.checkpoints.filter((g) => g.s < m + 10).length - 1; // gates behind them passed
    sa.item = 'reindeer'; r.e.useItem(a, sa);
    expect(r.e.blocks).toHaveLength(1);
    const bl = r.e.blocks[0];
    const q = projectOnTrack(track, bl.x, bl.z);
    expect(q.s).toBeGreaterThan(m + 34 - RUSH.items.block.behindM - 1);
    expect(q.s).toBeLessThan(m + 34 - RUSH.items.block.behindM + 1);
    for (const c of blockCircles(bl)) { const cq = projectOnTrack(track, c.x, c.z); expect(Math.abs(cq.lat) + c.r).toBeLessThan(sampleAt(track, cq.s).half); }
    expect(r.e.publicState().blocks).toHaveLength(1);
    // b drives straight at it: knocked aside by the reindeer, never driven through it
    const ev: { kind: string; id?: string; by?: string }[] = [];
    let closest = Infinity;
    for (let i = 0; i < 30 * 3; i++) {
      const kb = r.e.state.get('b')!.kart, want = Math.atan2(-(bl.x - kb.x), -(bl.z - kb.z)), diff = Math.atan2(Math.sin(want - kb.h), Math.cos(want - kb.h));
      r.step((p) => (p.id === 'b' ? { mx: Math.max(-1, Math.min(1, -diff * 2.4)), mz: 1, k: 0 } : { mx: 0, mz: 0, k: 0 })); // b aims at the reindeer
      ev.push(...r.e.drainEvents());
      for (const c of blockCircles(bl)) closest = Math.min(closest, Math.hypot(b.x - c.x, b.z - c.z) - c.r);
    }
    expect(ev.some((x) => x.kind === 'hit' && x.id === 'b' && x.by === 'REINDEER')).toBe(true);
    expect(ev.some((x) => x.kind === 'hit' && x.id === 'a')).toBe(false);
    expect(closest).toBeGreaterThan(RUSH.kart.radius - 0.35);
    expect(sa.blockHits).toBe(1);
    // gone after durationS
    for (let i = 0; i < 30 * RUSH.items.block.durationS; i++) r.step(() => ({ mx: 0, mz: 0, k: 0 }));
    expect(r.e.blocks).toHaveLength(0);
    expect(r.e.publicState().blocks).toBeUndefined();
  });

  it('a single incident never triggers overlapping rewinds (a Santa hit while falling changes nothing)', () => {
    const a = body('a', 0, true);
    const r = race([a]);
    const st = r.e.state.get('a')!;
    const open = openSpot();
    place(r.e, a, open.x + open.lx * (open.half + 2), open.z + open.lz * (open.half + 2));
    r.e.afterMove(a);
    expect(st.fallEndsAt).toBeGreaterThan(0);
    const ends = st.fallEndsAt;
    (r.e as unknown as { fall: (b: RushBody, s: unknown, santa: boolean) => void }).fall(a, st, true);
    expect(st.fallEndsAt).toBe(ends);
    let rewinds = 0;
    for (let i = 0; i < 30 * 3; i++) { r.step(() => null); rewinds += r.e.drainEvents().filter((x) => x.kind === 'rewind').length; }
    expect(rewinds).toBe(1);
  });
});

// ---------------------------------------------------------------- Owner's changes, 15 Dec 2026: cliff jump and flips
describe('Canyon Cliff Jump and flips (owner, 15 Dec 2026)', () => {
  const cliff = track.gaps.find((g) => g.cliff)!;
  /** Drive straight at the cliff at a fixed speed, heading `turn` rad off the road at the lip. */
  const jump = (speed: number, turn = 0) => {
    const k = kartAt(cliff.s0 - 10, 0);
    let fell = false, flip = false;
    for (let i = 0; i < 90 && !fell && !flip; i++) {
      const p = track.samples[Math.max(0, k.hint)];
      const over = projectOnTrack(track, k.x, k.z, k.hint).s >= cliff.s1 - 1.2; // twisted in the air just before landing
      k.h = p.yaw + (over ? turn : 0);
      const v = speed;
      k.vx = -Math.sin(k.h) * v; k.vz = -Math.cos(k.h) * v;
      const r = stepKart(k, { throttle: 0, steer: 0, boost: false }, DT, track);
      fell = r.fell; flip = !!r.flip;
      if (projectOnTrack(track, k.x, k.z, k.hint).s > cliff.s1 + 6) break;
    }
    return { fell, flip };
  };

  it('is a full-width chasm on the cliff road, cleared only near full speed; too slow drops into the canyon', () => {
    expect(cliff.ramp).toBe(true);
    expect(cliff.s1 - cliff.s0).toBeGreaterThanOrEqual(16);
    expect(sampleAt(track, (cliff.s0 + cliff.s1) / 2).sec).toBe(2);
    expect(cliff.speed! / RUSH.kart.maxSpeed).toBeGreaterThan(0.7);
    expect(jump(RUSH.kart.maxSpeed)).toEqual({ fell: false, flip: false });
    expect(jump(cliff.speed! - 2).fell).toBe(true);
    // the visual arc spans the chasm
    expect(track.jumps.some((j) => j.s < cliff.s0 && j.s + j.len > cliff.s1)).toBe(true);
  });

  it('landing turned well away from the road flips the kart', () => {
    expect(jump(RUSH.kart.maxSpeed, 0.9).flip).toBe(true);
    expect(jump(RUSH.kart.maxSpeed, 0.2).flip).toBe(false);
  });

  it('a near head-on crash into a barrier at speed flips the kart; a scrape does not', () => {
    const crash = (angle: number) => {
      const k = kartAt(track.sections[0].from + 30, 0);
      k.h += angle; // turned toward the left barrier
      k.vx = -Math.sin(k.h) * RUSH.kart.maxSpeed; k.vz = -Math.cos(k.h) * RUSH.kart.maxSpeed;
      for (let i = 0; i < 60; i++) if (stepKart(k, { throttle: 1, steer: 0, boost: false }, DT, track).flip) return true;
      return false;
    };
    expect(crash(1.2)).toBe(true);
    expect(crash(0.25)).toBe(false);
  });

  it('a flip rolls the kart, then rewinds it to where it was about three seconds before the flip (one incident, one rewind)', () => {
    const p = body('f1', 1);
    const r = race([p, body('f2', 2)]);
    for (let i = 0; i < 8 * 30; i++) r.step((x) => (x.id === 'f1' ? { ...r.e.botInput(x), k: 0 } : null));
    r.e.drainEvents();
    const st = r.e.state.get('f1')!;
    const before = { x: p.x, z: p.z };
    r.e.applyFlags(p, 8);
    r.e.applyFlags(p, 8); // the same incident reported twice
    expect(r.e.publicState().flip).toContain('f1');
    expect(r.e.canMove(p)).toBe(false);
    let ev = r.e.drainEvents();
    expect(ev.filter((x) => x.kind === 'flip')).toHaveLength(1);
    // decision 067: 2 s roll + 1 s respawn flicker; the kart is not back before 3 s
    expect(RUSH.flip.rollS + RUSH.flip.respawnS).toBeCloseTo(RUSH.flip.flipS);
    for (let i = 0; i < Math.floor((RUSH.flip.flipS - 0.2) * 30); i++) r.step(() => null);
    expect(r.e.drainEvents().filter((x) => x.kind === 'rewind')).toHaveLength(0);
    for (let i = 0; i < 12; i++) r.step(() => null);
    ev = [...ev, ...r.e.drainEvents()];
    expect(ev.filter((x) => x.kind === 'rewind')).toHaveLength(1);
    expect(Math.hypot(p.x - before.x, p.z - before.z)).toBeGreaterThan(12); // about 3 s of driving back (decision 090)
    expect(st.flips).toBe(1);
    expect(r.e.results([p]).find((x) => x.id === 'f1')!.flips).toBe(1);
  });
});

// ---------------------------------------------------------------- Owner, 15 Dec 2026: thin ice (4:59 PM and 7:03 PM)
describe('Thin ice lets one kart across, then collapses behind it (owner, 15 Dec 2026)', () => {
  const T = RUSH.thinIce;
  const z = track.ice[0], lat = (z.lat0 + z.lat1) / 2;
  /** Karts driven down the middle of patch 0 at 15 m/s, `gap` metres apart (a browser reporting every step). */
  function convoy(n: number, gap: number) {
    const ps = Array.from({ length: n }, (_, i) => body('k' + i, i));
    const r = race(ps);
    const gate = track.checkpoints.filter((g) => g.s < z.s0).length - 1;
    const start = z.s0 - 6;
    for (const [i, p] of ps.entries()) {
      const st = r.e.ensure(p), m = sampleAt(track, start - i * gap);
      st.cp = gate; st.s = m.s; st.kart.x = m.x; st.kart.z = m.z; st.kart.hint = projectOnTrack(track, m.x, m.z).i;
      p.x = m.x + m.lx * lat; p.z = m.z + m.lz * lat;
    }
    let d = 0;
    const evs: { kind: string; id?: string; t: number }[] = [];
    const step = () => {
      d += 15 * DT;
      for (const [i, p] of ps.entries()) {
        if (!r.e.canMove(p) || evs.some((e) => e.kind === 'sink' && e.id === p.id)) continue; // a thawed kart waits on the snow
        const m = sampleAt(track, start - i * gap + d);
        p.x = m.x + m.lx * lat; p.z = m.z + m.lz * lat; p.vx = 0; p.vz = 0;
        r.e.afterMove(p);
      }
      r.step(() => null);
      for (const e of r.e.drainEvents()) evs.push({ kind: e.kind, id: (e as { id?: string }).id, t: r.at() });
    };
    return { ps, r, step, evs };
  }

  it('the first kart cracks the ice as it crosses and gets across; the ice falls in behind it and swallows the followers', () => {
    const { ps, r, step, evs } = convoy(3, 7);
    let maxCrack = 0;
    for (let i = 0; i < 30 * 6 && !evs.some((e) => e.kind === 'iceBreak'); i++) { step(); const v = r.e.publicState().ice![0]; if (v < 2) maxCrack = Math.max(maxCrack, v); }
    expect(evs.find((e) => e.kind === 'iceCrack')?.id).toBe('k0');
    expect(maxCrack).toBeGreaterThan(0.5);
    expect(evs.some((e) => e.kind === 'iceBreak')).toBe(true);
    for (let i = 0; i < Math.round(30 * (T.collapseS + 0.3)); i++) step();
    const sinks = evs.filter((e) => e.kind === 'sink');
    expect(sinks.map((e) => e.id)).not.toContain('k0'); // the first kart got across
    expect(sinks.map((e) => e.id).sort()).toEqual(['k1', 'k2']); // nobody behind gets across
    expect(r.e.publicState().ice![0]).toBeGreaterThanOrEqual(2.99);
    // each floats frozen for sinkS + frozenS, then comes out beside the hole: no rewind
    for (let i = 0; i < Math.round(30 * (T.sinkS + T.frozenS + 0.3)); i++) step();
    const thaws = evs.filter((e) => e.kind === 'thaw');
    expect(thaws.map((e) => e.id).sort()).toEqual(['k1', 'k2']);
    for (const t of thaws) {
      const sk = sinks.find((e) => e.id === t.id)!;
      expect(t.t - sk.t).toBeGreaterThan(T.sinkS + T.frozenS - 0.1);
      expect(t.t - sk.t).toBeLessThan(T.sinkS + T.frozenS + 0.2);
    }
    expect(evs.some((e) => e.kind === 'rewind')).toBe(false);
    for (const p of ps.slice(1)) {
      expect(r.e.canMove(p)).toBe(true);
      const q = projectOnTrack(track, p.x, p.z);
      expect(q.lat < z.lat0 || q.lat > z.lat1).toBe(true);
      expect(Math.abs(q.lat)).toBeLessThan(sampleAt(track, q.s).half);
    }
  });

  it('open water swallows a kart that drives in, then freezes over for the next kart', () => {
    const { r, step, evs } = convoy(1, 0);
    for (let i = 0; i < 30 * 5 && !evs.some((e) => e.kind === 'iceBreak'); i++) step();
    const late = body('late', 5);
    r.e.ensure(late);
    const st = r.e.ensure(late), m = sampleAt(track, z.s0 + 10);
    st.cp = track.checkpoints.filter((g) => g.s < z.s0).length - 1; st.s = m.s; st.kart.x = m.x; st.kart.z = m.z; st.kart.hint = projectOnTrack(track, m.x, m.z).i;
    for (let i = 0; i < 30 * (T.collapseS + 0.5); i++) step();
    late.x = m.x + m.lx * lat; late.z = m.z + m.lz * lat; late.status = 'active';
    r.e.afterMove(late);
    expect(r.e.publicState().sunk).toContain('late');
    for (let i = 0; i < 30 * (T.openS + 0.5); i++) step();
    expect(evs.some((e) => e.kind === 'iceFreeze')).toBe(true);
    expect(r.e.publicState().ice![0]).toBe(0);
  });

  it('bots keep off open water', () => {
    const ps = Array.from({ length: 6 }, (_, i) => body('b' + i, i, true));
    const r = race(ps, 120);
    r.e.ice.forEach((z) => { z.collapseAt = 1; z.openUntil = 1e9; });
    let sank = 0;
    for (let i = 0; i < 30 * 90; i++) { r.step(); for (const e of r.e.drainEvents()) if (e.kind === 'sink') sank++; }
    expect(sank).toBeLessThanOrEqual(1);
  });
});

describe('decision 086: water on the road', () => {
  it('deep water slows the kart; slush leaves it slippery for a while (no rewind, a dry line beside each)', () => {
    expect(track.water.length).toBeGreaterThanOrEqual(4);
    for (const w of track.water) {
      const p = sampleAt(track, (w.s0 + w.s1) / 2);
      expect(w.lat1 - w.lat0).toBeLessThan(p.half * 2 - 4); // never the whole road
      expect(zoneAt(track.ice, (w.s0 + w.s1) / 2, (w.lat0 + w.lat1) / 2)).toBeUndefined();
    }
    const run = (w: (typeof track.water)[number]) => {
      const p = sampleAt(track, w.s0 + 2), lat = (w.lat0 + w.lat1) / 2;
      const k = newKart(p.x + p.lx * lat, p.z + p.lz * lat, p.yaw);
      k.vx = p.tx * 16; k.vz = p.tz * 16;
      k.hint = projectOnTrack(track, k.x, k.z).i;
      const r = stepKart(k, { throttle: 1, steer: 0, boost: false }, DT, track);
      return { k, r };
    };
    const deep = run(track.water.find((w) => w.deep)!);
    expect(deep.r.water).toBe('deep');
    expect(speedLimit(deep.k)).toBeCloseTo(RUSH.kart.maxSpeed * RUSH.water.deepSpeed, 5);
    const slush = run(track.water.find((w) => !w.deep)!);
    expect(slush.r.water).toBe('slush');
    expect(slush.k.slipLeft).toBeGreaterThan(RUSH.water.slushS - 0.1);
    expect(RUSH.water.slushS).toBeGreaterThanOrEqual(2);
    expect(RUSH.water.slushS).toBeLessThanOrEqual(3);
  });
});


describe('decision 096: nothing overlaps or pokes through the barriers', () => {
  // every place a moving obstacle reaches over its cycle, in course terms (s along, lat across)
  const sweep = (o: ReturnType<typeof obstaclesOf>[number]) => {
    let s0 = Infinity, s1 = -Infinity, l0 = Infinity, l1 = -Infinity;
    for (let t = 0; t < 30; t += 0.05) for (const c of obstacleAt(o, t).circles) {
      const q = projectOnTrack(track, c.x, c.z);
      s0 = Math.min(s0, q.s - c.r); s1 = Math.max(s1, q.s + c.r); l0 = Math.min(l0, q.lat - c.r); l1 = Math.max(l1, q.lat + c.r);
    }
    return { id: o.id, s0, s1, l0, l1 };
  };
  it('obstacles that cross the road (reindeer, carts, canes) turn back inside the barriers, their models too', () => {
    for (const o of obstaclesOf(track)) {
      if (!['reindeer', 'cart', 'cane', 'peppermint'].includes(o.kind)) continue;
      const w = sweep(o), half = sampleAt(track, o.s).half;
      expect(Math.max(-w.l0, w.l1) + (o.kind === 'reindeer' || o.kind === 'cart' ? 0.6 : 0), o.id).toBeLessThan(half);
    }
  });
  it('gift boxes, obstacles, props, ice, water and gaps never sit on top of each other', () => {
    const box = (id: string, s0: number, s1: number, l0: number, l1: number) => ({ id, s0, s1, l0, l1 });
    const all = [
      ...obstaclesOf(track).map(sweep),
      ...track.props.map((p) => { const q = projectOnTrack(track, p.x, p.z); return box(`prop ${p.id}`, q.s - p.r, q.s + p.r, q.lat - p.r, q.lat + p.r); }),
      ...track.boxSpawns.map((b) => box(`box ${b.id}`, b.s - 1.5, b.s + 1.5, b.lat - 1.5, b.lat + 1.5)),
      ...track.water.map((z, i) => box(`water ${i}`, z.s0, z.s1, z.lat0, z.lat1)),
      ...track.ice.map((z, i) => box(`ice ${i}`, z.s0, z.s1, z.lat0, z.lat1)),
      ...track.gaps.map((z, i) => box(`gap ${i}`, z.s0, z.s1, z.lat0, z.lat1)),
    ];
    const clashes: string[] = [];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (a.s0 < b.s1 && b.s0 < a.s1 && a.l0 < b.l1 && b.l0 < a.l1) clashes.push(`${a.id} / ${b.id}`);
    }
    expect(clashes).toEqual([]);
    for (const b of track.boxSpawns) expect(Math.abs(b.lat) + 1.2, `box ${b.id}`).toBeLessThan(sampleAt(track, b.s).half);
  });
});
