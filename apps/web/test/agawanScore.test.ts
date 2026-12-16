import { describe, expect, it } from 'vitest';
import { CHORD, HARMONY, MELODY, ROOT, TEMPO } from '../src/stages/agawan/agawanScore.ts';

// D harmonic and natural minor (the theme borrows C# for the A chord and C as a passing note).
const SCALE = new Set([2, 4, 5, 7, 9, 10, 0, 1]);

describe('Agawan Base theme score', () => {
  it('has 16 bars of melody and harmony', () => {
    expect(MELODY).toHaveLength(16);
    expect(HARMONY).toHaveLength(16);
  });
  it('fits every bar in 4/4 with no overlapping notes', () => {
    for (const bar of MELODY) {
      let end = 0;
      for (const [start, , len] of bar) {
        expect(start).toBeGreaterThanOrEqual(end);
        expect(start * 4).toBe(Math.round(start * 4)); // on a sixteenth, so the scheduler plays it
        end = start + len;
      }
      expect(end).toBeLessThanOrEqual(4);
    }
  });
  it('stays in D minor and in a playable range', () => {
    for (const bar of MELODY) for (const [, m] of bar) { expect(SCALE.has(m % 12)).toBe(true); expect(m).toBeGreaterThanOrEqual(62); expect(m).toBeLessThanOrEqual(81); }
    for (const notes of Object.values(CHORD)) for (const m of notes) expect(SCALE.has(m % 12)).toBe(true);
    for (const m of Object.values(ROOT)) expect(440 * Math.pow(2, (m - 69) / 12)).toBeGreaterThan(90); // audible on laptop speakers
  });
  it('drives faster when tense', () => {
    expect(TEMPO.tense).toBeGreaterThan(TEMPO.play);
    expect(TEMPO.lobby).toBeLessThanOrEqual(TEMPO.play);
  });
});
