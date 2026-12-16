# Performance: all three stages

Last measured **16 Dec 2026** (final pass, decision 073) with `npm run test:perf`.

**Where:** the cloud container, which has no GPU. That means:
- the browser is headless Chromium with SwiftShader software rendering
- the viewport is 800 x 450 at a pixel ratio of 1
- the server is the Worker under `wrangler dev`

**Players:** 30 in every run, one page plus 29 server bots.

**No Intel Mac and no real GPU was tested.** These numbers carry over to real hardware: draw calls, triangles, lights, shader counts and the absence of compile hitches. These don't: frame rates and frame times measured under software rendering. Someone has to play it on the reference Intel Mac to confirm it is smooth.

## Results

| Stage | Tier | Draw calls | Triangles | Lights (shadow) | Shaders | Compiled mid-play |
|---|---|---|---|---|---|---|
| 01 Red Light | High | 156 to 242 | 252 k | 13 (1) | 93 | 0 |
| 01 Red Light | Medium | 131 to 135 | 246 k | 9 (0) | 37 | 0 |
| 01 Red Light | Low | 130 to 134 | 233 k | 2 (0) | 36 | 0 |
| 02 Agawan Base | High | 92 | 216 k | 4 (0) | 82 | 0 |
| 02 Agawan Base | Medium | 90 | 211 k | 4 (0) | 63 | 0 |
| 02 Agawan Base | Low | 88 | 197 k | 4 (0) | 63 | 0 |
| 03 Jingle Rush | High | 100 | 425 k | 3 (0) | 85 | 0 |
| 03 Jingle Rush | Medium | 100 | 449 k | 3 (0) | 68 | 0 |
| 03 Jingle Rush | Low | 97 | 328 k | 3 (0) | 69 | 0 |

Stage 01 High draws its shadow map every second frame, so its count alternates between the two numbers shown.

**Budgets** (enforced by `test:perf`), for 30 players:

| Tier | Draw calls | Triangles |
|---|---|---|
| High | 260 | 900 k |
| Medium | 200 | 600 k |
| Low | 150 | 400 k |

Every stage and tier is inside its budget. Stage 01 is the heaviest stage: on High it adds bloom, 4x MSAA and one shadow light. Agawan Base and The Hunt draw well under half of Stage 01's calls.

Triangle counts vary by about 10 % between runs, because they depend on where the bots are standing.

Final pass, decision 073 (16 Dec 2026): before it, Stage 01 measured 268 / 145 / 162 calls (High / Medium / Low), over budget on High and Low, and every contestant frozen in ice added 9 calls (so a red light that froze ten players added 90). The floodlight beams and lamp glares are now two baked meshes (16 calls to 2) and a held block of ice is one baked mesh (9 calls to 3 per frozen player, Stages 01 and 03). `npm run test:draws` lists which objects make the calls of one frame. Network (`npm run test:netsize`, 30 players): snapshots are about 1.6 / 2.9 / 2.8 kB at 20 Hz in Stages 01 / 02 / 03, and Chrome negotiates permessage-deflate with the room, so the wire carries a fraction of that.

Decision 057 (3 Dec 2026): Stage 02's fog, mist and lamp cones measured 90 / 88 / 85 draw calls (High / Medium / Low, 30 players), no shaders compiled mid-play. Stage 01's scattered barricades keep the same merged kit meshes. Stage 01 Low measured 157 to 158 calls in this container on both main and this branch (148 the day before): bot positions move it by about 10, so it sits at the edge of its 150 budget whatever this change does.

Decision 056 (2 Dec 2026): Stage 02 lost the decorative light poles and most hanging parols (80 calls, 172 to 195 k triangles); Stage 01's new sweepers and hammers add three draw calls (one merged frame mesh, two instanced meshes, no shadows) and measured 257 / 142 / 148 calls on High / Medium / Low with 30 players, inside budget, no shaders compiled mid-play.

Stage 02 re-measured **2 Dec 2026** after decision 055 (utility poles, gutters, wet street, plaza tree). The poles, cables and the bigger tree join the existing merged meshes and line set; the gutters and the wet-ground light reflections add one draw call each. No real-time lights were added: the wet look is a gloss mask on the ground materials plus mirrored glow sprites.

## What keeps lower-end machines smooth

- **Adaptive quality** (default "Auto"):
  - When the average frame rate stays under 50, it first lowers the render resolution (1.25, then 1, then 0.85).
  - Below 40 fps at the lowest resolution, it steps the tier down (High, then Medium, then Low).
  - It gives resolution back after smooth stretches. It never raises the tier during a session.
  - A tier the player picks in Settings is kept; only the resolution adapts.
- **Shader warm-up** (new on 26 Nov):
  - Once a stage and the contestants have loaded, and again after a quality change, every shader is compiled up front with `compileAsync`.
  - Before this, turning towards something new compiled its shader during play. On Chrome on macOS each compile can take 100 ms or more.
  - `test:perf` fails if any shader compiles while a stage is being played.
- **Stage changes don't count as slow frames** (new on 26 Nov):
  - The one-off hitch of building a stage used to be read as a slow machine, which cost a resolution step at every stage change.
  - The adaptive monitor now starts a fresh warm-up when a stage loads and when its shaders finish compiling.
- **Agawan Base glow sprites** (new on 26 Nov):
  - The glows are additive sprites. A big one close to the camera shades the same pixels many times over.
  - Their largest on-screen size is now capped per tier: High 112 px, Medium 84 px, Low 60 px (bulbs 48 / 40 / 32 px).
  - The cap scales with the render resolution, so the street looks the same from afar.
- **Name tags:** one DOM overlay for every tag. Since 26 Nov a tag's stacking order is written only when it changes, not every frame.
- **Earlier passes:**
  - Stage 01: pooled floodlights near the camera, and the shadow map redrawn every second frame.
  - The Hunt: pooled lamps (8, 5 and 0 lights on High, Medium and Low).
  - Agawan Base: one merged mesh per material and no real-time point lights.
  - Contestants: throttled animation for distant players and LOD by distance.
  - Remote players: a 100 ms interpolation buffer.

## Re-running

```
npm run build
SKIP_BUILD=1 NODE_PATH=$(npm root -g) npm run test:perf          # every stage and tier, about 4 minutes
STAGES=02 TIERS=high SKIP_BUILD=1 NODE_PATH=$(npm root -g) npm run test:perf
```
