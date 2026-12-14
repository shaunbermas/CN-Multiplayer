# Stage 03 · CHRISTMAS RUSH: THE GREAT NORTH POLE RACE

Decision 060 (owner, 14 Dec 2026). An arcade kart race for up to 30 players through a Christmas candy-land, the
third stage of a CN TRIAL match: 01 Red Light, Green Light, 02 Agawan Base, 03 Christmas Rush. The Hunt is kept in
the code (`packages/shared/src/hunt/`, `apps/web/src/stages/hunt/`, `npm run test:hunt`) but is out of the match
order and the main menu.

Built in three phases, each gated by the owner's acceptance:

| Phase | Scope | Status |
|-------|-------|--------|
| 01 | Track blockout and core gameplay: kart controller, controls, boost, seated contestant, 30 kart colours, greybox course, checkpoints, bumps, falls and the 5 s rewind, race flow, ranking, HUD | **Built, waiting for the owner's gate** |
| 02 | Obstacles, Santa's reindeer sleigh, six random power-ups (Space), hazards, heavy-hit rewinds | Not started |
| 03 | Visual polish, UI, sound, full multiplayer testing | Not started |

Every tuning number lives in `packages/shared/src/rush/config.ts` (`RUSH`); this page explains them.

## Controls

| Key | Action |
|-----|--------|
| W / Up | Accelerate |
| S / Down | Brake, then reverse |
| A / D (Left / Right) | Steer |
| Left Shift | Quick boost |
| Space | Use the collected power-up (Phase 02; the HUD slot is there, empty) |
| Esc (or P) | Pause / settings (host pauses the room, as in every stage) |

## The kart

One shared kart for everyone: identical geometry and identical performance. Only colours change, taken from the
driver's colourway (`contestant-colorways.json`, CW01 to CW30): body = coat secondary, accent = trim (bumpers, side
pods, spoiler), detail = identifier accent (nose stripe, number plate, seat piping). The 30 colourways give 30
distinct karts. The whole field is drawn as 5 instanced meshes (body, accent, detail, neutral parts, wheels).

The existing contestant (same model, rig and colours) sits in the kart in one shared seated pose (bone offsets on
top of the idle clip, `contestant.ts` `SEAT_POSE`); the head turns a little with the steering.

The controller (`packages/shared/src/rush/kart.ts`, `stepKart`) is kinematic: no physics engine, no rigid bodies,
no suspension. The same function runs in the browser (your kart, at 30 Hz) and in the room (bots).

| Setting | Value | Why |
|---------|-------|-----|
| Top speed | 18 m/s (65 km/h) | Fast enough to feel like a race on a 1.6 km course, slow enough to read corners |
| Acceleration | 11 m/s², tapering to a third near top speed | 90 % of top speed in about 3 s; no rocket starts |
| Braking | 26 m/s² | Stops from top speed in under a second |
| Reverse | 7 m/s² up to 5 m/s | To back out of a wall |
| Steering | 2.6 rad/s at low speed, 1.75 at top speed, full strength from 5 m/s; the wheel follows the keys at 9 /s | Predictable taps, less twitchy when fast, no spinning on the spot |
| Grip | Sideways sliding dies at 9 /s (0.42 of that on the Frozen Lake) | Arcade grip, no excessive drifting; the lake slides |
| Walls | Clamp to the road, keep 98.5 % per scrape step, lose up to 60 % of the speed going into a head-on hit | Scraping a wall is cheap, hitting one is not |
| Boost (Left Shift) | +15 % top speed and 1.6x acceleration for 1.2 s, then an 8 s cooldown | Owner's numbers; HUD dial shows the cooldown |

## The course

`packages/shared/src/rush/track.ts` builds the course from a list of straights and arcs, sampled every 2 m
(width, edge type, grip, height, section). It is one point-to-point run from the start grid to the Toy Factory
finish line (no laps).

| # | Section | Length | Owner target | Bot pace (clean run) | What is there |
|---|---------|--------|--------------|----------------------|---------------|
| 1 | Jingle Bell Plaza | 197 m | 15 s | 10 s | 27 m wide start straight for the 30-kart grid, sweeping right and left, the plaza tree to pass either side |
| 2 | Gingerbread Market | 237 m | 20 s | 14 s | Narrower streets between gingerbread houses, two market stalls in the road (two lines each) |
| 3 | Peppermint Bridge | 244 m | 15 s | 13 s | Rises to 4.2 m over the candy river; narrow (8 m), **open edges: fall off and you rewind** |
| 4 | North Pole Roller Coaster | 309 m | 20 s | 17 s | Climbs to 10.5 m with dips and two jumps; open edges on the straights |
| 5 | Frozen Lake | 206 m | 15 s | 11 s | 30 m wide, slippery (grip 0.42), snowmen and ice rocks to weave through (several lines) |
| 6 | Santa's Reindeer Pursuit | 248 m | 20 s | 14 s | Forest road with a pine to pass; Santa's sleigh comes in Phase 02 |
| 7 | Toy Factory Finish | 193 m | 15 s | 8 s | Final bends into the toy factory and the finish line |
| | **Total** | **1634 m** | **120 s** | **85 to 97 s** | |

Each section's share of the course follows the owner's targets (within 7 points). A clean bot run takes 85 to 97 s
and a scripted human-style driver in traffic finished in 101 s, so the course leaves room for Phase 02's obstacles,
Santa and power-ups inside the two-minute timer. If the race needs to be longer, `PIECES` in `track.ts` is the one
place to change.

Start grid: 30 slots, 6 rows of 5 (5 m apart, rows 4.6 m apart, staggered), shuffled by the round's seed.

## Checkpoints (server-validated)

29 gates: gate 0 is the start line, then one about every 55 m with at least one in every section, and the last
gate is the finish line. The room counts a gate only when the kart crosses it on the road, in order, with a
plausible move (at most 45 m since the last check, above the room's 1.5 s report bank at boost speed). A move that
gets past the next gate any other way puts the kart back just before that gate, so no gate can be skipped and no
kart is ever stranded past a gate it missed. Progress always follows the road the kart was on (the room searches
near where the kart was, never the whole course), so a report near another part of the course cannot jump ahead.
Checkpoints are used for ranking, progress and the rewind fallback.

## Bumps

Kart-to-kart contact is a controlled overlap check (no rigid bodies). Karts closer than 1.9 m are pushed apart; a
contact with a closing speed over 2.5 m/s is a bump for the kart that was hit (both in a head-on):

- a sideways nudge of 4.5 m/s that fades with the grip, a wobble on screen
- 0.8 s at 70 % of the normal speed limit
- control kept; never a rewind
- cooldowns: the same pair cannot bump again for 1.2 s; one kart is bumped at most once every 0.6 s
- two karts held together for 1.5 s both go ghost for 1 s, so nobody can pin or block another kart

## Falls and the five-second rewind

The room keeps a rolling history per kart: one **safe** sample every 0.5 s (on the road, at least 1.6 m inside the
edge, not falling), 14 samples. Driving more than 0.35 m past an open edge is a fall: no control for 1.1 s (the
kart drops on screen), then the rewind puts **only that kart** back at its latest safe sample at least 5 s old. With
no such sample it goes to its last checkpoint (or its grid slot before the first gate). Newer samples are dropped so
a second fall goes back further. After a rewind the kart is protected for 2 s (ghost to other karts, cannot be
bumped; it blinks). Points and inventory are never reversed. Phase 02's heavy hits (Santa, big hazards) call the same
`rewind`.

## Race flow and ranking

Briefing (skippable), the usual 3 s countdown, then exactly 120 s. The race ends when every connected player has
finished or the timer runs out. Ranking: finish order, then checkpoints passed, then distance along the course.
Points are the match's placement points (decision 055): with N players, 1st scores N down to 1 for last. The results
board shows the finish time, checkpoints and falls.

## Multiplayer

Same room, protocol and player-side movement as every stage (decision 054): each browser drives its own kart and
sends its position; the room checks every report (speed within the kart's limit, road edges, props), owns
checkpoints, falls, rewinds, bumps, finish and results, and corrects a browser through the teleport epoch when it
moves a kart (rewind, checkpoint pull-back). Bots drive the same controller in the room. Race events go out as
`{ t: 'rush' }` messages: bump, fall, rewind and finish to everyone (effects and the feed), checkpoints to their own
player only. Protocol v16 adds `round.rush` (`cp`, `prog`, `fin`, `falls`, `ghost`, `gates`).

## HUD

Same frosted style as the other stages: `STAGE 03 / 03 · CHRISTMAS RUSH` chip, race clock and position (top right),
speed, boost dial with cooldown, power-up slot (empty in Phase 01), checkpoint count, and a progress strip coloured
by section with every kart's dot and the section name. Notices: checkpoint flash, fall, rewind (with a short screen
effect), finish, and a spectator line after you finish. No Red Light signal panel.

## Performance (Phase 01, measured)

| What | Number | Where |
|------|--------|-------|
| Room tick with 30 karts (28 bots + 2 drivers) | 0.5 to 0.65 ms average, 1 ms p95, 6 ms max (budget 33 ms) | `npm run test:rush` |
| Engine only, 30 bots | about 0.1 ms per tick | unit test |
| Snapshot | about 2.7 KB at 20 Hz for 30 players | `npm run test:rush` |
| Kart fleet | 30 karts in 5 draw calls | `npm run test:e2e:rush` |
| Whole frame, Medium, 30 karts + drivers | about 41 draw calls, 128k triangles | `npm run test:e2e:rush` (SwiftShader) |

No physics engine, no new dependencies, no volumetrics or particles. Real Intel Mac frame rates are still to be
measured on the hardware (Phase 03 full multiplayer test).

## Tests

- `npm test`: `packages/shared/test/rush.test.ts` (course, controller, boost, walls and falls, checkpoints, rewind
  and fallback, bumps and cooldowns, ghosting, 120 s timer and ranking, a 30-bot race, 30 kart colours)
- `npm run test:rush`: 30 players in a real room (2 scripted drivers + 28 bots), a full 120 s race, a fall off the
  bridge and its rewind, a teleport report that cannot skip gates, checkpoints in order, results and points
- `npm run test:e2e:rush`: two browsers + 28 bots: menu card, 30 coloured karts, HUD, driving, boost, sync
- `tsx tests/e2e/menu-art.mjs STG03`: the main menu background (the start grid)
