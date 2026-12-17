// Stage registry shared by the server (rules, geometry) and the client (scene module, HUD text).
// Each stage is defined once: its approved metadata (Blender export), its rule set and its player-facing
// text. A new stage = one entry here, its place in OFFICIAL_ORDER, plus a client scene module (apps/web/src/stages/).
// Stage order (decision 060, owner 14 Dec 2026): 01 Red Light, Green Light, 02 Agawan Base, 03 Christmas Rush.
// The Hunt (Stage 03 from decision 045) stays built and registered, but it is no longer in the order or the menu.
import stage01Metadata from '../../../blender/exports/STAGE_01_METADATA.json';
import watcherManifest from '../../../blender/exports/THE_WATCHER_ASSET_MANIFEST.json';
import { geometryFromMetadata, parseStageMetadata, type StageMetadata } from './stage-metadata.ts';
import type { StageGeometry } from './stage.ts';
import { buildHuntLayout, huntGeometry, type HuntLayout } from './hunt/layout.ts';
import { buildNavGrid, type NavGrid } from './hunt/nav.ts';
import { HUNT } from './hunt/config.ts';
import { AGAWAN_ENABLED } from './constants.ts';
import { AGAWAN } from './agawan/config.ts';
import { agawanGeometry, buildAgawanLayout, type AgawanLayout } from './agawan/layout.ts';
import { RUSH } from './rush/config.ts';
import { buildTrack, sampleAt, type Track } from './rush/track.ts';

export type StageRuleSet = 'red_light_green_light' | 'hide_and_hunt' | 'agawan_base' | 'kart_race';

export interface StageDefinition {
  id: string;
  number: number;
  name: string;
  rules: StageRuleSet;
  /** Player-facing briefing (spec S1). */
  briefing: { rule: string; detail: string };
  /** The stage's enemy / figure, for HUD text. */
  figure: string;
  /** Stage 01: approved Blender metadata. The Hunt is a code greybox (no Blender export). */
  metadata: StageMetadata | null;
  geometry: StageGeometry;
  /** The Hunt only: the greybox layout and the bots' navigation grid (immutable, shared by every room). */
  hunt?: { layout: HuntLayout; nav: NavGrid };
  /** Agawan Base only: the street greybox and the bots' navigation grid (immutable, shared by every room). */
  agawan?: { layout: AgawanLayout; nav: NavGrid };
  /** Christmas Rush only: the course (immutable, shared by every room and browser). */
  rush?: { track: Track };
}

function stage01(): StageDefinition {
  const metadata = parseStageMetadata(stage01Metadata);
  return {
    id: metadata.stageId,
    number: stageNumber(metadata.stageId),
    name: metadata.stageName,
    rules: 'red_light_green_light',
    briefing: { rule: 'Move on GO. Freeze when The Watcher turns.', detail: 'Reach the finish line before time runs out. Moving while it watches freezes you in ice until 2 s after the next GO.' },
    figure: 'The Watcher',
    metadata,
    geometry: geometryFromMetadata(metadata, { watcherHeight: Number(watcherManifest.height_m) }),
  };
}

function theHunt(): StageDefinition {
  const layout = buildHuntLayout();
  return {
    id: HUNT.id,
    number: stageNumber(HUNT.id),
    name: 'The Hunt',
    rules: 'hide_and_hunt',
    briefing: {
      rule: 'Hunters find the hiders. Hiders stay free until the time runs out.',
      detail: 'Hiders get a 15 s head start. Hunters scan with the Pulse Detector (Q) and hold E to capture. Hiders hide with E, sprint with Shift and crouch with C.',
    },
    figure: 'The hunters',
    metadata: null,
    geometry: huntGeometry(layout),
    hunt: { layout, nav: buildNavGrid(layout.walls, layout.bounds) },
  };
}

function agawanBase(): StageDefinition {
  const layout = buildAgawanLayout();
  return {
    id: AGAWAN.id,
    number: stageNumber(AGAWAN.id),
    name: 'Agawan Base',
    rules: 'agawan_base',
    briefing: {
      rule: 'Three teams. Tag rivals, rescue your teammates, raid the other bases.',
      detail: 'Tap E on a rival to take a heart: three and they go to your pen. Hold E beside a captured teammate to free them. Stand in an enemy base ring to take it over. Space or Left Shift gives a quick burst of speed (8 s cooldown).',
    },
    figure: 'The other teams',
    metadata: null,
    geometry: agawanGeometry(layout),
    agawan: { layout, nav: buildNavGrid(layout.walls, layout.bounds) },
  };
}

function christmasRush(): StageDefinition {
  const track = buildTrack();
  const b = track.bounds;
  // Late arrivals wait in the stands beside the start grid (outside the road, so nobody drives into them).
  const g0 = track.grid[0];
  // Waiting players (joined mid-race) wait beside the plaza, off every road (the loop's finish road passes nearby).
  const side = sampleAt(track, track.startS - 20);
  const benches = Array.from({ length: 30 }, (_, i) => {
    const off = side.half + 6 + (i % 3) * 1.4, along = -Math.floor(i / 3) * 1.4;
    return { x: side.x - side.lx * off + side.tx * along, z: side.z - side.lz * off + side.tz * along };
  });
  void g0;
  return {
    id: RUSH.id,
    number: stageNumber(RUSH.id),
    name: 'Jingle Rush',
    rules: 'kart_race',
    briefing: {
      rule: 'Race your kart to the Toy Factory before the two minutes run out.',
      detail: 'W accelerate, S brake, A / D steer, Space quick boost, F uses the power-up from a gift box. Fall off the course or get caught by Santa and you rewind five seconds. Bump other karts, but keep your own wheels on the road.',
    },
    figure: 'Santa and the reindeer',
    metadata: null,
    geometry: {
      stage: RUSH.id, walls: [], start: null, finish: null, safe: null,
      bounds: { id: 'RUSH_BOUNDS', minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ },
      spawns: track.grid.map((g) => ({ index: g.index, x: g.x, z: g.z, yaw: g.yaw })),
      benches, startZ: 0, finishZ: -1, watcher: null,
    },
    rush: { track },
  };
}

/** Stage 01's registry id (from its approved Blender metadata). */
export const DEFAULT_STAGE_ID = 'STAGE_01_RED_LIGHT';
/** Stage 02 · AGAWAN BASE: registered once it is built and switched on (AGAWAN_ENABLED). */
export const AGAWAN_STAGE_ID = 'STAGE_02_AGAWAN_BASE';
/** Stage 03 · CHRISTMAS RUSH (decision 060). */
export const RUSH_STAGE_ID = RUSH.id;
/**
 * The official stage order (decision 060, owner 14 Dec 2026; was 045). A stage's player-facing number is its place
 * here, so numbers never drift from the order: 01 Red Light, Green Light, 02 Agawan Base, 03 Christmas Rush.
 * The Hunt is registered (its code, tests and assets are kept) but is not in the order, so no match or menu reaches it.
 */
export const OFFICIAL_ORDER: string[] = [DEFAULT_STAGE_ID, AGAWAN_STAGE_ID, RUSH.id];
/** Player-facing stage number (1-based) of a stage id. */
export function stageNumber(id: string): number { const k = resolveStageId(id); return OFFICIAL_ORDER.indexOf(k) + 1 || RETIRED_NUMBERS[k] || 0; }

/**
 * Ids used before decision 045 (The Hunt was Stage 02). A browser's saved menu pick or a request from an older page
 * may still send them; they resolve to the stage's current id.
 */
export const LEGACY_STAGE_IDS: Record<string, string> = { STAGE_02_THE_HUNT: HUNT.id };
/** Stage numbers stay meaningful for The Hunt's own tests and pages: it keeps its old slot number, 03. */
const RETIRED_NUMBERS: Record<string, number> = { [HUNT.id]: 3 };
export function resolveStageId(id: string): string { return LEGACY_STAGE_IDS[id] ?? id; }

export const STAGES: Record<string, StageDefinition> = Object.fromEntries([stage01(), agawanBase(), christmasRush(), theHunt()].map((s) => [s.id, s]));
/** The match plays every registered (and switched-on) stage in the official order. */
export const MATCH_ORDER: string[] = OFFICIAL_ORDER.filter((id) => id in STAGES && (id !== AGAWAN_STAGE_ID || AGAWAN_ENABLED));
/** Every built stage in the official order, switched on or not (test rooms may play Agawan Base before it is switched on). */
export const REGISTERED_ORDER: string[] = OFFICIAL_ORDER.filter((id) => id in STAGES);
/** Stages a host may start a match from (main menu picker). */
export const STARTABLE_STAGES: string[] = MATCH_ORDER;
/** Kept for the older tournament manager (tournament.ts). */
export const TOURNAMENT_ORDER: string[] = MATCH_ORDER;

export function getStage(id: string = DEFAULT_STAGE_ID): StageDefinition {
  const s = STAGES[resolveStageId(id)];
  if (!s) throw new Error(`Unknown stage ${id}`);
  return s;
}
