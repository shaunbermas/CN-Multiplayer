// Decision 045 (owner, 25 Nov 2026): 01 Red Light, Green Light, 02 Agawan Base, 03 The Hunt. Decision 060 (owner,
// 14 Dec 2026): Stage 03 is now Christmas Rush; The Hunt is kept (code, assets, id, tests) but out of the order.
import { describe, expect, it } from 'vitest';
import { AGAWAN_ENABLED, AGAWAN_STAGE_ID, HUNT, RUSH_STAGE_ID, MATCH_ORDER, Match, OFFICIAL_ORDER, STARTABLE_STAGES, getStage, resolveStageId, stageNumber } from '../src/index.ts';

describe('stage order (decisions 045 and 060)', () => {
  it('numbers stages by the official order: Christmas Rush is Stage 03, Agawan Base Stage 02; The Hunt keeps its number', () => {
    expect(OFFICIAL_ORDER).toEqual(['STAGE_01_RED_LIGHT', 'STAGE_02_AGAWAN_BASE', 'STAGE_03_CHRISTMAS_RUSH']);
    expect(stageNumber(RUSH_STAGE_ID)).toBe(3);
    expect(getStage(RUSH_STAGE_ID).name).toBe('Christmas Rush');
    expect(HUNT.id).toBe('STAGE_03_THE_HUNT');
    expect(getStage('STAGE_01_RED_LIGHT').number).toBe(1);
    expect(stageNumber(AGAWAN_STAGE_ID)).toBe(2);
    expect(getStage(HUNT.id).number).toBe(3);
    expect(getStage(HUNT.id).name).toBe('The Hunt');
    expect(getStage(HUNT.id).rules).toBe('hide_and_hunt');
  });

  it('still accepts the old Hunt id (saved menu picks, older pages)', () => {
    expect(resolveStageId('STAGE_02_THE_HUNT')).toBe(HUNT.id);
    expect(getStage('STAGE_02_THE_HUNT').id).toBe(HUNT.id);
    expect(stageNumber('STAGE_02_THE_HUNT')).toBe(3);
    // The Hunt is out of the match order: a saved pick of it starts the match at Stage 01 instead
    expect(MATCH_ORDER).not.toContain(HUNT.id);
    expect(STARTABLE_STAGES).not.toContain(HUNT.id);
    const m = new Match(['STAGE_01_RED_LIGHT', 'STAGE_02_AGAWAN_BASE', HUNT.id]);
    m.startAt('STAGE_02_THE_HUNT');
    expect(m.stageId).toBe(HUNT.id);
  });

  it('plays Agawan Base as Stage 02 now that it is switched on, with no stand-in replay', () => {
    expect(AGAWAN_ENABLED).toBe(true);
    expect(MATCH_ORDER).toEqual(['STAGE_01_RED_LIGHT', 'STAGE_02_AGAWAN_BASE', 'STAGE_03_CHRISTMAS_RUSH']);
    expect(STARTABLE_STAGES).toEqual(MATCH_ORDER);
    expect(new Set(MATCH_ORDER).size).toBe(MATCH_ORDER.length);
  });
});
