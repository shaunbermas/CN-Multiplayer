// Client side of the stage registry: stage id (packages/shared/src/stages.ts) -> scene module.
// The generic game scene (players, camera, input) stays the same for every stage; each stage brings its
// own environment, figure and presentation. A new stage adds one entry here.
import type { ComponentType } from 'react';
import type { TrialRoom } from '../net.ts';
import { Stage01Scene, preloadStage01, stage01Assets } from './stage01/Stage01Scene.tsx';
import { HuntScene, preloadHunt, huntAssets } from './hunt/HuntScene.tsx';
import { AgawanScene, preloadAgawan, agawanAssets } from './agawan/AgawanScene.tsx';
import { RushScene, preloadRush, rushAssets } from './rush/RushScene.tsx';

export interface StageSceneModule {
  Scene: ComponentType<{ room: TrialRoom }>;
  preload: () => void;
  /** Load status and asset problems for tests and the error screen. */
  assets: { problems: string[] } & Record<string, unknown>;
}

export const STAGE_SCENES: Record<string, StageSceneModule> = {
  STAGE_01_RED_LIGHT: { Scene: Stage01Scene, preload: preloadStage01, assets: stage01Assets },
  STAGE_02_AGAWAN_BASE: { Scene: AgawanScene, preload: preloadAgawan, assets: agawanAssets },
  STAGE_03_CHRISTMAS_RUSH: { Scene: RushScene, preload: preloadRush, assets: rushAssets },
  /** Retired from the stage order by decision 060; kept so its code, tests and pages still work. */
  STAGE_03_THE_HUNT: { Scene: HuntScene, preload: preloadHunt, assets: huntAssets },
};
