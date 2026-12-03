import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ROUND, RoundEngine, SIM_DT, buildSchedule, getStage, graceFor, newRoundPlayer, rankPlayers, segmentAt, shuffled, thawTime,
  type RoundEvents, type RoundPlayer,
} from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
const load = (p: string) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const geo = getStage().geometry; // from the approved stage metadata

describe('signal schedule (spec §3)', () => {
  it('is seeded, contiguous and inside the spec ranges', () => {
    const a = buildSchedule(42), b = buildSchedule(42), c = buildSchedule(43);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a[0].signal).toBe('green');
    expect(a[0].end - a[0].start).toBeGreaterThanOrEqual(ROUND.firstGreenMinS);
    for (let i = 0; i < a.length; i++) {
      const s = a[i], len = s.end - s.start;
      if (i > 0) expect(s.start).toBeCloseTo(a[i - 1].end, 6);
      if (s.signal === 'green') { expect(len).toBeGreaterThanOrEqual(ROUND.greenMinS); expect(len).toBeLessThanOrEqual(ROUND.greenMaxS); }
      expect(s.signal).not.toBe('warning'); // decision 037: no warning segment
      if (s.signal === 'red') { expect(len).toBeGreaterThanOrEqual(ROUND.redMinS); expect(len).toBeLessThanOrEqual(ROUND.redMaxS); }
      // every red comes straight after a green, with no warning in between (decision 037)
      if (s.signal === 'red') expect(a[i - 1].signal).toBe('green');
    }
    expect(a[a.length - 1].end).toBeGreaterThanOrEqual(ROUND.roundS);
  });

  it('grace window is 0.4 s plus latency, capped at 0.6 s (decision 037)', () => {
    expect(graceFor(0)).toBeCloseTo(0.4);
    expect(graceFor(0.1)).toBeCloseTo(0.5);
    expect(graceFor(2)).toBeCloseTo(0.6);
  });

  it('shuffles rows deterministically per seed', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    expect(shuffled(ids, 7)).toEqual(shuffled(ids, 7));
    expect(shuffled(ids, 7)).not.toEqual(ids);
    expect([...shuffled(ids, 7)].sort()).toEqual([...ids].sort());
  });
});

function runTo(engine: RoundEngine, players: RoundPlayer[], from: number, to: number, move: (p: RoundPlayer, t: number) => number) {
  const ev: RoundEvents = { spotted: [], finished: [] };
  for (let t = from; t < to; t += SIM_DT) {
    const e = engine.tick(t, players);
    ev.spotted.push(...e.spotted);
    for (const p of players) {
      if (!engine.canMove(p)) continue;
      const v = move(p, t - engine.goTime);
      const dz = -v * SIM_DT;
      p.z += dz;
      engine.afterMove(p, 0, dz, SIM_DT, ev);
    }
  }
  return ev;
}

describe('round engine (spec §4–§5)', () => {
  const setup = () => {
    const players = ['a', 'b', 'c'].map((id, i) => newRoundPlayer(id, i, 1, 0, 0));
    const engine = new RoundEngine(geo);
    engine.start(players, { seed: 99, roundS: 30, briefingS: 1 });
    return { engine, players };
  };

  it('walks through briefing, countdown, active, results, lobby', () => {
    const { engine, players } = setup();
    expect(engine.phase).toBe('briefing');
    engine.tick(1.01, players); expect(engine.phase).toBe('countdown');
    engine.tick(4.02, players); expect(engine.phase).toBe('active');
    expect(engine.signal()).toBe('green');
    const e = engine.tick(4.02 + 30.01, players);
    expect(engine.phase).toBe('results');
    expect(e.results).toHaveLength(3);
    engine.tick(4.02 + 30.01 + ROUND.resultsS + 0.01, players);
    expect(engine.phase).toBe('lobby');
  });

  it('assigns distinct spawns in a shuffled order', () => {
    const { players } = setup();
    expect(new Set(players.map((p) => p.spawn)).size).toBe(3);
  });

  it('spots movement during red after the grace window, never during green, warning or the grace', () => {
    const { engine, players } = setup();
    runTo(engine, players, 0, 4.1, () => 0); // briefing + countdown
    expect(engine.phase).toBe('active'); // goTime is known from here on
    const sched = engine.schedule;
    const firstRed = sched.find((s) => s.signal === 'red')!;
    // a: moves only during green (stops at warning start). b: keeps moving into red. c: moves only during the grace window.
    const ev = runTo(engine, players, 4.1, engine.goTime + firstRed.end - 0.1, (p, t) => {
      const seg = segmentAt(sched, t)!;
      if (p.id === 'a') return seg.signal === 'green' ? 4 : 0;
      if (p.id === 'b') return 4;
      if (p.id === 'c') return seg.signal === 'red' && t - seg.start < 0.2 ? 4 : 0;
      return 0;
    });
    expect(ev.spotted).toEqual(['b']);
    expect(players.find((p) => p.id === 'a')!.status).toBe('active');
    expect(players.find((p) => p.id === 'c')!.status).toBe('active');
  });

  it('decision 054: a caught player is frozen, not eliminated, and thaws 2 s after the next GO', () => {
    const { engine, players } = setup();
    engine.tick(1.01, players); engine.tick(4.02, players);
    const sched = engine.schedule;
    const firstRed = sched.find((s) => s.signal === 'red')!;
    const b = players.find((p) => p.id === 'b')!;
    const ev = runTo(engine, players, 4.1, engine.goTime + firstRed.end - 0.1, (p) => (p.id === 'b' ? 4 : 0));
    expect(ev.spotted).toEqual(['b']);
    expect(b.status).toBe('active');
    expect(b.catches).toBe(1);
    expect(b.frozenUntil).toBeCloseTo(engine.goTime + firstRed.end + ROUND.freezeS, 5);
    // Still frozen when GO comes back, and for 2 s after it; free just after.
    engine.tick(engine.goTime + firstRed.end + 0.05, players);
    expect(engine.canMove(b)).toBe(false);
    engine.tick(engine.goTime + firstRed.end + ROUND.freezeS - 0.05, players);
    expect(engine.canMove(b)).toBe(false);
    engine.tick(engine.goTime + firstRed.end + ROUND.freezeS + 0.01, players);
    expect(engine.canMove(b)).toBe(true);
    expect(engine.phase).toBe('active'); // a frozen player keeps the round going (nobody is out)
  });

  it('decision 054: thawTime counts from the next GO, or from now if it is already green', () => {
    const sched = buildSchedule(5, 60);
    const red = sched.find((s) => s.signal === 'red')!;
    expect(thawTime(sched, 10, 10 + red.start + 0.5)).toBeCloseTo(10 + red.end + ROUND.freezeS, 5);
    expect(thawTime(sched, 10, 10 + 0.5)).toBeCloseTo(10 + 0.5 + ROUND.freezeS, 5);
  });

  it('decision 054: a browser\'s own caught report counts only during (or just after) a red light', () => {
    const { engine, players } = setup();
    engine.tick(1.01, players); engine.tick(4.02, players);
    const sched = engine.schedule;
    const firstRed = sched.find((s) => s.signal === 'red')!;
    const a = players[0];
    const ev: RoundEvents = { spotted: [], finished: [] };
    engine.tick(engine.goTime + 1, players);
    expect(engine.reportCaught(a, ev)).toBe(false); // green: ignored
    engine.tick(engine.goTime + firstRed.start + 0.5, players);
    expect(engine.reportCaught(a, ev)).toBe(true);
    expect(engine.reportCaught(a, ev)).toBe(false); // already frozen
    expect(ev.spotted).toEqual([a.id]);
    expect(a.frozenUntil).toBeCloseTo(engine.goTime + firstRed.end + ROUND.freezeS, 5);
    // A report that lands just after the red ended, for a catch made during it, still waits for that GO.
    const b = players[1];
    engine.tick(engine.goTime + firstRed.end + 0.3, players);
    expect(engine.reportCaught(b, ev, firstRed.end - 0.2)).toBe(true);
    expect(b.frozenUntil).toBeCloseTo(engine.goTime + firstRed.end + ROUND.freezeS, 5);
    // ... and the catch is timed in the red it happened in, not in the green the report arrived in
    expect(ev.spotAt?.[b.id]).toBeCloseTo(firstRed.end - 0.2, 5);
    expect(ev.spotAt?.[a.id]).toBeCloseTo(firstRed.start + 0.5, 5); // reported during the red: timed when it arrived
  });

  it('decision 054: the room backstop catches a reported walk through a red light, but not the reaction time', () => {
    const { engine, players } = setup();
    engine.tick(1.01, players); engine.tick(4.02, players);
    const firstRed = engine.schedule.find((s) => s.signal === 'red')!;
    const a = players[0];
    const ev: RoundEvents = { spotted: [], finished: [] };
    for (let t = firstRed.start; t < firstRed.start + ROUND.backstopGraceS - 0.05; t += SIM_DT) {
      engine.tick(engine.goTime + t, players);
      engine.backstop(a, 4 * SIM_DT, ev);
    }
    expect(ev.spotted).toEqual([]);
    for (let t = firstRed.start + ROUND.backstopGraceS; t < firstRed.end - 0.05; t += SIM_DT) {
      engine.tick(engine.goTime + t, players);
      engine.backstop(a, 4 * SIM_DT, ev);
    }
    expect(ev.spotted).toEqual([a.id]);
  });

  it('ranks finishers by time, then progress, then spotted (latest first)', () => {
    const mk = (id: string, z: number, status: RoundPlayer['status'], ft = -1, st = -1) =>
      Object.assign(newRoundPlayer(id, 0, 1, 0, z), { status, finishTime: ft, spotTime: st });
    const order = rankPlayers([
      mk('slowFinish', -161, 'finished', 70), mk('fastFinish', -161, 'finished', 55),
      mk('far', -120, 'active'), mk('near', -10, 'active'),
      mk('spottedEarly', -30, 'spotted', -1, 10), mk('spottedLate', -5, 'spotted', -1, 40),
    ], geo).map((p) => p.id);
    expect(order).toEqual(['fastFinish', 'slowFinish', 'far', 'near', 'spottedLate', 'spottedEarly']);
  });
});
