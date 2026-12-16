// Stage 01 refinement: accumulated points across stages (packages/shared/src/match.ts).
import { describe, expect, it } from 'vitest';
import { MATCH, Match, matchOrder, placementPoints, scoreStage, tieBreakReason, type Placing } from '../src/index.ts';

const pl = (id: string, place: number, status: Placing['status'], finishTime = -1): Placing => ({ id, place, status, finishTime, progress: 0, qualified: false });
const refs = (ids: string[]) => ids.map((id, i) => ({ id, name: id.toUpperCase(), joinOrder: i }));

describe('stage points', () => {
  it('decision 055: placement points, 1st of N scores N and last scores 1', () => {
    const s = scoreStage([pl('a', 1, 'finished', 40.1), pl('b', 2, 'finished', 44), pl('c', 3, 'active'), pl('d', 4, 'spotted')]);
    expect(s.map((x) => [x.id, x.points, x.first])).toEqual([['a', 4, true], ['b', 3, false], ['c', 2, false], ['d', 1, false]]);
    const ten = scoreStage(Array.from({ length: 10 }, (_, i) => pl(`p${i}`, i + 1, 'active')));
    expect(ten.map((x) => x.points)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(placementPoints(1, 30)).toBe(30);
    expect(placementPoints(30, 30)).toBe(1);
    expect(placementPoints(31, 30)).toBe(0);
  });

  it('stages with their own ranking (Agawan Base, The Hunt) are scored by that order, not by their own point values', () => {
    const s = scoreStage([{ ...pl('a', 1, 'finished'), points: 2, first: true }, { ...pl('b', 2, 'finished'), points: 2 }, { ...pl('c', 3, 'active'), points: 0 }]);
    expect(s.map((x) => [x.id, x.points, x.first])).toEqual([['a', 3, true], ['b', 2, false], ['c', 1, false]]);
  });

  it('awards first place to exactly one player, by the server finish time', () => {
    const s = scoreStage([pl('b', 1, 'finished', 41), pl('a', 2, 'finished', 41.5), pl('c', 3, 'finished', 41.5)]);
    expect(s.filter((x) => x.first)).toHaveLength(1);
    expect(s.find((x) => x.first)!.id).toBe('b');
    expect(scoreStage([pl('a', 1, 'spotted')]).every((x) => !x.first && x.points === 1)).toBe(true);
  });
});

describe('match', () => {
  it('plays the official order with no stand-in replay (decision 060: 01 Red Light, 02 Agawan Base, 03 Christmas Rush)', () => {
    expect(matchOrder()).toEqual(['STAGE_01_RED_LIGHT', 'STAGE_02_AGAWAN_BASE', 'STAGE_03_CHRISTMAS_RUSH']);
    expect(MATCH.stages).toBe(3);
    expect(matchOrder(3, ['S1', 'S2'])).toEqual(['S1', 'S2', 'S1']);
    const m = new Match(['S1', 'S2']);
    expect(m.isFinal).toBe(false);
    expect(m.advance()).toBe(true);
    expect(m.isFinal).toBe(true);
    expect(m.advance()).toBe(false);
  });

  it('accumulates points across stages and keeps eliminated players\' earlier points', () => {
    const m = new Match(['S', 'S', 'S']);
    m.record(1, [pl('a', 1, 'finished', 40), pl('b', 2, 'finished', 45), pl('c', 3, 'spotted')], refs(['a', 'b', 'c']));
    m.advance();
    m.record(2, [pl('b', 1, 'finished', 39), pl('a', 2, 'spotted'), pl('c', 3, 'finished', 50)], refs(['a', 'b', 'c']));
    m.advance();
    m.record(3, [pl('c', 1, 'finished', 38), pl('a', 2, 'finished', 41), pl('b', 3, 'active')], refs(['a', 'b', 'c']));
    const st = m.standings();
    // Three players each stage: 3 / 2 / 1 by place.
    expect(Object.fromEntries(st.map((s) => [s.id, s.points]))).toEqual({ a: 7, b: 6, c: 5 });
    expect(st.find((s) => s.id === 'a')!.perStage).toEqual([3, 2, 2]);
  });

  it('retry stage: takes back only the last stage\'s points, so the replay replaces them (owner, 16 Dec 2026)', () => {
    const m = new Match(['S', 'S']);
    m.record(1, [pl('a', 1, 'finished', 40), pl('b', 2, 'finished', 45)], refs(['a', 'b']));
    m.advance();
    m.record(2, [pl('a', 1, 'finished', 40), pl('b', 2, 'spotted')], refs(['a', 'b']));
    expect(m.undoLastStage()).toBe(true);
    expect(m.undoLastStage()).toBe(false); // once per recording
    let st = Object.fromEntries(m.standings().map((s) => [s.id, s]));
    expect(st.a.points).toBe(2); expect(st.b.points).toBe(1);
    expect(st.a.perStage).toEqual([2, null]); expect(st.a.wins).toBe(1); expect(st.a.stagesPlayed).toBe(1);
    expect(m.completedStages).toBe(1);
    // The replay is recorded in the same slot and counts once.
    m.record(3, [pl('b', 1, 'finished', 38), pl('a', 2, 'finished', 41)], refs(['a', 'b']));
    st = Object.fromEntries(m.standings().map((s) => [s.id, s]));
    expect(st.a.points).toBe(3); expect(st.b.points).toBe(3);
    expect(st.b.perStage).toEqual([1, 2]); expect(st.b.stagesPlayed).toBe(2);
  });

  it('records a stage exactly once (no duplicate awards)', () => {
    const m = new Match(['S']);
    const placings = [pl('a', 1, 'finished', 40)];
    expect(m.record(7, placings, refs(['a']))).not.toBeNull();
    expect(m.record(7, placings, refs(['a']))).toBeNull();
    expect(m.standings()[0].points).toBe(1);
  });

  it('breaks ties: points, then stage wins, finishes, total time, last place, join order', () => {
    const m = new Match(['S', 'S']);
    // Stage 1 (3 players): a 3, b 2, c 1. Stage 2 (4 players): x 4, c 3, b 2, a 1 (caught).
    // Totals: a 4, x 4, b 4, c 4. a and x have one win each; x has the faster finish time; b beats c on time.
    m.record(1, [pl('a', 1, 'finished', 40), pl('b', 2, 'finished', 41), pl('c', 3, 'finished', 43)], refs(['a', 'b', 'c']));
    m.advance();
    m.record(2, [pl('x', 1, 'finished', 30), pl('c', 2, 'finished', 44), pl('b', 3, 'finished', 45), pl('a', 4, 'spotted')], refs(['a', 'b', 'c', 'x']));
    const st = m.standings();
    expect(st.map((s) => s.points)).toEqual([4, 4, 4, 4]);
    expect(st.map((s) => s.id)).toEqual(['x', 'a', 'b', 'c']);
    expect(tieBreakReason(st[0], st[1])).toBe('faster total finish time');
    expect(tieBreakReason(st[1], st[2])).toBe('more stage wins');
    expect(tieBreakReason(st[2], st[3])).toBe('faster total finish time');
    expect(st.map((s) => s.rank)).toEqual([1, 2, 3, 4]);
  });

  it('a late joiner starts at zero; a leaver keeps their points, marked as left', () => {
    const m = new Match(['S', 'S']);
    m.record(1, [pl('a', 1, 'finished', 40)], refs(['a']));
    m.ensure({ id: 'late', name: 'Late', joinOrder: 5 });
    m.markLeft('a');
    const st = m.standings();
    expect(st.find((s) => s.id === 'late')).toMatchObject({ points: 0, perStage: [null, null] });
    expect(st.find((s) => s.id === 'a')).toMatchObject({ points: 1, left: true });
  });
});
