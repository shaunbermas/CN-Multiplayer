// Spectator view (owner, 18 Dec 2026): once you are done (finished in Stages 01 and 03, caught in Stage 02, or waiting
// for the next stage) Tab cycles through the other players and the mouse turns the camera round whoever you watch.
// Stage 02: while a teammate is freeing you the view snaps back to your own character and Tab is off; if the rescue
// fails, Tab works again.
import { input } from './input.ts';
import { hud } from './hudStore.ts';

/** Who the camera follows: '' = yourself. */
export const spectate = { target: '' };

/**
 * One frame of the spectator choice. `can` = Tab spectating is allowed now; `others` = players you may watch, in
 * order; `selfAllowed` = your own view is one of the stops (a waiting player has no character to go back to).
 * Returns the id to follow, or '' for yourself. Also fills the HUD's spectator fields.
 */
export function spectateStep(can: boolean, others: { id: string; name: string }[], selfAllowed = true): string {
  const tab = input.cycle;
  input.cycle = false;
  hud.canSpectate = can;
  if (!can) { spectate.target = ''; hud.spectating = ''; return ''; }
  let i = others.findIndex((o) => o.id === spectate.target);
  // the player you watched left (or stopped being watchable): back to yourself, or the first one
  if (i < 0) spectate.target = selfAllowed || !others.length ? '' : others[0].id;
  if (tab && others.length) {
    i = others.findIndex((o) => o.id === spectate.target);
    // order: you -> first -> ... -> last -> you (without your own stop when you have none)
    if (i < 0) spectate.target = others[0].id;
    else if (i + 1 < others.length) spectate.target = others[i + 1].id;
    else spectate.target = selfAllowed ? '' : others[0].id;
  }
  hud.spectating = others.find((o) => o.id === spectate.target)?.name ?? '';
  return spectate.target;
}
