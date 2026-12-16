// Multi-stage match with accumulated points (Stage 01 refinement, owner brief 24 Nov 2026, decision 033).
// Replaces the tournament winner logic (qualifier targets) for the player-facing flow: every player plays every
// stage, each stage awards points, and the overall winner has the most points after the last stage.
// Pure and server-owned: the room records each stage's frozen placings exactly once.
//
// Points per stage (decision 055, owner 2 Dec 2026): placement points in every stage. With N players in the stage,
// 1st place scores N, 2nd N-1, ... and last place 1. The order comes from each stage's own ranking (Stage 01: finish
// order, then progress; Agawan Base: team place, then contribution; The Hunt: its stage score).
//
// Tie-breaker for the overall ranking, in order:
//   1. more points
//   2. more stage wins (first finishes)
//   3. more stages finished
//   4. lower total finish time over the stages they finished
//   5. better place in the last stage played
//   6. earlier to join the room (deterministic last resort, so there is always exactly one winner)
import { ROUND, type Placing } from './round.ts';
import { MATCH_ORDER, OFFICIAL_ORDER, resolveStageId } from './stages.ts';
import { TeamChampionship, type TeamStageResult, type TeamStanding } from './teamChampionship.ts';
import type { TeamSlot } from './teams.ts';

export const MATCH = {
  /**
   * Stages in one match: every stage in MATCH_ORDER once (decision 045: 01 Red Light, 02 Agawan Base, 03 The Hunt;
   * while Agawan Base is switched off, Stage 01 then The Hunt). No stage is replayed as a stand-in.
   */
  stages: MATCH_ORDER.length,
  /** Timings come from ROUND (round.ts), the one block where every game length is tuned. */
  stageResultsS: ROUND.stageResultsS,
  finalResultsS: ROUND.finalResultsS,
  /** Decision 049: the winner ceremony after a full match (confetti, podium, then the full list) stays longer. */
  championResultsS: ROUND.championResultsS,
  nextBriefingS: ROUND.nextBriefingS,
} as const;

/** Stage order for a match of `n` stages: the given stages in order, repeating when n is longer. */
export function matchOrder(n: number = MATCH.stages, available: string[] = MATCH_ORDER): string[] {
  const count = Math.max(1, Math.min(10, Math.floor(n)));
  return Array.from({ length: count }, (_, i) => available[i % available.length]);
}

export interface StageScore {
  id: string;
  place: number;
  status: Placing['status'];
  finishTime: number;
  /** Points awarded for this stage. */
  points: number;
  /** This player was the stage's first finisher. */
  first: boolean;
}

/** Decision 055: placement points. 1st of N scores N, last scores 1 (0 for an invalid place). */
export function placementPoints(place: number, players: number): number {
  if (!(place >= 1) || place > players) return 0;
  return players - Math.floor(place) + 1;
}

/** Points for one stage from placings already in rank order (each stage's own ranking). Exactly one stage win at most. */
export function scoreStage(placings: Placing[]): StageScore[] {
  const n = placings.length;
  // Stages with their own rules (Agawan Base) name the stage win; otherwise it is the first finisher by server time.
  const ruled = placings.some((p) => typeof p.points === 'number' || typeof p.first === 'boolean');
  let firstId: string | null = null;
  if (ruled) firstId = placings.find((p) => p.first)?.id ?? null;
  else {
    let best = Infinity;
    for (const p of placings) if (p.status === 'finished' && p.finishTime < best) { best = p.finishTime; firstId = p.id; }
  }
  return placings.map((p, i) => ({ id: p.id, place: i + 1, status: p.status, finishTime: p.finishTime, points: placementPoints(i + 1, n), first: p.id === firstId }));
}

export interface Standing {
  id: string;
  name: string;
  /** 1-based overall rank after tie-breakers. */
  rank: number;
  points: number;
  wins: number;
  finishes: number;
  /** Sum of finish times over finished stages (s). */
  timeSum: number;
  /** Place in the last stage this player played, or 99. */
  lastPlace: number;
  stagesPlayed: number;
  bot: boolean;
  /** The player has left the room (kept so their points stay on the board). */
  left: boolean;
  /** Points per stage, in stage order (null = did not play that stage). */
  perStage: (number | null)[];
  /** Points gained in the most recent stage (null = did not play it). */
  last: number | null;
}

interface Entry {
  id: string; name: string; joinOrder: number; bot: boolean; left: boolean;
  points: number; wins: number; finishes: number; timeSum: number; lastPlace: number; stagesPlayed: number;
  perStage: (number | null)[];
}

export interface PlayerRef { id: string; name: string; joinOrder: number; bot?: boolean }

export class Match {
  readonly order: string[];
  /** 0-based index of the current (or last played) stage. */
  index = 0;
  private recorded = new Set<number>();
  private entries = new Map<string, Entry>();
  /** Scores of each recorded stage, in order. */
  readonly stageScores: StageScore[][] = [];

  /** Team championship (matches with teams, i.e. with Agawan Base in them): 3 / 2 / 1 per stage. */
  champ: TeamChampionship | null = null;
  /** The team result of the most recently recorded stage. */
  lastTeamStage: TeamStageResult | null = null;
  /** How the board looked before the last recorded stage, so a retry of that stage can take its points back. */
  private beforeLast: { stageNo: number; entries: Entry[]; team: TeamStageResult | null; lastTeamStage: TeamStageResult | null } | null = null;

  constructor(order: string[] = matchOrder()) { this.order = order.length ? order : matchOrder(); }

  /** This match crowns a team champion (teams were required at the start). */
  enableTeams(): void { this.champ ??= new TeamChampionship(this.order); }

  /** Team standings, or null for a match without teams. */
  teamStandings(): TeamStanding[] | null { return this.champ?.standings() ?? null; }

  /** Start the match at a later stage (landing page picker); earlier stages are not played (null points). */
  startAt(stageId: string): void {
    const i = this.order.indexOf(resolveStageId(stageId));
    if (i > 0) { this.index = i; this.startIndex = i; }
  }

  /** Index the match started at (0 = Stage 01). */
  startIndex = 0;

  /**
   * Decision 049 (owner, 26 Nov 2026): the winner ceremony (podium, confetti) is only for a match that played every
   * stage, from Stage 01 to the last one. A shorter match (a later start, a test match) ends on the plain results.
   */
  get fullRun(): boolean { return this.startIndex === 0 && OFFICIAL_ORDER.every((s) => this.order.includes(s)); }

  get stageId(): string { return this.order[Math.min(this.index, this.order.length - 1)]; }
  get total(): number { return this.order.length; }
  /** The stage being played (or just finished) is the last one. */
  get isFinal(): boolean { return this.index >= this.order.length - 1; }
  get completedStages(): number { return this.stageScores.length; }

  /** Make sure a player has a row (joined mid-match: zero points for the stages they missed). */
  ensure(p: PlayerRef): void {
    const e = this.entries.get(p.id);
    if (e) { e.name = p.name; e.left = false; return; }
    this.entries.set(p.id, {
      id: p.id, name: p.name, joinOrder: p.joinOrder, bot: !!p.bot, left: false,
      points: 0, wins: 0, finishes: 0, timeSum: 0, lastPlace: 99, stagesPlayed: 0, perStage: this.order.map(() => null),
    });
  }

  /** A player left: their points stay on the board, marked as left. */
  markLeft(id: string): void { const e = this.entries.get(id); if (e) e.left = true; }

  /** Remove a bot entirely (bots removed in the lobby before a match do not belong on the board). */
  forget(id: string): void { this.entries.delete(id); }

  /**
   * Record one stage's frozen placings. Idempotent per roundId: a second call with the same round changes
   * nothing and returns null (no duplicate awards). Returns the stage scores otherwise.
   */
  record(roundId: number, placings: Placing[], players: PlayerRef[], roster?: Record<string, TeamSlot>): StageScore[] | null {
    if (this.recorded.has(roundId)) return null;
    this.recorded.add(roundId);
    for (const p of players) this.ensure(p);
    const scores = scoreStage(placings);
    const stageNo = this.index;
    this.beforeLast = {
      stageNo, entries: [...this.entries.values()].map((e) => ({ ...e, perStage: [...e.perStage] })),
      team: this.champ?.stages[stageNo] ?? null, lastTeamStage: this.lastTeamStage,
    };
    for (const s of scores) {
      const e = this.entries.get(s.id);
      if (!e) continue;
      e.points += s.points;
      e.perStage[stageNo] = s.points;
      e.stagesPlayed++;
      e.lastPlace = s.place;
      if (s.first) e.wins++;
      if (s.status === 'finished') { e.finishes++; if (s.finishTime >= 0) e.timeSum += s.finishTime; }
    }
    this.stageScores[stageNo] = scores;
    if (this.champ && roster) this.lastTeamStage = this.champ.record(stageNo, this.stageId, scores, placings, roster);
    return scores;
  }

  /**
   * Retry the stage just played (owner, 16 Dec 2026): take back the points the last recorded stage gave, so its
   * replay replaces its result instead of adding to it. Only the current stage, and only once per recording.
   * Returns false when there is nothing to take back.
   */
  undoLastStage(): boolean {
    const b = this.beforeLast;
    if (!b || b.stageNo !== this.index) return false;
    this.entries = new Map(b.entries.map((e) => [e.id, { ...e, perStage: [...e.perStage] }]));
    this.stageScores.length = b.stageNo;
    if (this.champ) this.champ.stages[b.stageNo] = b.team;
    this.lastTeamStage = b.lastTeamStage;
    this.beforeLast = null;
    return true;
  }

  /** Move to the next stage; returns false when the match is over. */
  advance(): boolean {
    if (this.isFinal) return false;
    this.index++;
    return true;
  }

  /** Overall ranking with the documented tie-breakers. */
  standings(): Standing[] {
    const last = this.stageScores.length - 1;
    const rows = [...this.entries.values()].sort(compareEntries);
    return rows.map((e, i) => ({
      id: e.id, name: e.name, rank: i + 1, points: e.points, wins: e.wins, finishes: e.finishes,
      timeSum: Math.round(e.timeSum * 1000) / 1000, lastPlace: e.lastPlace, stagesPlayed: e.stagesPlayed, bot: e.bot, left: e.left,
      perStage: [...e.perStage], last: last >= 0 ? e.perStage[last] ?? null : null,
    }));
  }

  /** The overall leader (winner once the match is over), or null with no players. */
  leader(): Standing | null { return this.standings()[0] ?? null; }
}

function compareEntries(a: Entry, b: Entry): number {
  return b.points - a.points
    || b.wins - a.wins
    || b.finishes - a.finishes
    || a.timeSum - b.timeSum
    || a.lastPlace - b.lastPlace
    || a.joinOrder - b.joinOrder;
}

/** Which tie-breaker separated two neighbouring standings (for the winner card); null when points differ. */
export function tieBreakReason(a: Standing, b: Standing | undefined): string | null {
  if (!b || a.points !== b.points) return null;
  if (a.wins !== b.wins) return 'more stage wins';
  if (a.finishes !== b.finishes) return 'more stages finished';
  if (a.timeSum !== b.timeSum) return 'faster total finish time';
  if (a.lastPlace !== b.lastPlace) return 'better place in the last stage';
  return 'joined the room first';
}
