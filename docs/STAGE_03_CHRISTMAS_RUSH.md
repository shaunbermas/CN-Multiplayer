# Stage 03 · JINGLE RUSH (was CHRISTMAS RUSH: THE GREAT NORTH POLE RACE)

Decision 066 (owner, 15 Dec 2026): the stage is called **Jingle Rush** everywhere players see it. Code and ids keep `rush/` and `STAGE_03_CHRISTMAS_RUSH`.

Decision 060 (owner, 14 Dec 2026). An arcade kart race for up to 30 players through a Christmas candy-land, the
third stage of a CN TRIAL match: 01 Red Light, Green Light, 02 Agawan Base, 03 Christmas Rush. The Hunt is kept in
the code (`packages/shared/src/hunt/`, `apps/web/src/stages/hunt/`, `npm run test:hunt`) but is out of the match
order and the main menu.

Built in three phases, each gated by the owner's acceptance:

| Phase | Scope | Status |
|-------|-------|--------|
| 01 | Track blockout and core gameplay: kart controller, controls, boost, seated contestant, 30 kart colours, greybox course, checkpoints, bumps, falls and the 5 s rewind, race flow, ranking, HUD | Built (PR #48) |
| 01.5 | Reference alignment (reference pack, 15 Dec 2026): Space boost / F power-up, loop course back to the plaza, ice only in marked patches, guided roller coaster, HUD layout | **Built (PR #48), waiting for the owner's review** |
| 02 | Seven environments, Santa's Reindeer Pursuit, six power-ups, three hazards and the moving obstacles | **Built (PR #48), waiting for the owner's review** |
| 03 | Visual polish, UI, sound, full multiplayer testing | Not started |

Every tuning number lives in `packages/shared/src/rush/config.ts` (`RUSH`); this page explains them.

## Reference pack (owner, 15 Dec 2026)

`CN_TRIAL_CHRISTMAS_RUSH_REFERENCE_PACK.zip` (27 files) is the visual and gameplay reference. It is **not** in the
repository (images are large and the cloud cannot push new LFS files); ask the owner for it. Where an image and the
written spec differ, the written spec (`09_TECHNICAL_SPECS`) wins. What each part is used for:

| Pack folder | Used in | For |
|-------------|---------|-----|
| `00_README` (README, asset index, 4 boards) | all | Scope, file list, the overall look |
| `01_ENVIRONMENT_OVERVIEW` | 02, 03 | Christmas candy-land evening mood, colours |
| `02_TRACK_SECTIONS` (7 images) | 02 (dressing), 03 (art) | What stands in each of the seven areas |
| `03_TRACK_MAP` (map + notes) | 01.5 | Clockwise loop, finish beside the start, section order, hazard places |
| `04_KART_AND_PLAYER` | 01 (done), 03 | One shared kart, colour variants, seated driver |
| `05_SANTA_AND_HAZARDS` | 02 | Santa on a reindeer sleigh, pop-up snowman, jack-in-the-box elf, toy soldier |
| `06_POWERUPS` | 02 | The six power-ups and their icons (one gift box, six symbols) |
| `07_OBSTACLES_AND_PROPS` | 02 | Rotating peppermint barrier, gift cart, conveyor, swinging candy cane, ice, mounds, gaps |
| `08_UI_AND_HUD` (overlay, layout notes, results) | 01.5, 03 | HUD placement, toasts, results screen |
| `09_TECHNICAL_SPECS` (gameplay spec, asset bible) | 01.5, 02, 03 | Controls, numbers, asset rules (low-poly, shared materials, no particles or physics) |
| `10_PROMPT_GUIDE` | process | When to send which part |

## Phase 01 audit against the pack (Part 2 and 3 of the revised Phase 02 prompt)

PASS overall; no MAJOR GAP. Five MINOR CORRECTIONS were made as "Phase 01.5" (no rebuild):

| Area | Finding | Class | Phase 01.5 correction |
|------|---------|-------|-----------------------|
| Kart: geometry, attachment, colours, accel / brake, steering, max speed, cooldown, collisions, sync | Matches the pack | PASS | none |
| Kart: boost key | Pack: Space = boost, F = power-up (Phase 01 had Left Shift / Space) | MINOR | Space boosts (Left Shift kept as an alias), F uses the power-up |
| Track: route | Pack: a clockwise loop ending beside the start plaza (Phase 01: point to point) | MINOR | The course is a clockwise loop; the Toy Factory finish arch stands beside the start plaza (one timed run, no laps) |
| Frozen Lake | Pack: only marked ice patches change the handling (Phase 01: the whole lake slid) | MINOR | Three marked ice patches; the rest of the lake is snow-packed |
| Roller coaster | Pack: a guided 5 to 7 s ride (Phase 01: open-edged free driving) | MINOR | Guided ride: lift hill, steep drop, banked turn, tunnel, exit ramp; limited steering, no falls |
| HUD | Pack: timer top centre, position top right, boost bottom left, progress bottom centre, power-up bottom right | MINOR | HUD laid out as the pack's sheet |
| Checkpoints, rewind, multiplayer, performance, Peppermint Bridge, Santa lanes, Toy Factory | Match the pack or are Phase 02 work | PASS | none |

## Controls

| Key | Action |
|-----|--------|
| W / Up | Accelerate |
| S / Down | Brake, then reverse |
| A / D (Left / Right) | Steer |
| Space (or Left Shift) | Quick boost |
| F | Use the power-up held |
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
| Grip | Sideways sliding dies at 9 /s (0.3 of that on the Frozen Lake's marked ice patches, 0.35 on a rival's Frost Trail) | Arcade grip, no excessive drifting; only marked ice slides |
| Walls | Clamp to the road, keep 98.5 % per scrape step, lose up to 60 % of the speed going into a head-on hit | Scraping a wall is cheap, hitting one is not |
| Boost (Space) | +15 % top speed and 1.6x acceleration for 1.2 s, then an 8 s cooldown | Owner's numbers; HUD dial shows the cooldown |
| Speed cap | Boost, Peppermint Turbo and the boost ramp together never pass 1.3x top speed (23.4 m/s) | Pack: power-ups respect the max speed |

## The course

`packages/shared/src/rush/track.ts` builds the course from a list of straights and arcs, sampled every 2 m
(width, edge type, grip, height, section). Since Phase 01.5 it is a **clockwise loop** (reference pack track map):
the Toy Factory road comes back past the start plaza and the finish arch stands beside it. It is still one timed run
from the grid to the finish line (no laps), and the finish road never touches the start road (unit test).

| # | Section | Length | Owner target | What is there (Phase 02) |
|---|---------|--------|--------------|--------------------------|
| 1 | Jingle Bell Plaza | 213 m | 15 s | 27 m wide start for the 30-kart grid under a candy-cane arch, the big tree (baubles, star, gift piles) to pass either side, a lit village, lamp posts |
| 2 | Gingerbread Market | 247 m | 20 s | Gingerbread houses with icing, candy stalls with striped awnings, peppermint signs, a candy-cane slalom, a stall island, the **rotating peppermint barrier**, a **gift cart** rolling across the road, two **jack-in-the-box elves** |
| 3 | Peppermint Bridge | 220 m | 15 s | Narrow (8 m), 7 m over a snowy canyon, **open edges**, two **half-width gaps** in the deck and a **ramp gap** after a kicker (clear it at 11 m/s or more) |
| 4 | North Pole Roller Coaster | 256 m | 20 s | Station, then a **guided ride** (lift hill to 12 m, steep drop, banked turn, striped tunnel, exit ramp): about 6.8 s on the rails |
| 5 | Frozen Lake | 219 m | 15 s | 30 m wide snow-packed road, **three marked ice patches** with cracks, snow mounds and ice crystals (several lines), four **pop-up snowmen**, a small jump |
| 6 | Santa's Reindeer Pursuit | 275 m | 20 s | Three lanes through the pines, lane dashes and warning signs in **Santa's three charge zones** |
| 7 | Toy Factory Finish | 213 m | 15 s | The workshop hall: **conveyor belts** (one with, one against the race), two **toy soldiers**, two **swinging candy canes**, a **spinning gear**, two **falling gift boxes**, the **boost ramp**, the giant candy-cane finish arch |
| | **Total** | **1645 m** | **120 s** | |

A clean bot race (28 to 30 bots with Santa, power-ups and hazards) finishes in 84 to 97 s; the scripted driver in
the room test finished in 88 s. Start grid: 30 slots, 6 rows of 5 (5 m apart, rows 4.6 m apart, staggered),
shuffled by the round's seed. Players who join during a race wait beside the plaza, off every road.

### Surfaces and the guided coaster (Phase 01.5)

| What | Rule | Value |
|------|------|-------|
| Ice patches (Frozen Lake only) | Sideways grip x0.3 while on a patch | `track.ice`, `RUSH.surface.iceGrip` |
| Bridge gaps | Over a gap = a fall (five-second rewind) | two 6 m half-width gaps |
| Ramp gap | Cleared at a forward speed of 11 m/s or more, else a fall | `RUSH.surface.gapJumpSpeed` |
| Conveyors | Carry the kart 3.5 m/s along or against the course | `track.conveyors` |
| Boost ramp | Speed limit x1.25 for 1 s (within the cap) | `track.pads` |
| Roller coaster | Guided along the rails: lift 16 m/s, drop up to 23, banked turn and tunnel 22, exit 21; steering slides the kart at most 2.2 m across the rails; no falls, no walls to hit | `RUSH.coaster`, `rideCoaster` in `kart.ts` |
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
bumped; it blinks). Points and inventory are never reversed. A Santa hit uses the same rewind after a 0.7 s knock. One incident
gives one rewind: a kart that is already falling or knocked cannot start another (unit test). Only falls, gaps and
Santa rewind; bumps, hazards and power-ups never do.

## Santa's Reindeer Pursuit (Phase 02)

One original Santa (red coat, white beard, black belt, red hat) on a red and gold sleigh pulled by two reindeer with
**brown** noses. No pathfinding: three fixed charge zones of 70 m in the Pursuit, three fixed lanes (-5.4, 0, +5.4 m).

1. Santa hovers over the zone ahead of the most karts (karts already hit in the last 12 s do not count).
2. **Warning, 1.2 s**: the lane flashes red on the road, sleigh bells for karts near the zone, the HUD toast
   "SANTA IS CHARGING! MOVE TO A SAFE LANE"; the sleigh swoops down, the reindeer lower their heads. The lane is the
   one most karts in and before the zone are driving in (ties: seeded pick).
3. **Charge**: along that lane against the race at 27 m/s (2.6 s for the zone). A kart in the lane (2.3 m either
   side) is hit: a 0.7 s knock (the kart spins), then the five-second rewind. The same kart cannot be hit again for
   12 s. (Decision 096: the Bubble Shield is gone, so nothing blocks the hit; move out of the lane.)
4. Return (1.6 s) and rest (1.4 s), then the next charge. About one charge every 6.8 s while karts are in the Pursuit.

Measured: 4 to 6 charges and 0 to 2 hits per 30-kart race (bots move out of the warned lane; people who ignore the
warning get caught).

## Power-ups (Phase 02)

Gift boxes on 18 fixed spawns; at most 8 out at once (the most spread-out 8 at the start). A box taken comes back 4 s
later on the free spawn with the most karts coming up to it. Drive through a box (2.2 m, with a clear line: no pickup
through a prop or an obstacle) with nothing held to get a random power-up. One held at a time; **F** uses it. The
room decides everything (pickup, item, use); a second F with nothing held does nothing.

| Power-up | Effect | Values (`RUSH.items`) |
|----------|--------|-----------------------|
| Peppermint Turbo | Speed limit x1.3 and boost acceleration, within the speed cap | 3 s |
| Reindeer Roadblock (decision 096) | A reindeer stands across the road 10 m behind you, inside the barriers (never on a gap, ice or the coaster). Solid for everyone; a rival who runs into it is knocked aside (the hazards' bump: nudge and a short slow-down, never a rewind). Your own kart just drives round it | 5 s |
| Icicle Path | Icicle patches behind you every 0.25 s: a rival on one spins out (1.3 s) and slows; never you | 3 s, patches last 4 s |

Decision 086 (owner, 17 Dec 2026): these three are the only power-ups. The Snowglobe Float, Gingerbread Decoy and
Jingle Bell Pulse were removed from the game and the code.

Bots use their item at a sensible moment (Shield when Santa warns) or after a few seconds.

## Hazards and moving obstacles (Phase 02)

`packages/shared/src/rush/obstacles.ts`: every one is a pure function of race time, so the room and every browser
agree without sending them. Each leaves a kart-wide line clear at all times (unit test). A hit is a bump (a sideways
nudge and 0.8 s at 70 % speed) or a wobble (0.7 s), never a rewind; the same obstacle cannot hit the same kart again
for 1.6 s.

| Area | Obstacle | Behaviour | Hit |
|------|----------|-----------|-----|
| Market | Rotating peppermint barrier | Two 4.4 m candy arms spin at 1.3 rad/s through the middle of the road | bump |
| Market | Gift cart | Rolls 4.6 m either side of the centre, 5.5 s cycle | bump |
| Market | Jack-in-the-box elf (x2, reference hazard) | The hat peeks out (0.6 s warning), the elf springs out for 1 s, every 4 s | bump |
| Lake | Pop-up snowman (x4, reference hazard) | Snow shakes (0.8 s), the snowman pops out of its bank for 1.8 s, every 5.2 s | wobble |
| Factory | Toy soldier (x2, reference hazard) | A flashing lane light and a drum (1 s), then marches into the lane for 2.6 s, every 6 s | bump (solid) |
| Factory | Swinging candy cane (x2) | Hangs from a gantry, the tip swings 6 m across the road, 3.2 s cycle | bump |
| Factory | Spinning gear | A toothed wheel with one arm at the roadside | bump |
| Factory | Falling gift box (x2) | A shadow grows for 1 s, the box drops and stays 1.4 s, every 4 s | bump (solid) |

## Race flow and ranking

Briefing (skippable), the usual 3 s countdown, then exactly 120 s. The race ends when every connected player has
finished or the timer runs out. Ranking: finish order, then checkpoints passed, then distance along the course.
Points are the match's placement points (decision 055): with N players, 1st scores N down to 1 for last. The results
board shows the finish time, checkpoints and falls.

## Multiplayer

Same room, protocol and player-side movement as every stage (decision 054): each browser drives its own kart and
sends its position; the room checks every report (speed within the kart's limit, road edges, gaps, props), owns
checkpoints, falls, rewinds, bumps, Santa, gift boxes, power-ups, hazard hits, finish and results, and corrects a browser through the teleport epoch when it
moves a kart (rewind, checkpoint pull-back). Bots drive the same controller in the room. Race events go out as
`{ t: 'rush' }` messages: bump, fall, rewind and finish to everyone (effects and the feed), checkpoints to their own
player only. Protocol v16 adds `round.rush` (`cp`, `prog`, `fin`, `falls`, `ghost`, `gates`; Phase 02: `spin`,
`boxes`, `inv`, `fx`, `frost`, `santa`; `decoys` removed in decision 086). Phase 02 events: `item` (to its own player), `use`, `hit` (`by: 'REINDEER'` for a roadblock; decision 096 removed `shield`; public `blocks` lists roadblocks),
`santa`, `santaWarn`. A position report's flag 4 asks to use the power-up held. A hazard hit on a
browser's kart arrives as an event and the browser applies it (as with bumps).

## HUD

Laid out as the reference pack's HUD sheet, in the same frosted style as the other stages:

| Where | What |
|-------|------|
| Top left | `STAGE 03 / 03 · CHRISTMAS RUSH` chip, points |
| Top centre | Race clock (amber with a "Final 30 seconds!" notice at 30 s, red with ticks in the last 10 s) |
| Top right | Position (3rd / 30) and checkpoints |
| Bottom left | Speed and the Space boost dial with its cooldown |
| Bottom centre | Progress strip coloured by section, every kart's dot, the section name |
| Bottom right | The power-up held (icon, name, F) or what is running |
| Centre | Santa's warning, "Santa got you! Rewinding • 5 seconds", falls, rewinds, checkpoints, power-up notices, finish |

No Red Light signal panel. The control hints at the bottom read W gas, S brake, A D steer, Space boost, F power-up.

## Performance (Phase 02, measured)

| What | Number | Where |
|------|--------|-------|
| Room tick, 30 karts (28 bots + 2 drivers) with Santa, power-ups and hazards | 0.64 ms average, 1 ms p95, 5 ms max (budget 33 ms) | `npm run test:rush` |
| Engine only, 30 bots | about 0.3 to 0.4 ms per tick | `/tmp` simulation, unit test |
| Snapshot | about 3.0 KB at 20 Hz for 30 players (was 2.7 KB) | `npm run test:rush` |
| Kart fleet | 30 karts in 5 draw calls | `npm run test:e2e:rush` |
| Course dressing | about 4,300 low-poly shapes merged into 2 draw calls (Low quality: about half the small details) | `npm run test:e2e:rush` |
| Whole frame, Medium, 30 karts + drivers, Phase 02 | about 60 draw calls, 290k triangles (Phase 01: 41, 128k) | `npm run test:e2e:rush` (SwiftShader) |

Rendering and network are measured separately: the numbers above are the room (server tick, snapshot size) and the
frame (draw calls, triangles). No physics engine, no new dependencies, no volumetrics or particles, no real-time
lights beyond the sky fill and two directional lights (every bulb and lamp is an unlit glowing mesh). Real Intel Mac
and integrated-GPU frame rates are still to be measured on the hardware (Phase 03 full multiplayer test); the cloud
renders with SwiftShader, which says nothing about frame rate.

## Phase 03: final polish, audio, UI and performance (decision 062)

Gameplay is unchanged: the controller, colours, checkpoints, rewind, Santa rules, power-up rules, hazards, timer
and ranking are the Phase 02 code. The only shared change is data: `results()` also reports `gifts` (power-ups
collected) and `rewinds` for the results board.

- **Environment**: grand plaza tree (5 snowy tiers, gold garland, baubles, star), bulb garlands over the grid,
  lollipops; gingerbread houses with icing scallops, gumdrops, candy-cane doors and peppermint discs; market racing
  line; snowy canyon walls, candy lamps and glowing gap lips on the bridge; running lights, tunnel rings and drop
  arrows on the coaster; snow lips and frost sparkles on the lake; tyre tracks in Santa's lanes; striped pipes,
  wall gears and toy blocks in the factory; a gift-box finish gateway. A ring of snowy mountains far outside the
  fog. Canvas-made road, snow and cracked-ice detail textures. Contact shading baked into vertex colours (no
  lights added). Small balls use a 20-triangle bead.
- **Kart**: one shared geometry for all 30 (sloped nose, cowl, bumper, side pods, fenders, spoiler with end
  plates, headlights, tyres with silver hubs), still 5 draw calls for the fleet.
- **Driver** (existing contestant model, bone rotations only): lean into steering, head jolt on bumps and hits,
  dizzy recovery after a rewind, arms up for 6 s after finishing; the kart hops and spins once at the finish; the
  winner keeps cheering on the results.
- **Santa**: sleigh with gold trim, runners and a toy sack; Santa waves, then points during the warning; reindeer
  gallop faster on the charge; the sleigh swoops and shakes before it charges; a star burst on a hit or a shield.
- **Hazards**: elves and snowmen spring out with squash and stretch; each warns with a sound within 45 m.
- **Power-up effects** (instanced, short): Turbo peppermint streaks, Float glow globe, Shield bubble, Decoy
  translucent kart, Frost icy patches, Pulse two rings.
- **Audio** (synthesised, no files): wind plus a layer per area (village bells, market murmur, coaster clatter,
  lake shimmer, factory hum); engine pitch and filter follow speed and throttle, road and ice noise; Santa bells
  and hooves by distance; boost, brake, bump, fall, rewind, checkpoint, gift pickup (golden chime), each power-up,
  expiry, Santa warning and hit, hazard warnings, final 30 seconds, last-10-seconds ticks, finish fanfare. Rate
  limited so 30 karts do not flood the mix. Stage 01's ambience and heartbeat stay off in this stage.
- **HUD**: the clock turns amber at 30 s and red at 10 s with a "Final 30 seconds!" notice; the rest is Phase 02.
- **Results**: winner card (kart colour, name, finish time or "Leader when time ran out") and a board with rank,
  driver, time or progress, gifts, rewinds and points. Unfinished drivers rank by checkpoints, then progress.
  Match scoring is unchanged (placement points, decision 055).

| Measured (cloud, SwiftShader, 30 karts) | High | Medium | Low | Budget (Medium) |
|---|---|---|---|---|
| Draw calls | 56 | 62 | 58 | 200 |
| Triangles | 315k | 336k | 265k | 600k |
| Shader programs | 71 | 54 | 54 | |
| Programs compiled during play | 0 | 0 | 0 | 0 |

Network, measured separately (`npm run test:rush`, 2 drivers + 28 bots): room tick 0.63 ms average, 1 ms p95, 4 ms
max; snapshot 2.9 KB at 20 Hz; in `npm run test:e2e:rush` the guest sees the host's kart at the same position the host
reports, with 0 room corrections. Real Intel Mac and 30-real-player tests are still to be done.

## Painted surroundings, Canyon Cliff Jump, flips and the night (decision 063)

Owner, 15 Dec 2026 11:17 AM Manila. What changed:

- **Outside the track is painted.** Two matte panoramas on cylinders round the course, like Stages 01 and 02:
  `MP04_NorthPole` (snowy ranges, foothill forests, two villages, 4096x1024) far out and `MP05_Forest` (a snowy
  forest band, 4096x512) just outside the course. Each has a light layer (windows, string lights) that is added on top
  and glows at night. They replace the 3D cone mountains, cone pines, houses and candy canes.
- **The track is textured per area** (512 px tiling WebPs): plaza and coaster asphalt with tyre lanes and cracks, market
  cobbles, peppermint planks on the bridge, packed snow road with ruts on the lake and Santa lanes, steel plate with
  hazard edges in the factory; painted snow ground, lake ice, canyon rock under raised road. Kerbs stay red and white.
- **Trees** are painted sprites (pine, spruce, fir, decorated fir with baubles and a star), three crossed planes each,
  unlit and tinted by the time of day. **Gift boxes** are Stage 02's wrapped boxes (its atlas) in piles beside the grid,
  round the course and at the finish. **Christmas lights**: bulb strings along every barrier and across the road on
  candy poles, glows, light pools under lamps and gift piles.
- **Night section.** Evening through the plaza, market, bridge and coaster; the coaster tunnel turns it to night (deep
  sky, stars, a slow aurora, moonlight, dark backdrops with lit windows) for the Frozen Lake, Santa's Pursuit and the
  Toy Factory. Bulbs and pools brighten, and your kart throws a headlight pool ahead.
- **Canyon Cliff Jump** (Peppermint Bridge, `track.gaps` with `cliff: true`): the cliff road climbs to 9 m, ends at a lit
  candy kicker and an 18 m full-width chasm; it is cleared only at 14.5 m/s or more (top speed is 18, boost helps), and
  the far lip has green landing lights. A CANYON JUMP sign warns you (decision 097 removed the "Cliff jump ahead" HUD notice). Falling in is a
  normal fall and 5-second rewind. The two small side gaps earlier on the bridge stay.
- **Flips** (`RUSH.flip`): a near head-on crash at 11.5 m/s or more into a barrier or a layout prop, landing a jump turned
  more than 35 degrees away from the road, or a hard kart hit (13 m/s closing speed, 20% chance, seeded, never in the first 10 s off the grid) rolls the kart
  over for 1.4 s, then the usual rewind to where it was 5 seconds earlier. Hazards still never rewind (reference pack).
  Your browser reports its own flip (report flag 8); the room decides for bots and kart hits. Results count flips.
- **Lobby.** The race panels (speed and boost, power-up, progress strip) show only once the race starts, so the
  pre-game screen is the same card as Stages 01 and 02, with Add random players.

Art is code-painted by `tools/stage03/generate_rush_art.py` (fixed seeds, no photos or AI images; it reuses Stage 02's
painting kit). Higgsfield had no credits left and free asset sites are blocked from the build machine. Measured
(`STAGES=03 npm run test:perf`, 30 players): high and medium 75 draw calls, 333k triangles; low 73 and 261k.

## Snow mountain, festive night and candyland (decision 064)

Owner, 15 Dec 2026 2:22 PM Manila. The Canyon Cliff Jump is now a snow mountain: the cliff road runs along a ridge cut
between two rounded snowy peaks (one terrain mesh, `snowMountain` in `RushArt.tsx`), with shoulders that dip beside
the open edges, pines on the slopes, a sheer icy-blue cliff each side of the chasm, icicles under both lips and a golden
ramp with white arrows. Bridge pillars stop where the mountain carries the road. The tree sprites were upside down
(fixed). The sky is a bright afternoon blue, and the night a blue-violet Christmas night with stars and a green-pink
aurora and warm lights (never black). Surfaces are clean and glossy: a blueberry-licorice road with white edges and a
candy-red centre line, caramel cobbles with icing joints, a glossy peppermint deck, glossy kit materials. Giant candy
canes, lollipops, gumdrops, chocolate bars and wrapped sweets stand beside the road (scenery, no collisions).

## Mixed Christmas and dessert scenery and obstacles (decision 065)

Roadside slots near the road are mostly sweets, desserts and Christmas things (`mixedProp` in `RushArt.tsx`), with
trees in between; the far band is forest with giant sweets in it. Obstacles keep their gameplay and hit areas but some
wear another look (`OBSTACLE_LOOK` in `RushLive.tsx`): reindeer sled, stocking-in-a-box, pop-up reindeer, marching
gingerbread man, swinging sock, cookie wheel, falling cupcake. All in the one candy mesh: no extra draw calls.

## Tests

- `npm test`: `packages/shared/test/rush.test.ts`, 38 tests: course, controller, boost, walls and falls, checkpoints,
  rewind and fallback, bumps and cooldowns, ghosting, 120 s timer and ranking, a 30-bot race, 30 kart colours;
  Phase 01.5: the loop, the guided coaster (5 to 7.5 s, steering limited, no falls), ice patches only, bridge gaps
  (fall, Float crosses, ramp gap at speed), conveyors, boost ramp and the speed cap, the waiting spot off the road;
  Phase 02: hazards in their areas, obstacles deterministic and never blocking the road, hazard hits never rewind and
  have a cooldown, Santa (1.2 s warning, one lane, knock then one rewind, 12 s repeat guard, shield, decoy),
  power-ups (8 boxes max, one held, no pickup while holding, F once, Turbo, Frost Trail, Pulse), no overlapping
  rewinds
- `npm run test:rush`: 30 players in a real room (2 scripted drivers + 28 bots), a full race: grid and colours, a
  fall off the bridge and its rewind, a teleport report that cannot skip gates, checkpoints in order, results and
  points; Phase 02: Santa warns before every hit, every Santa hit gives exactly one rewind and never twice in 12 s,
  never more than 8 boxes, pickups private, F (flag 4) uses the item, hazard hits never cause falls, the coaster
  ride takes about 6.7 s for a real driver. This is a simulation with 2 scripted clients and 28 bots, **not** 30
  real players.
- `npm run test:e2e:rush`: two browsers + 28 bots: menu card, 30 coloured karts, HUD parts and their places, driving,
  Space boost and its cooldown, F with nothing held, sync, the dressing, obstacles, Santa and the gift boxes drawn
- `npm run test:e2e:rush` (Phase 03): audio loops running, the final-30 notice, the results board (one row per
  player, winner card, gifts/rewinds/points), unfinished order by checkpoints then progress
- `tsx tests/e2e/menu-art.mjs STG03`: the main menu background (the start grid)

## Jingle Rush: candyland midground, shared scoring, optimisation (decision 066)

- Name: Jingle Rush on the menu card, HUD title, briefing and the start banner.
- Midground: `MP05_Candyland` (8192 x 768 WebP plus a half-size light layer), painted by `tools/stage03/candyland_band.py`
  (run through `tools/stage03/generate_rush_art.py`). Areas: gingerbread village, frozen lake, lollipop forest,
  Sugarplum City, candy river with a cane bridge and mill, pine woods with a cupcake hill. It replaces the forest band.
- Placement: an outer curtain that follows the course about 70 m past the farthest road in each direction
  (`hullCurtain`), and an infield curtain 55 m in from the nearest road, facing out (`innerCurtain`, writes depth).
  `window.__cn.assets().matte` reports both.
- Scoring and results: the same as Stages 01 and 02: placement points (N..1) and the shared stage board under the podium.
- Optimisation: the roadside sweets (`RUSH_CANDY`) and dressing (`RUSH_DRESSING`) are split into 80 m cells
  (`chunked` in `rushKit.ts`) so the camera culls what is out of view. Perf (SwiftShader, 30 players): high 93 calls /
  327k triangles, medium 93 / 319k, low 99 / 279k (was 80 / 464k high).

## Gameplay and feel (decision 067)

- **Bump flips.** A kart that is hit at 9 m/s closing speed or more flips 25% of the time (never in the first 10 s). Timeline: roll 2 s (`RUSH.flip.rollS`), respawn blink 1 s (`respawnS`), then the 5-second rewind at 3 s (`flipS`). Barrier crashes and crooked landings flip as before.
- **Camera.** The chase camera tracks the kart's road height (not the airborne pose) and samples the road at three points between kart and camera, so it never sinks under a ramp or a raised section.
- **Karts.** An original candy kart: sweet-shell tub, wafer side pods, cupcake engine with a cherry, wafer spoiler, sprinkles in the player's accent colour, frosting rim and drips, chocolate seat, peppermint steering wheel, candy-cane bumper, lollipop flag, holly and gumdrop headlights, on glazed donut wheels with cookie hubs. Low quality drops the sprinkles and half the drips.
- **Thin ice.** Superseded by decision 068 below (the ice now breaks).
- **Rounder shapes.** The scenery kit uses chamfered boxes (`sbox`) and the barriers have a rounded top. Low keeps plain boxes in the course dressing to stay inside its triangle budget.
- **Effects** (`RushFx.tsx`, two pooled point systems, 1400 + 1600 particles, 600 + 700 on Low): candy flames and sparkles on boost and Turbo, shimmer for Float and Shield, bursts for items, Santa, shields, flips, rewinds, bumps and the finish; wheel spray by surface (slush and puddle ripples on wet road, dirt crumbs on the market, snow on the lake, pursuit and bridge, glints on ice).

## Thin ice breaks (decision 068)

- **Rules (room, `RUSH.thinIce`).** 3 or more karts on a marked ice patch crack it over `crackS` = 2.2 s. Full cracks break it open: every kart on it sinks (`sinkS` 0.7 s), floats frozen (`frozenS` 2 s), then thaws onto the snow beside the hole at the same distance along the course (event `thaw`; no rewind; `RUSH.rewind.protectS` protection). The hole is open water for `openS` = 6 s; a kart that drives in sinks too, a Snowglobe Float passes over. Then it freezes over (`iceFreeze`). With fewer than 3 karts for `quietS` = 4 s the cracks heal over `healS` = 6 s. Public state: `rush.ice[i]` (0..1 cracked, 2 = open water) and `rush.sunk`. Bots steer to the solid side of open water.
- **Look (`RushIce.tsx`, 3 draw calls).** Each patch is Stage 01-style faceted ice plates (glassy blue, cold rim light) cut along jagged lines. Cracks grow out from the middle along those lines (white fracture, dark shadow, flicker while the crowd stays). On the break the plates split apart, tip and bob over dark icy water (spray, ice shards, a deep crack and a splash), and slide back together when it freezes. A sunk kart plunges, bobs up and floats inside the Stage 01 ice block (`game/ice.ts`), trembles just before the thaw, and bursts out.
- **HUD.** "The ice is cracking!" on a cracking patch, "Open water ahead!" approaching a broken one, "Through the ice!" with a thaw countdown while frozen; the feed shows "<name> fell through the ice".
- **Test hooks.** `window.__cnCrack` (0..1 cracked, 2 = broken) and `window.__cnSunk` (player ids drawn frozen) for review shots.


## One kart across the ice, candy arches, new HUD (decision 069)

- **Thin ice (`RUSH.thinIce`, replaces the decision 068 crowd rule).** The first kart onto a patch is its crosser (event `iceCrack`): the patch cracks along with it and the ice falls in `trailM` = 2.5 m behind it, so nobody can follow. Once it is across (or gone, or after `holdS` = 6 s) the rest falls in over `collapseS` = 0.8 s (event `iceBreak`). Every kart on the fallen part sinks, floats frozen and thaws beside the hole as in decision 068. Open water lasts `openS` = 5 s, then the patch freezes over (`iceFreeze`). Public state `rush.ice[i]`: 0 whole, 0..0.99 the crosser's way across, 2..3 collapsing (2 + share fallen). Bots go round a patch another kart is crossing, choosing the widest lane between the patch, the lake's props and the barrier, and ease off while changing lanes on the ice.
- **Ice look (`RushIce.tsx`).** Cracks run along the patch with the crosser; behind it the plates tip, sink and slide under one by one from the near end, with dark water where they were; they rise back when it freezes. HUD: "Keep going! The ice is falling in behind you" for the crosser, "The ice is cracking! Someone is on it" approaching a crossed patch, "Open water ahead!" on a collapsing one.
- **Scenery.** No houses beside the course (only in the painted backdrop). A few giant presents, candy canes, lollipops and wrapped sweets lean at play angles (`Kit.leaning`); the near-road scenery is about half as dense as before. Stall obstacles are giant wrapped presents (`RUSH_PROP_GIFTS`). Start (red), finish (mint) and checkpoint gates are round candy-cane arches with gumdrops and bulbs. The candy kit is glossier and reflects a small painted sky (`candyEnv`). Plaza and factory roads are dry (sugar dust and sprinkles from the wheels, satin finish).
- **HUD.** Top left: your name on a badge in your kart's colours. Top centre: the clock. Top right: the buttons. Bottom left: your placement, big, with the held power-up (F) and a thin boost bar. Bottom centre: key guide, title and room. Notices in the middle are kept.
- **Fixes and performance.** Kart height comes from the exact road height (re-projected when the cached hint is stale); small-jump hops scale with the entry speed; a kart that drops off a lip rolls over the edge first. Far drivers animate every 2nd / 3rd frame; particle pools are smaller.

## Softer backdrop and Jingle Rush music (decision 071)

- **Backdrop (`tools/stage03/candyland_band.py`, `RushArt.tsx`).** The owner found the candyland panorama "too much of a cutout". It is now painted in depth tiers: after the far hills, after the back rows (forests, skyline, back houses) and after the area fronts, `depth_haze` washes everything painted so far toward the air colour and softens its edges (premultiplied, so no dark fringes), so far things are paler and softer than near ones. `horizon_mist` adds a soft mist round every silhouette that fades up into the sky, so the top edge no longer ends in a hard cut line. The night window lights are crisper with smaller halos. In the game the upper part of the painting takes a little more of the air colour, the night lights are less blown out, the outer curtain stands 95 m past the road (was 70) and the infield curtain 72 m in (was 55); the infield curtain is blended (alpha) while still writing depth.
- **Music (`rushMusic.ts`).** An original candy-Christmas kart-race tune, synthesised with the Web Audio API (no files, not an existing song): 152 BPM in F major, a 2-bar intro, then A A' B A (32 bars, about 50 s) looping; glockenspiel-like bell lead, off-beat "pah" chord stabs, a bouncy root/fifth bass, a soft kick and clap, sleigh bells on every eighth. It plays all through Jingle Rush on the ui bus (no hall reverb): lobby and briefing at 0.5, the race at 0.85, results at 0.32; in the final 30 seconds the tempo lifts 8 % and a sparkling counter-arpeggio joins in. Mute and volume apply. Test hook: `window.__cnRushMusic()`.

## No hiss, old Intel Macs, player-side power-ups (decision 072)

- **Sound.** No looping noise beds anywhere (they stacked into a "waterfall" hiss through the hall reverb): the ambience keeps distant sleigh bells and the factory's low hum, the kart keeps its engine and brake scrub, and the music's sleigh bells are short tonal pings. Stage 01 and 02 lost their wind loop too (`game/audio.ts`).
- **Old Intel Macs.** Integrated Intel graphics start Auto on Low at 1x without multisampling (`qualityStore.ts` `weakGpu`, `Scene.tsx`), with a 0.75x resolution step below. On Low, `litMaterial` (`rushKit.ts`) gives the scenery kit, road, ground and karts diffuse Lambert materials. Medium and High keep the glossy candy look.
- **Player-side.** Turbo and Float start in the browser when F is pressed; the room's `use` echo is then not applied twice. Shield, Decoy, Frost Trail and Pulse act on other karts, so the room still decides them (their sound plays at once).

## Safe respawn, Stage 01 quality render, wider track (decision 074)

- **Safe respawn.** A rewind still goes about 5 s back, then moves to a safe spot: at least `RUSH.rewind.iceClear` (5 m) clear of thin ice, deck gaps and the coaster (`rampRunup`, 45 m, before the Canyon Cliff Jump so there is room to build speed), `laneMargin` (3 m) inside the barrier and nearer the middle on open edges, on a lane clear of props and moving obstacles, facing down the course (`RushEngine.safeSpot`, `unsafeAt`).
- **Fog and mist (like Stage 01).** Exponential fog (`RUSH_FOG.density` 0.0082: 100 m 49 %, 150 m 80 %), candy lavender in the evening and festive blue at night; the low sky and both painted layers fade into it by distance, capped (mountains 0.76, midground 0.78) so a soft silhouette stays. `RushAtmosphere.tsx`: a ground mist layer (two on Medium/High), mist banks across the road every 120 / 85 / 70 m, haze walls 16 m (and 34 m) beside the course that fade out near any other part of the road. Each kind is one merged mesh; every sheet fades out in front of the camera and at its ends.
- **Blizzard.** 900 / 2,000 / 3,200 snowflakes (Low / Medium / High) in a 56 x 26 x 56 m box that travels with the camera; the wind gusts, flakes flutter and near ones are larger and softer. One draw call; the positions are computed in the vertex shader (nothing uploaded per frame).
- **Light.** Soft additive beams under every lamp post (one mesh, stronger at night) and warmer light pools on the road.
- **Textures.** `tools/stage03/candy_textures.py` (1024 px, seamless, fixed seeds): blueberry road, gingerbread cobbles with icing, peppermint planks, packed-snow road, fresh snow, lake ice, wafer factory floor, each with a normal map, plus `T03_Glaze` (a dry sugar sheen: roughness x0.62 to x1, never wet) and `T03_Frost` (the Frost Trail's faceted ice puddle, with instanced crystal shards). No dirt, grime or wear. Low drops the normal and roughness maps (Lambert).
- **Wider track.** `TRACK_WIDEN` (1.5) in `track.ts` scales every road width and every lateral position (props, gaps, conveyors, pads, gift boxes, Santa's lanes, obstacles, the grid). The thin-ice patches keep their inner edges, so the snow line between them gets the extra width. Coaster steering `RUSH.coaster.latMax` 3.3 m.
- **Budgets (30 players, `test:perf`).** High 103 calls / 432k triangles, Medium 105 / 439k, Low 101 / 351k.


## Stage 01's environment treatment in snow, realistic power-up effects (decision 077)

- **Backdrop**: four painted snowy matte layers (`tools/stage03/snow_matte.py`, `STAGE_03_MATTE.json`): RS01 clouds (1000 m past the course edge), RS02 high peaks (700 m), RS03 ridges with pines (360 m), RS04 snowy woods (190 m). Each fades into the fog by distance with a cap per layer. The old MP04/MP05 panoramas are no longer painted or loaded.
- **Midground** (`RushMidground.tsx`): instanced 3D snowy pines, Stage 01 tree cut-outs (dusted with snow), snow drifts and a few giant sweets outside the barriers. Counts per tier: Low 110/260/26/10, Medium 280/520/44/18, High 520/760/60/26 (pines/cut-outs/drifts/sweets).
- **Sky** (`RushSky`): misty frosted-blue day and teal-blue night, fog 0.0094, a moon disc + halo, aurora by day (0.16) and night (0.34).
- **Effects** (`rushFxMaterials.ts`): boost/Turbo flame cones and your own speed lines; glass bubble Shield; snow-globe Float; Pulse shockwave. Review hooks: `window.__cnFx = { id: 'T'|'S'|'F' }`, `__cnBoostLook = 1`, `__cnPulseAt(x, y, z)`.

### Follow-up (owner, 16 Dec 2026 5:49 PM Manila)

- **Menu**: stage cards have no icons.
- **Roads**: UVs in world metres (4 m cobble, 6 m planks, 8 m elsewhere), no stretching; finer grain in `T03_Asphalt`; pink centre dashes and white edge lines are geometry, not painted into the texture.
- **Background lines**: the Rush mist walls are gone (they drew tall vertical bands); Stage 01's vertical mist banks fade out edge-on.
- **Santa**: idle beside the road on the ground; warn, charge down the zone, turn on the road (a blocker, `turnS` 1.0 s), warn and charge back up another lane (`passes` 2), then stop on the road as a blocker. He stays parked where the last charge stopped (owner, 16 Dec 2026 6:55 PM) and only leaves that spot to warn and charge again once karts come up to a zone (at least `restS` 1.4 s later). Bots and the test driver pass him in another lane. Never in the air.
- **Canyon ridge**: arc-length UVs, snow normal map, no icicles.
- **New obstacles**: glove boxes (spring punch toward the road centre: warn 0.7 s, punch 0.14 s, hold 0.55 s, back 0.35 s), reindeer walking sideways across the road, giant lollipops that topple across a lane (warn 1 s, fall 0.4 s, down 1.8 s, rise 0.7 s). Placed in the plaza, market, bridge approach and pursuit sections.
- **Power-ups**: Snowglobe Float is not given by gift boxes (`RUSH_BOX_ITEMS`); the course has no jumps that need it.
- **Final results**: one restart button (Retry Stage).

## Mistier background, realistic pines, whiteout (decision 078)

- **Background**: RS04 (striped woods) removed; RS01-RS03 take more fog.
- **Pines**: every plain pine is a Stage 01 conifer cutout (`pineCutouts`); decorated Christmas trees stay painted sprites. Counts: midground Low 220 / Medium 420 / High 600, roadside about 60 % of the layout's tree props, roadside sprites about two thirds.
- **Whiteout** (`RUSH_WHITEOUT` in `RushArt.tsx`): s 1065-1160, 35 m ramps; fog density x3.4 and lighter, sky and matte layers fade out, blizzard wind x5.5 with bigger flakes. Visual only. Review hook `window.__cnWhiteout = 0..1`.

## Realism pass (decision 080)

- **Suspension** (`stepSusp`, `KartFleet.tsx`): roll target = sideways acceleration x 0.0065 (max 0.11 rad), pitch target = -forward acceleration x 0.0045 (max 0.06 rad); springs k 110, damping 11; road chatter by section (`ROUGH`: plaza 0.25, market 1, bridge 0.8, coaster 0.35, lake 0.15, pursuit 0.55, factory 0.25). Visual only.
- **Contact shadows**: `RUSH_KART_SHADOWS`, 2.9 x 3.8 m soft oval at the road height under each kart (`KartPose.gy`), smaller when the kart is in the air, hidden while falling or sunk. Fleet = 6 draw calls.
- **Snow glitter**: `snowGlitter()` in `RushScene.tsx` on the snow ground material.

## Lamps and night light (decision 081)
- No lamps, lamp glows or light pools by day (plaza to the coaster). The bridge deck posts end in a candy knob.
- At night (`nightAt(s) >= 0.5`, `rushLamps.ts`): candy-cane umbrella lamps every 30 m (46 m on Low), alternating sides, a striped post, a bead hook over the road edge and a red or green candy umbrella over the bulb.
- Light comes only from real sources: a glow round each bulb, a soft warm pool on the road under it, and a few real point lights that follow the lamps nearest the view (High 4, Medium 2, Low none: `LAMP_LIGHTS`). No visible light cones; no pools under the thin bulb strings.
- Night is a little darker (hemisphere 0.75, moon 0.5, exposure 0.8, darker night fog and sky); glows and pools are not dimmed, so the lamps lead.

## Water, three power-ups, firmer bumps (decision 086)
- Water zones (`track.water`): Gingerbread Market (2 slush), Frozen Lake (1 deep, 1 slush), Santa's Pursuit (1 slush, 1 deep). Each covers part of the road; there is always a dry line beside it.
- Deep water: speed limit x0.5 while in it and 0.35 s after. Slush: 2.5 s of grip x0.16, steering at x0.35 speed, and a slow sway of the tail. No HUD or timer.
- Power-ups: Peppermint Turbo, Bubble Shield (replaced by the Reindeer Roadblock in decision 096), Icicle Path only. The Snowglobe Float, Gingerbread Decoy and Jingle Bell Pulse are removed everywhere (item list, gift boxes, HUD icons, sounds, effects, engine, protocol `decoys`). Icicle Path: a 1.3 s spin-out for rivals (no steering or throttle, speed x0.55), then 1.6 s before another spin. The shield blocks every hit while it is up.
- No show-only jumps: only the Canyon Cliff Jump.
- Bumps: shove = 0.55 x closing speed (at most 7 m/s) along the line between the karts, the hitter loses 35 % of it, a turn of up to 0.35 rad. Props and obstacles: 30 % bounce on a firm hit and a turn of up to 0.45 rad.


## Small puddles, clear field, cliff fog, quicker safe rewind (decision 089)
- Water: four puddles about two karts big (market slush, lake deep, lake slush, pursuit deep), each an irregular round blob (`waterAt`, `blobEdge`); the physics and the drawing use the same shape.
- No plain trees in the field: the pursuit pine is a giant gift, roadside trees are decorated Christmas trees, plain pine cutouts stand 45 m or more from any road.
- First half of the race: six moving obstacles (lollipop, peppermint, elf, cart, reindeer, glove), one of each, the start straight clear.
- Cliff fog: fog x4.2 from 42 m before the chasm to just past it (`RUSH_CLIFF_MIST`, eased over 28 m; review hook `window.__cnCliffMist`).
- Rewind: 3 s back from the fall or flip (`backS` 3, `incidentAt`); a flip still rolls 2 s and blinks 1 s. Put-back spot: 60 m before the cliff ramp (`rampRunup`), the middle of a road with an open edge, never in water, clear of moving obstacles for the next 3 s (`obstacleLookS`).
