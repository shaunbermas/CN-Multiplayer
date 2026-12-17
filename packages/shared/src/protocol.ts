// WebSocket protocol between the browser and the room (a Cloudflare Durable Object, ADR 0002).
// JSON text frames. Decision 054 (owner, 27 Nov 2026: "make it player-sided ... in all stages"): each browser moves
// its own contestant and reports its position (`pos`); the room checks every report (speed, walls, phase) and owns
// signals, captures, hits and results. In Stage 01 the browser also catches itself moving in a red light (`caught`),
// with a loose room backstop. The older `input` message (the room simulates the move) still works: bots and tests.
import type { Phase, Placing, PlayerStatus, Signal } from './round.ts';
import type { Mode } from './tournament.ts';
import type { Emote } from './contestantColorways.ts';
import type { Standing } from './match.ts';
import type { HuntPrivate, HuntPublic } from './hunt/hunt.ts';
import type { TeamSlot, TeamsView } from './teams.ts';
import type { AgawanEvent, AgawanPrivate, AgawanPublic } from './agawan/agawan.ts';
import type { TeamStageResult, TeamStanding } from './teamChampionship.ts';
import type { RushEvent, RushPublic } from './rush/rush.ts';

/** Team championship board (v11): standings and the result of the stage just played. */
export interface TeamBoard { standings: TeamStanding[]; stage: TeamStageResult | null; /** Stage ids in match order (column headings). */ order: string[] }

/** v7 (Stage 01 refinement): bots, collisions (knock-down timer in snapshots), multi-stage match with points.
 *  v8 (The Hunt): input flags, stage actions, per-player Hunt state, filtered snapshots, reconnect by key, start stage.
 *  v9 (Agawan Base teams, decision 045): team messages and the `teams` view in welcome and team updates.
 *  v10 (Agawan Base play): hold-E interaction, public scores and prisoners, per-player `ag` state, stage feed events.
 *  v11 (team championship): results and standings carry the team board (3 / 2 / 1 per stage) in matches with teams.
 *  v12 (decision 047): the host's picked stage is the lobby (`lobby` message), team mode and colours, Agawan health
 *      and base capture state.
 *  v13 (decision 049): 2 or 3 teams (`team` count action, `count` in the teams view); no prison timer (prisoners carry
 *      seconds held, the private state `heldS`); `match.champion` marks a match that plays all three stages.
 *  v14 (decision 050): a lobby between stages (`match.between`); the host's start continues the match.
 *  v15 (decision 054): player-side movement (`pos`, teleport epoch `tp` in rows), Stage 01 `caught` reports and the
 *      freeze (frozen-until in rows) instead of elimination.
 *  v16 (decision 060, Christmas Rush): kart races. `pos` reports carry the kart's heading as yaw and the boost flag
 *      (k & 2); bots and input-only clients send mx = steer, mz = throttle; public `rush` race state; `rush` events
 *      (bump, fall, rewind, checkpoint to its own player, finish). Phase 02 (still v16, never released before it):
 *      k & 4 uses the power-up held; public `rush` adds Santa, gift boxes, items held, effects and Icicle Path
 *      patches (decision 086: no decoys); events add item (own player only), use, hit, shield, santa, santaWarn. */
export const PROTOCOL_VERSION = 16;

export interface StartRequestOptions {
  /** Obstacles are always on (decision 031). `false` is honoured only in test rooms (CN_TEST=1). */
  obstacles?: boolean;
  /** Honoured only when the room runs with CN_TEST=1 (deterministic tests). */
  seed?: number;
  roundS?: number;
  briefingS?: number;
  /** Test rooms only: stages in the match (default MATCH.stages) and results length. */
  stages?: number;
  resultsS?: number;
  /** Stage the match starts at (landing page picker; any room). Unknown ids start at Stage 01. */
  startStage?: string;
  /** Test rooms only: go straight to the next stage after the results instead of the between-stages lobby. */
  autoNext?: boolean;
  /** Test rooms only: length of the final results (the ranking), separate from `resultsS`. */
  finalResultsS?: number;
}

/**
 * Team setup in the lobby (v9, Stage 02 · Agawan Base). Players pick a team; the host renames teams, moves players and
 * auto-balances. The server checks every rule. Captains were removed by decision 053.
 */
export type TeamAction =
  | { t: 'team'; a: 'join'; slot: TeamSlot }
  | { t: 'team'; a: 'rename'; slot: TeamSlot; name: string }
  | { t: 'team'; a: 'move'; id: string; slot: TeamSlot }
  | { t: 'team'; a: 'balance' }
  /** v12 (decision 047): host picks shuffle or manual teams, reshuffles, or deals new team colours. */
  | { t: 'team'; a: 'mode'; mode: 'shuffle' | 'manual' }
  | { t: 'team'; a: 'count'; count: 2 | 3 }
  | { t: 'team'; a: 'shuffle' }
  | { t: 'team'; a: 'recolor' };

/** Host-only bot management in the lobby: add some random bots, fill every free slot, or remove them all. */
export type BotAction = { t: 'bots'; action: 'add'; count?: number } | { t: 'bots'; action: 'fill' } | { t: 'bots'; action: 'clear' };

// ---- client -> server
export type ClientMessage =
  /** key: the browser's opaque player key, so a returning player keeps their colourway (protocol v6). */
  | { t: 'join'; v: number; name: string; key?: string }
  /** k: flags (The Hunt): 1 crouch held, 2 sprint requested. */
  | { t: 'input'; seq: number; mx: number; mz: number; yaw: number; k?: number }
  /**
   * v15 (decision 054): the browser's own position after its fixed step `seq`. tp = the teleport epoch the browser
   * has applied (a report made before the room moved the player is dropped). k: The Hunt flags as in `input`;
   * Christmas Rush: 2 boost, 4 use the power-up, 8 the kart flipped (v16).
   */
  | { t: 'pos'; seq: number; x: number; z: number; vx: number; vz: number; yaw: number; tp: number; k?: number }
  /** v15 (decision 054), Stage 01: the browser saw its own player move in a red light (at = seconds since GO). */
  | { t: 'caught'; at: number }
  /** The Hunt actions: Pulse Detector (hunter), hold/release capture (hunter), enter/leave a hiding place (hider). */
  | { t: 'act'; a: 'pulse' | 'hide' }
  | { t: 'act'; a: 'capture'; on: boolean }
  /** Agawan Base (v10): hold or release E; the server decides whether it tags, rescues or raids. */
  | { t: 'act'; a: 'interact'; on: boolean }
  | { t: 'respawn' }
  /** Host (v12): the stage picked on the main menu becomes the lobby, so everyone practises where the match starts. */
  | { t: 'lobby'; stage: string }
  | { t: 'start'; opts?: StartRequestOptions }
  | { t: 'skip' }
  | { t: 'probe_ack'; id: number }
  | { t: 'ping'; at: number }
  /** Stage 1.5 lobby: the player is ready (the host can still start at any time). */
  | { t: 'ready'; ready: boolean }
  /** Lobby emote (jump, dive): visual only; the server rebroadcasts it and never moves the player (v6). */
  | { t: 'emote'; e: Emote }
  /** Host: add / fill / clear bots (lobby only, v7). */
  | BotAction
  /** Team setup (lobby only, v9). */
  | TeamAction
  /** Host: skip the rest of the stage results and start the next stage now (v7). */
  | { t: 'next' }
  /**
   * Host: restart. With stage: true (owner, 25 Nov 2026) the stage in progress starts again from its briefing and
   * points from earlier stages are kept; without it the whole match starts again from stage 1 (final results).
   */
  | { t: 'restart'; stage?: boolean }
  /** Host: pause or resume the room (owner, 25 Nov 2026). The whole simulation freezes for everyone. */
  | { t: 'pause'; on: boolean };

// ---- server -> client
export interface RosterEntry { /** Disconnected mid-match, seat kept for a reconnect (v8). */ away?: boolean; id: string; name: string; spawn: number; /** Ready in the lobby (Stage 1.5). */ ready?: boolean; /** Colourway of the shared contestant, unique in the room and kept on reconnect (CW01–CW30; protocol v6). */ colorway: string; /** Server-side bot (v7). */ bot?: boolean }

/**
 * One player in a snapshot: [id, x, z, vx, vz, yaw, ack, status, finishTime, down, frozen, tp].
 * down = seconds of knock-down left (v7). frozen = seconds since GO when the ice thaws, 0 when not frozen (v15).
 * tp = teleport epoch: it changes when the room moves the player itself, so the browser takes the room's position (v15).
 */
export type SnapRow = [string, number, number, number, number, number, number, number, number, number, number, number];

/** Where the room is in its multi-stage match (v7). */
export interface MatchState {
  /** 1-based number of the stage being played (or just finished). */
  stage: number;
  /** Stages in this match. */
  total: number;
  /** Stage results are the last of the match (the final leaderboard is showing). */
  final: boolean;
  /** v13 (decision 049): this match plays every stage from Stage 01, so its final results crown the winners. */
  champion?: boolean;
  /** v14 (decision 050): between stages. The room is in the lobby of the next stage (`stage`); players pick their
   *  options (Agawan teams), ready up, and the host starts the stage. */
  between?: boolean;
}

export interface RoundState {
  phase: Phase;
  signal: Signal;
  /** Seconds left in the current phase; -1 in the lobby. */
  remaining: number;
  /** Seconds since GO during the active phase, else 0. */
  elapsed: number;
  host: string;
  seed: number;
  /** Stage being played (stage registry id). */
  stage: string;
  mode: Mode;
  /** Finishers that end the round early (tournament), or -1 when there is no target. */
  target: number;
  /** The obstacles are active (always, in the lobby too; test rooms may switch them off). */
  obstacles: boolean;
  /** Multi-stage match progress (v7); stage 0 in the lobby before the first match. */
  match: MatchState;
  /** The Hunt public state (v8): head start, hunter ids, hider counts. Never a hider's position. */
  hunt?: HuntPublic;
  /** Agawan Base public state (v10): team scores, prisoners, raid cooldowns, sudden death, team of each player. */
  agawan?: AgawanPublic;
  /** Christmas Rush public race state (v16): checkpoints, progress, finishers, falls, protection. */
  rush?: RushPublic;
  /** The host paused the room: nothing moves and no timer runs (owner, 25 Nov 2026). */
  paused?: boolean;
}

/** One player's line in the stage results (v7: points). */
export type ResultPlacing = Placing & { name: string; points: number; first: boolean; bot?: boolean };

export type ServerMessage =
  | { t: 'welcome'; v: number; id: string; room: string; stage: string; spawn: number; roster: RosterEntry[]; round: RoundState; teams?: TeamsView }
  /** Team setup changed (v9). */
  | { t: 'teams'; teams: TeamsView }
  | { t: 'roster'; roster: RosterEntry[] }
  /**
   * The Hunt snapshots are made per player (v8): rows only for players the receiver may see (line of sight,
   * nobody hidden), and `me` with the receiver's own private stage state. `all` = rows are complete (Stage 01).
   */
  | { t: 'snap'; time: number; rows: SnapRow[]; round: RoundState; me?: HuntPrivate; all?: boolean; /** Agawan Base: your own state (v10). */ ag?: AgawanPrivate }
  /** Agawan Base feed (v10): a tag, rescue, automatic release or base raid; at = seconds since GO. */
  | { t: 'agawan'; ev: AgawanEvent; at: number }
  /** Christmas Rush (v16): a bump, fall, rewind, finish, or (to its own player only) a checkpoint; at = seconds since GO. */
  | { t: 'rush'; ev: RushEvent; at: number }
  | { t: 'results'; roundId: number; stage: string; mode: Mode; placings: ResultPlacing[]; match: MatchState; standings: Standing[]; teams?: TeamBoard }
  /** Overall standings (v7): after each stage and to a player joining mid-match. */
  | { t: 'standings'; match: MatchState; standings: Standing[]; teams?: TeamBoard }
  /** at = seconds since GO, on the server's clock. `other`: the second player of a collision (v7). */
  | { t: 'event'; kind: 'spotted' | 'finished' | 'collision' | 'captured' | 'hazard'; id: string; at: number; other?: string } // hazard: other = 'sweeper' | 'hammer' | 'puncher' (decisions 056, 058)
  | { t: 'probe'; id: number }
  | { t: 'pong'; at: number }
  | { t: 'emote'; id: string; e: Emote }
  | { t: 'error'; code: 'full' | 'version' | 'bad_request' | 'not_host' | 'not_lobby' | 'team'; message: string };

export const STATUS_CODE: Record<PlayerStatus, number> = { active: 0, finished: 1, spotted: 2, waiting: 3, captured: 4 };
export const STATUS_OF: PlayerStatus[] = ['active', 'finished', 'spotted', 'waiting', 'captured'];

/** Close codes used by the room. */
export const CLOSE = { full: 4001, version: 4002, replaced: 4003 } as const;

export const SNAPSHOT_MS = 50; // 20 Hz
export const PROBE_MS = 2000;  // latency probes
export const MAX_MESSAGE_BYTES = 4096;

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function encodeRow(
  id: string, p: { x: number; z: number; vx: number; vz: number; yaw: number; ack: number; status: PlayerStatus; finishTime: number }, down = 0,
  frozen = 0, tp = 0,
): SnapRow {
  return [id, r3(p.x), r3(p.z), r3(p.vx), r3(p.vz), r2(p.yaw), p.ack, STATUS_CODE[p.status], p.finishTime, r2(down), r2(frozen), tp];
}
