// The contract between the room (apps/server/src/room.ts) and a stage's rules engine (intelligence doc 09, A3).
// Stage 01's RoundEngine (Red Light, Green Light) and Stage 03's HuntEngine (The Hunt) both implement it, and the
// room builds a NEW engine for every stage it starts (loadStage), so no timer, role or capture survives a stage
// change. Stage 02 (Agawan Base) adds a third implementation and Stage 03 (Christmas Rush, RushEngine) a fourth: karts,
// which bring their own movement (move), report flags, kart-to-kart contacts and lobby road checks.
import type { Phase, Placing, RoundEvents, RoundPlayer, Signal, SignalSegment, StartOptions } from './round.ts';
import type { Mode } from './tournament.ts';
import type { Rect } from './stage.ts';

export interface StageEngine {
  readonly rules: 'red_light_green_light' | 'hide_and_hunt' | 'agawan_base' | 'kart_race';
  phase: Phase;
  phaseEnd: number;
  now: number;
  seed: number;
  mode: Mode;
  target: number;
  obstacles: boolean;
  goTime: number;
  /** Red Light signal schedule (empty for stages without signals). */
  schedule: SignalSegment[];
  lastResults: Placing[];
  start(players: RoundPlayer[], opts: StartOptions): Map<string, number>;
  skip(id: string, playerIds: string[]): void;
  signal(): Signal;
  canMove(p: RoundPlayer): boolean;
  afterMove(p: RoundPlayer, dx: number, dz: number, dt: number, ev: RoundEvents): void;
  tick(now: number, players: RoundPlayer[]): RoundEvents;
  remaining(): number;
  /** Speed multiplier for a player's next movement step (sprint, crouch); 1 by default. */
  speedScale?(p: RoundPlayer): number;
  /** Extra collision walls right now (The Hunt: the hunter gates during the head start). */
  extraWalls?(): Rect[];
  /** Report and input flags (The Hunt: crouch / sprint; Christmas Rush: 2 = boost). */
  applyFlags?(p: RoundPlayer, flags: number, moving: boolean): void;
  /** The stage moves a simulated player itself (Christmas Rush karts: mx = steer, mz = throttle) instead of walking. */
  move?(p: RoundPlayer, input: { mx: number; mz: number }, dt: number, flags: number): void;
  /** The stage resolves player contacts itself (Christmas Rush bumps) instead of the walking knock-downs. */
  contacts?(players: RoundPlayer[], now: number): { a: string; b: string }[];
  /** A move applied in the lobby (Christmas Rush: road checks and falls during practice). */
  lobbyMove?(p: RoundPlayer): void;
}
