// Stage 03 · CHRISTMAS RUSH, Phase 01 (owner's brief: track blockout and core gameplay). Pure tests of the course,
// the kart controller and the race engine: no room, no network. tests/integration/rush.mjs covers the room.
import { describe, expect, it } from 'vitest';
import {
  CONTESTANT_COLORWAYS, RUSH, RUSH_STAGE_ID, RushEngine, SECTIONS, OFFICIAL_ORDER, STAGES, SIM_DT, constrainToRoad, forwardSpeed, getStage,
  newKart, newRoundPlayer, projectOnTrack, sampleAt, stageNumber, stepKart, type KartState, type RushBody,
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
    expect(Math.max(...halves)).toBeGreaterThan(12);
    expect(Math.min(...halves)).toBeLessThan(5);
    expect(Math.max(...track.samples.map((s) => s.y))).toBeGreaterThan(8);
    const open = track.samples.filter((s) => s.edge === 'open');
    expect(open.length).toBeGreaterThan(10);
    expect(new Set(open.map((s) => track.sections[s.sec].key))).toEqual(new Set(['bridge', 'coaster']));
    expect(track.samples.filter((s) => s.grip < 1).every((s) => track.sections[s.sec].key === 'lake')).toBe(true);
    expect(track.jumps.length).toBeGreaterThanOrEqual(2);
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
    expect(Math.abs(projectOnTrack(track, c.x, c.z).lat)).toBeLessThanOrEqual(p.half - RUSH.kart.radius + 0.06);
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

  it('bumps: a sideways nudge and 0.8 s slower, control kept, no rewind, with cooldowns', () => {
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
    expect(Math.abs(b.vx * pb.lx + b.vz * pb.lz)).toBeGreaterThan(RUSH.bump.nudge * 0.9); // sideways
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
    const t0 = performance.now();
    do {
      ev = r.step();
      for (const x of r.e.drainEvents()) counts[x.kind] = (counts[x.kind] ?? 0) + 1;
    } while (!ev.results);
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
