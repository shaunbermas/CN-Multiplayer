// Two real browsers in one room (GDD M0 / §11.2) plus the S1-3 viewpoint screenshots, against the
// Cloudflare Worker (page + Durable Object room) running under `wrangler dev`.
//  - two Chromium contexts join through the web app and each sees both players
//  - player A walks forward with the W key; player B sees A move; A's prediction matches the server
//  - Prompt 07: both browsers load the Stage 01 environment GLB and THE_WATCHER.glb with no asset problems
//    (28 m Watcher, every clip present); The Watcher's clip follows the server signal (green / red);
//    decision 054: Beta's own browser catches Beta walking into red, Beta is frozen in ice (not eliminated), sees
//    the Frozen banner, thaws 2 s after the next GO, and the results show how often Beta was frozen
//  - screenshots: A's third-person view at spawn (Watcher readability), A after walking, B's view
// Builds the web app first. Usage: npm run test:e2e
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';
import { buildSchedule, segmentAt } from '../../packages/shared/src/index.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = Number(process.env.E2E_PORT ?? 8797);
// Test round length (test mode only). Long enough that a slow 2-core CI runner, where each check of the
// software-rendered pages takes seconds, still finishes the in-round checks before the round ends.
// 110 s (was 75): on GitHub's runner the software-rendered screenshots after the spot take ~30 s each, and a
// 75 s round could end before the spectator check ran. The checks themselves are unchanged.
// 160 s (was 110): when two check runs share the runner, every software-rendered step takes about twice as long, and
// a 110 s round ended before Beta could be caught (CI run 50186254891: green checked 75 s into the round).
const ROUND_S = 160;
const shots = `${root}tests/reports/screenshots`;
mkdirSync(shots, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const errors = [];
const t0 = Date.now();
const steps = [];
const step = (label) => { const line = `${((Date.now() - t0) / 1000).toFixed(1)} s ${label}`; steps.push(line); console.log(`[e2e] ${line}`); };
let greenClip = '', redClip = '', sigAtSpot = '', assetA = { watcherHeight: 0, watcherClips: [], quality: '', problems: [] };
const worker = startWorker(PORT);
let browser;

// Screenshots are review material, not checks: on the slow software-rendered runner one can time out while the game
// itself is fine (CI run 50212362316 lost a whole run to a 120 s screenshot timeout), so a missed one is noted, not failed.
const missedShots = [];
const shot = (page, file) => page.screenshot({ path: `${shots}/${file}`, timeout: 60_000 })
  .catch((e) => { missedShots.push(file); console.log(`[e2e] screenshot ${file} skipped: ${String(e).split('\n')[0]}`); });
const players = (page) => page.evaluate(() => window.__cn.players());
const waitFor = async (fn, label, ms = 30_000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return; await sleep(200); }
  throw new Error(`Timed out: ${label}`);
};

try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  // Low lighting tier (STAGE_01_LIGHTING.json): software WebGL in CI; the stage assets are the same.
  const url = (name, extra = '') => `http://127.0.0.1:${PORT}/?name=${name}&autojoin=1&quality=low${extra}`;
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  // Simulate a slow computer for player A (low frame rate): movement speed must not depend on frame rate.
  const throttle = Number(process.env.E2E_CPU_THROTTLE ?? 6);
  if (throttle > 1) await (await ctxA.newCDPSession(pageA)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const consoleErrors = [];
  for (const [tag, p] of [['A', pageA], ['B', pageB]]) {
    p.on('pageerror', (e) => consoleErrors.push(`${tag}: ${e}`));
    p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${tag}: ${m.text()}`); });
  }
  // Alpha joins first, so Alpha is the host; the test seed makes the round deterministic (test mode only).
  await pageA.goto(url('Alpha', `&testSeed=12345&testRound=${ROUND_S}&testBriefing=1&testStages=1`));
  await waitFor(async () => pageA.evaluate(() => !!window.__cn), 'Alpha joined first (host)');
  await pageB.goto(url('Beta'));
  await waitFor(async () => (await pageA.evaluate(() => !!window.__cn)) && (await pageB.evaluate(() => !!window.__cn)), 'both pages joined');
  await waitFor(async () => (await players(pageA)).length === 2 && (await players(pageB)).length === 2, 'both see 2 players', 90_000); // each evaluate on the throttled page waits for a software-rendered frame
  const assets = (page) => page.evaluate(() => window.__cn.assets());
  await waitFor(async () => { const a = await assets(pageA), b = await assets(pageB);
    return a.environment === 'ready' && a.watcher === 'ready' && b.environment === 'ready' && b.watcher === 'ready'; }, 'Stage 01 assets loaded in both browsers', 90_000);
  assetA = await assets(pageA);
  if (assetA.problems.length) errors.push(`Asset problems: ${assetA.problems.join('; ')}`);
  if (Math.abs(assetA.watcherHeight - 28) > 0.2) errors.push(`Watcher height ${assetA.watcherHeight} m in the browser, expected 28`);
  const roomA = await pageA.evaluate(() => window.__cn.roomId);
  const roomB = await pageB.evaluate(() => window.__cn.roomId);
  if (roomA !== roomB) errors.push(`Different rooms: ${roomA} vs ${roomB}`);
  // Decision 088: the stage shows once its shaders are compiled behind the loading screen (a 6x-throttled software
  // page on the CI runner takes a while); the first screenshot waits for that, as a player does.
  await waitFor(async () => !(await pageA.evaluate(() => !!document.querySelector('[data-testid=loading]'))), 'Stage 01 shown on Alpha', 180_000);
  // The loading screen gives up after 12 s (HOLD_MAX_MS); on the slow runner the throttled page can still be compiling
  // then, and a screenshot needs a finished frame. Wait until the warm-up has finished and the stage is drawing.
  await waitFor(async () => pageA.evaluate(() => { const r = window.__cn.renderInfo(); return r.probe.ms > 0 && r.calls > 0; }),
    'Stage 01 shaders compiled and drawing on Alpha', 300_000);
  await sleep(1500); // let the stage render and the camera settle
  await shot(pageA, 's1-3_start_view.png');

  const idA = await pageA.evaluate(() => window.__cn.sessionId);
  const zBefore = (await players(pageB)).find((p) => p.id === idA).z;
  await pageA.bringToFront();
  // Hold W until the server has A at least 8 m forward (cap 15 s). A fixed 4 s hold measured the runner, not the game:
  // inputs are sampled once per rendered frame, and on the 6x-throttled software-rendered page a frame can take
  // hundreds of ms, so 4 s of wall time sometimes carried only ~2 s of walking (7.94 m on GitHub's runner).
  await pageA.keyboard.down('KeyW');
  const holdStart = Date.now();
  await sleep(2000);
  while (Date.now() - holdStart < 15_000) {
    const me = (await players(pageA)).find((p) => p.id === idA);
    if (me && zBefore - me.z >= 8.5) break;
    await sleep(250);
  }
  const heldS = (Date.now() - holdStart) / 1000;
  await pageA.keyboard.up('KeyW');
  await sleep(800);
  // After stopping, the server finishes applying queued inputs; prediction and server must then agree.
  let serverA, predicted;
  const settleStart = Date.now();
  do {
    serverA = (await players(pageA)).find((p) => p.id === idA);
    predicted = await pageA.evaluate(() => window.__cn.self());
    if (Math.hypot(predicted.x - serverA.x, predicted.z - serverA.z) <= 0.05) break;
    await sleep(250);
  } while (Date.now() - settleStart < 5000);
  const fromB = (await players(pageB)).find((p) => p.id === idA);
  const moved = zBefore - fromB.z;
  if (!(moved > 8)) errors.push(`Player A moved only ${moved.toFixed(2)} m as seen by B after holding W ${heldS.toFixed(1)} s (expected > 8 m)`);
  const seenGap = Math.hypot(fromB.x - serverA.x, fromB.z - serverA.z);
  if (!(seenGap <= 0.5)) errors.push(`B sees A ${seenGap.toFixed(2)} m away from where A's server state has it (expected <= 0.5 m)`);
  const predictionError = Math.hypot(predicted.x - serverA.x, predicted.z - serverA.z);
  if (predictionError > 0.5) errors.push(`Prediction differs from the server by ${predictionError.toFixed(2)} m after stopping`);
  await shot(pageA, 's1-3_after_walk.png');
  await shot(pageB, 's1-3_other_player_view.png');

  // ---- S1-4: a full round through the UI. Alpha (host) starts; Beta keeps walking into the red light.
  const round = (page) => page.evaluate(() => window.__cn.round());
  step('host clicks start');
  await pageA.locator('[data-testid=start]').click();
  // Player A is CPU-throttled, so the click can resolve after the 1 s test briefing: accept any started phase.
  await waitFor(async () => (await round(pageB)).phase !== 'lobby', 'round started (seen by Beta)');
  await waitFor(async () => (await round(pageA)).phase === 'active', 'round active', 15_000);
  // Round screenshots and clip checks come from Beta (not CPU-throttled), so they fit inside the signal windows.
  step('round active');
  await pageB.bringToFront();
  // GREEN: The Watcher turns away, then loops its green clip (clip history, so slow polling cannot miss it).
  await waitFor(async () => (await assets(pageB)).clipHistory.some(([c]) => c === 'Watcher_GreenSignal'), 'Watcher_GreenSignal on GREEN', 60_000) // clip history, so waiting longer is safe on a slow runner (was 20 s)
    .catch(() => errors.push('Watcher_GreenSignal never played on GREEN'));
  const histG = (await assets(pageB)).clipHistory.map(([c]) => c);
  greenClip = histG.includes('Watcher_GreenSignal') ? 'Watcher_GreenSignal' : histG.at(-1);
  if (!histG.includes('Watcher_TurnAway')) errors.push(`Watcher_TurnAway never played at GREEN (clips: ${histG.join(', ')})`);
  await shot(pageB, 's1-4_green_view.png');
  step('green checked; Beta walks');
  // The Frozen banner can come and go faster than a check on a slow software-rendered page: record it in-page.
  await pageB.evaluate(() => {
    window.__frozenSeen = false;
    new MutationObserver(() => { if (document.querySelector('[data-testid=frozen]')) window.__frozenSeen = true; })
      .observe(document.body, { subtree: true, childList: true });
    // The ice, likewise, is recorded by the page on every frame: on a slow runner the freeze can be thawing or over
    // by the time a check from the test arrives (CI run 50234429652), which says nothing about whether it showed.
    window.__iceSeen = false;
    const id = window.__cn.sessionId;
    const look = () => { if (window.__cnThree?.scene.getObjectByName(`PLAYER_${id}`)?.getObjectByName('ICE_SHELL')?.visible) window.__iceSeen = true; else requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  await pageB.keyboard.down('KeyW');
  // Wait for the room's confirmation rather than polling for the short red window (slow software WebGL in CI can
  // miss it): Beta keeps walking, so Beta's browser catches Beta just after the first red's grace window (decision
  // 054: player-side) and the room freezes Beta.
  const idB = await pageB.evaluate(() => window.__cn.sessionId);
  await waitFor(async () => (await players(pageB)).find((p) => p.id === idB)?.frozen > 0, 'Beta frozen by the room', 90_000);
  step('Beta frozen');
  const betaNow = (await players(pageB)).find((p) => p.id === idB);
  if (betaNow?.status !== 'active') errors.push(`A frozen Beta should still be active (in the race), got ${betaNow?.status}`);
  // Checked at once: the freeze lasts only until 2 s after the next GO, and the Watcher checks below are slow in CI.
  // Frozen (decision 054): the banner shows, Beta's contestant is inside the ice, and holding W does not move Beta.
  await waitFor(() => pageB.evaluate(() => window.__frozenSeen), 'Frozen banner on Beta', 10_000)
    .catch(() => errors.push('Frozen player does not see the Frozen banner'));
  const iceShown = await waitFor(() => pageB.evaluate(() => window.__iceSeen), 'ice on Beta', 10_000).then(() => true, () => false);
  if (!iceShown) errors.push('The ice effect is not shown on the frozen contestant');
  // Held where caught (owner, 17 Dec 2026: "When I froze in stage 1 it lags or delay"): Beta's own contestant must
  // not slide back to the room's older copy of Beta's position while in the ice.
  const heldAt = async () => pageB.evaluate((id) => { const g = window.__cnThree?.scene.getObjectByName(`PLAYER_${id}`); const s = window.__cn.self(); const me = window.__cn.players().find((p) => p.id === id); const held = !!document.querySelector('[data-testid=frozen]') && !(me?.frozen > 0 && document.querySelector('[data-testid=frozen]')?.dataset.thawing === '1'); return g && s ? { gx: g.position.x, gz: g.position.z, sx: s.x, sz: s.z, held } : null; }, idB);
  const h1 = await heldAt(); await sleep(400); const h2 = await heldAt();
  globalThis.__heldCheck = { h1, h2 };
  // Judged only while still held in the ice at both reads (the thaw can start in between on a slow runner, and W is held).
  if (h1?.held && h2?.held) {
    const drift = Math.hypot(h2.gx - h1.gx, h2.gz - h1.gz), off = Math.hypot(h2.gx - h2.sx, h2.gz - h2.sz);
    if (drift > 0.05 || off > 0.05) errors.push(`A frozen contestant should hold still where caught (moved ${drift.toFixed(3)} m, ${off.toFixed(3)} m from the caught spot)`);
  }
  step('frozen checked');
  await shot(pageB, 's1-4_frozen_view.png');
  // The server stamps each spotting with its round time; the seeded schedule says which signal that was.
  const spotEv = (await pageB.evaluate(() => window.__cn.events())).find((e) => e.kind === 'spotted' && e.id === idB);
  sigAtSpot = segmentAt(buildSchedule(12345, ROUND_S), spotEv?.roundT ?? -1)?.signal ?? 'none';
  if (sigAtSpot !== 'red') errors.push(`Beta was spotted at ${spotEv?.roundT} s during ${sigAtSpot}, expected red`);
  // The Watcher reacts to the server's event: Watcher_Detect plays after the spot (clip history, so slow
  // polling cannot miss it).
  const spottedAtLocal = spotEv?.at ?? 0;
  await waitFor(async () => (await assets(pageB)).clipHistory.some(([c, t]) => c === 'Watcher_Detect' && t >= spottedAtLocal - 50), 'Watcher_Detect after the spot', 8000)
    .catch(() => errors.push('Watcher_Detect did not play after the server spotted Beta'));
  // Stage 1.5: the detection beam fires from The Watcher's optical-origin anchor after the server's spot.
  const fxB = (await assets(pageB)).watcherFx;
  if (!fxB?.anchor) errors.push('Watcher_OpticalOrigin anchor not found for the detection beam');
  if (!(fxB?.spotBeams >= 1)) errors.push(`Detection beam did not fire after the spot (${JSON.stringify(fxB)})`);
  const hist = (await assets(pageB)).clipHistory.map(([c]) => c);
  redClip = hist.includes('Watcher_Detect') ? 'Watcher_Detect' : hist.at(-1);
  // The red opens with FocusLock unless the server's spot lands inside FocusLock's first second: Detect then
  // takes over (by design, watcherAnimation.ts). Both are a correct red-light reaction; slow software frames
  // decide which one the client draws first.
  // Decision 037: no warning, so every red opens with the snap (TurnToField), then FocusLock or Detect.
  // Check the reds that have finished their opening (the last one may have just started).
  const reds = hist.map((c, i) => (c === 'Watcher_TurnToField' ? i : -1)).filter((i) => i >= 0 && i < hist.length - 1);
  // A slow software frame can land after a short red has already ended (the next clip is then a green one), but
  // while red lasts the snap must never skip straight to the hold or scan loop.
  const skipped = reds.some((i) => hist[i + 1] === 'Watcher_RedSignal' || hist[i + 1] === 'Watcher_ScanSweep');
  const locked = reds.some((i) => hist[i + 1] === 'Watcher_FocusLock' || hist[i + 1] === 'Watcher_Detect');
  if (!reds.length || skipped || !locked) errors.push(`Neither Watcher_FocusLock nor Watcher_Detect opened the red (clips: ${hist.join(', ')})`);
  await shot(pageB, 's1-4_red_view.png');
  step('detect checked');
  // Thaw: once the room's thaw time passes (2 s after the next GO), Beta is free to move again (still in the race).
  await waitFor(async () => { const b = (await players(pageB)).find((p) => p.id === idB); return b && !(b.frozen > 0) && b.status === 'active'; }, 'Beta thaws', 30_000)
    .catch(() => errors.push('Beta did not thaw after the freeze'));
  step('thaw checked');
  await pageB.keyboard.up('KeyW');
  const alphaStatus = (await players(pageA)).find((p) => p.id === idA)?.status;
  if (alphaStatus !== 'active') errors.push(`Alpha (standing still) ended up ${alphaStatus}`);
  // Round end comes from the server. The results message persists after the 20 s results screen closes, so
  // wait on it (from unthrottled Beta) rather than on the phase, which a slow CI runner can poll past.
  step('waiting for results');
  await waitFor(async () => (await pageB.evaluate(() => window.__cn.resultsMeta())) !== null, 'results message (Beta)', (ROUND_S + 30) * 1000);
  step(`results on Beta, phase ${(await round(pageB)).phase}`);
  if ((await round(pageB)).phase === 'results') {
    await waitFor(async () => /frozen \d+×/.test(await pageB.locator('[data-testid=stage-board]').innerText().catch(() => '')), 'results screen on Beta', 10_000)
      .catch(() => errors.push('Results screen does not say how often Beta was frozen'));
    await shot(pageB, 's1-4_results_view.png');
  } else errors.push(`Results screen closed before the test could check it (Beta phase ${(await round(pageB)).phase})`);
  await pageA.bringToFront();
  await waitFor(async () => (await pageA.evaluate(() => window.__cn.results().length)) >= 2, 'results (seen by Alpha)', 30_000);
  step('results on Alpha');
  const results = await pageA.evaluate(() => window.__cn.results());
  if (results.map((r) => r.name).sort().join() !== 'Alpha,Beta') errors.push(`Results ${results.map((r) => r.name).join(', ')}`);
  const betaRes = results.find((r) => r.name === 'Beta');
  if (betaRes?.status === 'spotted' || !(betaRes?.caught >= 1)) errors.push(`Beta should be in the race and frozen at least once in the results: ${JSON.stringify(betaRes)}`);
  const meta = await pageA.evaluate(() => window.__cn.resultsMeta());
  if (meta?.stage !== 'STAGE_01_RED_LIGHT' || !(meta?.roundId >= 1)) errors.push(`Results meta ${JSON.stringify(meta)}`);
  if (consoleErrors.length) errors.push(...consoleErrors);

  const report = {
    result: errors.length ? 'FAIL' : 'PASS',
    errors,
    date: new Date().toISOString(),
    same_room: roomA === roomB,
    both_see_players: 2,
    walk_4s: { moved_m_seen_by_other_browser: +moved.toFixed(2), held_w_s: +heldS.toFixed(1), seen_gap_m: +seenGap.toFixed(3), prediction_error_m: +predictionError.toFixed(3) },
    frozen_hold: globalThis.__heldCheck ?? null,
    round: { results: 'Beta walked into red: frozen, thawed, still in the race', watcher_clips: { green: greenClip, red: redClip }, beta_spotted_during: sigAtSpot },
    assets: { watcher_height_m: assetA.watcherHeight, clips: assetA.watcherClips.length, quality: assetA.quality, problems: assetA.problems },
    screenshots: ['s1-3_start_view.png', 's1-3_after_walk.png', 's1-3_other_player_view.png', 's1-4_green_view.png', 's1-4_red_view.png', 's1-4_frozen_view.png', 's1-4_results_view.png'].map((f) => `tests/reports/screenshots/${f}`),
    missed_screenshots: missedShots,
    renderer: 'headless Chromium, software WebGL (SwiftShader)',
    player_a_cpu_throttle: throttle,
    steps,
  };
  writeReport('e2e-two-browsers.json', report);
  console.log(JSON.stringify(report, null, 2));
} catch (e) {
  errors.push(String(e?.stack ?? e));
  console.error(e);
  console.error(JSON.stringify({ steps }, null, 2));
} finally {
  await browser?.close();
  worker.stop();
}
process.exit(errors.length ? 1 : 0);
