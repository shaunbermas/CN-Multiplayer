// How to play, per stage: the plain-words summary and every control. Used by the main menu's stage-card tooltips, the
// pause menu's How to play panel and the bottom key bar in a game (owner, 17 Dec 2026: "add all the shortcut keys for
// all stages at the bottom middle of the screen"; "Add a button somewhere within the game on how to play").
import type { ReactNode } from 'react';
import { AGAWAN_STAGE_ID, DEFAULT_STAGE_ID, RUSH_STAGE_ID } from '@cn-trials/shared';

export type StageTipInfo = { summary: string[]; keys: [ReactNode, string][] };


/**
 * How to play, one tooltip per stage card (owner, 17 Dec 2026: "a summary that even a 12 year old can understand" plus
 * every control of that stage). Shown on the menu's stage cards and from the in-game pause menu (owner, 17 Dec 2026
 * evening). Keep these in step with the stage controls and with BAR_KEYS below.
 */
export const STAGE_TIPS: Record<string, StageTipInfo> = {
  [DEFAULT_STAGE_ID]: {
    summary: [
      'Race to the finish line at the far end of the yard.',
      'Walk on GREEN. Stop dead on RED: The Watcher turns around, and anyone still moving gets frozen in ice for a moment.',
      'Dodge the barriers, sweepers and hammers on the way. Finish first for the most points.',
    ],
    keys: [
      [<><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows</>, 'Move'],
      ['Mouse (click the game first)', 'Look around'],
      [<kbd>Space</kbd>, 'Skip the briefing'],
      [<><kbd>Tab</kbd> + mouse</>, 'After you finish: watch other players and look around'],
      [<kbd>R</kbd>, 'Respawn (lobby)'],
      [<kbd>P</kbd>, 'Pause (host only)'],
      [<kbd>M</kbd>, 'Sound on or off'],
      [<kbd>Esc</kbd>, 'Free the mouse'],
    ],
  },
  [AGAWAN_STAGE_ID]: {
    summary: [
      'Teams battle for bases. Your team is the colour of your suit.',
      'Stand in a rival base to take it over (more teammates take it faster). Hit rivals to knock off their hearts: lose all 3 and you are caught.',
      'Caught players wait in jail until a teammate frees them. Hold the most bases when the whistle blows to win.',
    ],
    keys: [
      [<><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows</>, 'Move'],
      ['Mouse (click the game first)', 'Look around'],
      [<><kbd>Space</kbd> or <kbd>Shift</kbd></>, 'Speed boost (1.2 s burst, ready again after 8 s)'],
      [<>Tap <kbd>E</kbd></>, 'Hit a rival'],
      [<>Hold <kbd>E</kbd></>, 'Free a teammate at the jail fence'],
      [<>Hold <kbd>Tab</kbd></>, 'Team status'],
      [<><kbd>Tab</kbd> + mouse</>, 'In jail: watch other players (your own view comes back while a teammate frees you)'],
      [<kbd>R</kbd>, 'Respawn (lobby)'],
      [<kbd>P</kbd>, 'Pause (host only)'],
      [<kbd>M</kbd>, 'Sound on or off'],
      [<kbd>Esc</kbd>, 'Free the mouse'],
    ],
  },
  [RUSH_STAGE_ID]: {
    summary: [
      'A Christmas kart race! Drive around the candy track and cross the finish line first.',
      'Drive through gift boxes to grab power-ups, and boost on the straights.',
      "Watch out for Santa's sleigh and the candy traps. Fall off or flip over and you jump back a few seconds.",
      'Finished? Your kart parks at the end of the track. Press Tab to watch the others race.',
    ],
    keys: [
      [<><kbd>W</kbd> or <kbd>↑</kbd></>, 'Gas'],
      [<><kbd>S</kbd> or <kbd>↓</kbd></>, 'Brake and reverse'],
      [<><kbd>A</kbd><kbd>D</kbd> or <kbd>←</kbd><kbd>→</kbd></>, 'Steer'],
      [<><kbd>Space</kbd> or <kbd>Shift</kbd></>, 'Speed boost (1.2 s burst, ready again after 8 s)'],
      [<kbd>F</kbd>, 'Use your power-up'],
      [<><kbd>Tab</kbd> + mouse</>, 'After you finish: watch other players and look around'],
      [<><kbd>P</kbd> or <kbd>Esc</kbd></>, 'Pause (host only)'],
      [<kbd>M</kbd>, 'Sound on or off'],
    ],
  },
};


/** The summary lines and the controls table (stage-card tooltip and the in-game panel). */
export function HowToBody({ tip }: { tip: StageTipInfo }) {
  return (
    <>
      {tip.summary.map((t, i) => <span key={i} className="stage-tip-line">{t}</span>)}
      <span className="stage-tip-keys">{tip.keys.map(([k, what], i) => <span key={i} className="stage-tip-row"><span className="k">{k}</span><span>{what}</span></span>)}</span>
    </>
  );
}

/** One key hint in the bottom bar: keys, then a short label. `minor` hints are drawn smaller. */
export type BarKey = { keys: string[]; label: string; minor?: boolean };

/**
 * Every shortcut of a stage for the bottom key bar (owner, 17 Dec 2026: Stage 02's boost was missing; "make sure all
 * shortcut keys are included"). `mouse` draws the mouse icon instead of a key.
 */
export function barKeys(stageId: string, o: { lobby: boolean; briefing: boolean; spectating: boolean }): BarKey[] {
  const pause: BarKey = { keys: stageId === RUSH_STAGE_ID ? ['P', 'Esc'] : ['P'], label: 'Pause', minor: true };
  const mute: BarKey = { keys: ['M'], label: 'Sound', minor: true };
  const respawn: BarKey[] = o.lobby && stageId !== RUSH_STAGE_ID ? [{ keys: ['R'], label: 'Respawn', minor: true }] : [];
  const skip: BarKey[] = o.briefing ? [{ keys: ['Space'], label: 'Skip', minor: true }] : [];
  // Spectator view (owner, 18 Dec 2026): finished (Stages 01 and 03), caught (Stage 02) or waiting players watch others.
  const spec: BarKey[] = o.spectating ? [{ keys: ['Tab'], label: 'Watch players' }, { keys: ['mouse'], label: 'Look' }] : [];
  if (stageId === RUSH_STAGE_ID) return o.spectating ? [...spec, mute, pause] : [
    { keys: ['W'], label: 'Gas' }, { keys: ['S'], label: 'Brake' }, { keys: ['A', 'D'], label: 'Steer' },
    { keys: ['Space'], label: 'Boost' }, { keys: ['F'], label: 'Power-up' }, ...skip, mute, pause,
  ];
  const move: BarKey[] = [{ keys: ['W', 'A', 'S', 'D'], label: 'Move' }, { keys: ['mouse'], label: 'Look' }];
  if (stageId === AGAWAN_STAGE_ID) return o.spectating ? [...spec, mute, pause, { keys: ['Esc'], label: 'Mouse', minor: true }] : [
    ...move, { keys: ['Space'], label: 'Boost' },
    { keys: ['E'], label: 'Hit / hold Free', minor: true }, { keys: ['Tab'], label: 'Team', minor: true },
    ...skip, ...respawn, ...spec, mute, pause, { keys: ['Esc'], label: 'Mouse', minor: true },
  ];
  if (o.spectating) return [...spec, mute, pause, { keys: ['Esc'], label: 'Mouse', minor: true }];
  return [...move, ...skip, ...respawn, mute, pause, { keys: ['Esc'], label: 'Mouse', minor: true }];
}
