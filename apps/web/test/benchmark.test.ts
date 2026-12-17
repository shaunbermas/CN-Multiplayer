import { describe, expect, it } from 'vitest';
import { BUDGET_MS, COST, pickSetting } from '../src/game/benchmark.ts';

// Decision 090: the main-menu graphics check picks the best tier, then the sharpest resolution, that fits the budget.
describe('main-menu graphics check', () => {
  const view = 1440 * 900;
  const dprs = [1.25, 1, 0.85, 0.75];
  it('a fast chip gets High at the sharpest resolution', () => {
    expect(pickSetting(0.4, view, dprs, view)).toEqual({ tier: 'high', dpr: 1.25 });
  });
  it('a middling chip keeps High by lowering the resolution first', () => {
    // 1.3 ms a screen: High at 1.25x would be 1.3 * 1.5625 * 6 = 12.2 ms, at 1x 7.8 ms
    expect(pickSetting(1.3, view, dprs, view)).toEqual({ tier: 'high', dpr: 1 });
  });
  it('a slow chip (old integrated graphics) drops the tier', () => {
    const r = pickSetting(3, view, dprs, view);
    expect(r.tier).not.toBe('high');
    expect((3 * r.dpr * r.dpr * COST[r.tier])).toBeLessThanOrEqual(BUDGET_MS);
  });
  it('anything slower still plays, on Low at the lowest resolution', () => {
    expect(pickSetting(50, view, dprs, view)).toEqual({ tier: 'low', dpr: 0.75 });
  });
  it('scales a measurement taken on fewer pixels', () => {
    expect(pickSetting(0.1, view / 4, dprs, view)).toEqual(pickSetting(0.4, view, dprs, view));
  });
});
