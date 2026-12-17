// Stage 03 · CHRISTMAS RUSH in a real browser (Phases 01 to 02), against the Worker under `wrangler dev`. Two people in two
// browser pages plus 28 bots, through the web app:
//  - the main menu lists Christmas Rush as Stage 03 (The Hunt is not listed)
//  - the course, the 30-kart fleet (one shared kart, 5 instanced draws) and 30 seated drivers draw, no page errors
//  - every kart's body colour comes from its driver's colourway, 30 distinct colours
//  - the HUD (decision 069): your name top left, the race clock top centre, the buttons top right, placement bottom left,
//    laid out as the reference pack's HUD sheet (clock top centre, position top right, boost bottom left, progress
//    bottom centre, power-up bottom right); no Red Light signal panel
//  - W drives the local kart forward (responsive, client-side) and the room agrees; Space boosts with a cooldown;
//    F with nothing held does nothing
//  - Phase 02 on screen: the seven areas' dressing, the moving obstacles, Santa and the gift boxes the room put out
//  - both pages see the same race state (checkpoints and the other kart's position)
// Screenshots go to tests/reports/screenshots/stage03-*.png. Usage: npm run test:e2e:rush
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.E2E_PORT ?? 8803);
const shots = `${root}tests/reports/screenshots`;
mkdirSync(shots, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); return ok; };
const report = {};
const worker = startWorker(PORT);
let browser;

async function until(page, fn, ms, what, arg) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return; await sleep(250); }
  throw new Error(`Timed out waiting for ${what}`);
}

try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const pageErrors = [];
  const open = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    // RUSH_CPU_THROTTLE=4 simulates a slow computer (as on a busy CI runner)
    const slow = Number(process.env.RUSH_CPU_THROTTLE ?? 1);
    if (slow > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow });
    page.on('pageerror', (e) => pageErrors.push(`${name}: ${e}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) pageErrors.push(`${name}: ${m.text()}`); });
    return page;
  };

  // The main menu's stage picker: Stage 03 is Jingle Rush (decision 066).
  {
    const menu = await open('menu');
    await menu.goto(`http://127.0.0.1:${PORT}/`);
    await menu.waitForSelector('text=Jingle Rush', { timeout: 60_000 });
    const text = await menu.evaluate(() => document.body.innerText);
    report.menu = { rush: /jingle rush/i.test(text), hunt: /the hunt/i.test(text) };
    check(report.menu.rush, 'main menu does not list Jingle Rush');
    check(!report.menu.hunt, 'main menu still lists The Hunt');
    await menu.screenshot({ path: `${shots}/stage03-menu.png`, timeout: 90_000 });
    await menu.close();
  }

  const room = `rush-e2e-${Date.now() % 100000}`;
  // a 2-minute race (like the real one): the swiftshader CI runner draws the 30 karts, particles and ice slowly, and a
  // 90 s race could end before the Phase 02 checks ran (PR #52); the mist and blizzard (decision 074) slow it further,
  // and a 120 s race ended before the Santa check on CI (PR #59), so the test race is 3 minutes
  const q = `autojoin=1&quality=medium&room=${room}&startStage=STAGE_03_CHRISTMAS_RUSH&testSeed=11&testRound=180&testBriefing=1`;
  const host = await open('host');
  await host.goto(`http://127.0.0.1:${PORT}/?name=Host&${q}`);
  await until(host, () => window.__cn?.round().stage === 'STAGE_03_CHRISTMAS_RUSH' && window.__cn.assets().environment === 'ready' && window.__cn.contestants()?.ready && !document.querySelector('[data-testid=loading]'), 180_000, 'host ready (stage shown, decision 088)');
  const guest = await open('guest');
  await guest.goto(`http://127.0.0.1:${PORT}/?name=Guest&${q}`);
  await until(guest, () => window.__cn?.round().stage === 'STAGE_03_CHRISTMAS_RUSH' && window.__cn.assets().environment === 'ready', 90_000, 'guest ready');
  await host.click('[data-testid=fill-bots]', { timeout: 90_000 });
  await until(host, () => window.__cn.players().length === 30, 15_000, '30 players');
  // every driver's contestant and kart drawn (a slow software-rendered runner takes a while to mount 28 more)
  await until(host, () => window.__cn.rush()?.fleet.karts === 30, 90_000, '30 karts drawn');
  await sleep(1000);

  // Fleet and colours (lobby: everyone on the grid)
  const fleet = await host.evaluate(() => {
    const r = window.__cn.rush();
    const players = window.__cn.players();
    return { karts: r.fleet.karts, drawCalls: r.fleet.drawCalls, colours: r.fleet.colours, players: players.map((p) => [p.id, p.colorway]), contestants: window.__cn.contestants() };
  });
  const bodyColours = Object.values(fleet.colours);
  report.fleet = { karts: fleet.karts, drawCalls: fleet.drawCalls, distinctBodyColours: new Set(bodyColours).size, contestants: fleet.contestants?.count ?? fleet.contestants?.instances };
  check(fleet.karts === 30, `kart fleet draws ${fleet.karts} karts`);
  check(new Set(bodyColours).size === 30, `distinct kart colours: ${new Set(bodyColours).size}`);
  check(fleet.drawCalls <= 6, `kart fleet uses ${fleet.drawCalls} draw calls`);
  await host.addStyleTag({ content: '.hud{display:none!important}' });
  const sp = await host.evaluate(() => window.__cn.self());
  await host.evaluate((s) => { window.__cnView = { pos: [s.x + 14, 7, s.z - 10], look: [s.x, 0, s.z + 10] }; }, sp);
  await sleep(1500);
  await host.screenshot({ path: `${shots}/stage03-grid.png`, timeout: 90_000 });
  await host.evaluate((s) => { window.__cnView = { pos: [s.x + 1.5, 2.4, s.z - 5], look: [s.x, 0.8, s.z + 1] }; }, sp);
  await sleep(1200);
  await host.screenshot({ path: `${shots}/stage03-kart-closeup.png`, timeout: 90_000 });
  await host.evaluate(() => { delete window.__cnView; document.querySelectorAll('style').forEach((s) => { if (s.textContent.includes('.hud{display:none')) s.remove(); }); });

  // Start the race
  await host.click('[data-testid=start]');
  await until(host, () => window.__cn.round().phase === 'active', 30_000, 'race active');
  // Phase 03: catch the final-30-seconds notice whenever it shows (the swiftshader runner draws slowly)
  await host.evaluate(() => { window.__final30 = false; new MutationObserver(() => { if (document.querySelector('[data-testid=rush-final30]')) window.__final30 = true; }).observe(document.body, { subtree: true, childList: true }); });
  await host.waitForSelector('[data-testid=rush-clock]', { timeout: 5000 }).catch(() => {});
  await sleep(500);
  const hud = await host.evaluate(() => ({
    text: document.querySelector('[data-testid=hud]')?.innerText ?? '',
    signal: !!document.querySelector('[data-testid=signal]'),
    ids: ['rush-name', 'rush-clock', 'rush-place', 'rush-position', 'rush-boost', 'rush-powerup', 'mute'].filter((id) => !document.querySelector(`[data-testid=${id}]`)),
    // decision 069: the old panels are gone
    gone: ['rush-speed', 'rush-progress', 'rush-section', 'rush-checkpoint', 'stage-chip', 'my-points'].filter((id) => document.querySelector(`[data-testid=${id}]`)),
    // where each part sits, as a share of the window (centre point)
    at: Object.fromEntries(['rush-name', 'rush-clock', 'rush-place', 'mute'].map((id) => {
      const r = document.querySelector(`[data-testid=${id}]`)?.getBoundingClientRect();
      return [id, r ? [+((r.left + r.width / 2) / innerWidth).toFixed(2), +((r.top + r.height / 2) / innerHeight).toFixed(2)] : null];
    })),
  }));
  const at = hud.at;
  // decision 069 (owner 7:03 PM): name top left, clock top centre, buttons top right, placement bottom left
  const where = { 'rush-name': ([x, y]) => x < 0.3 && y < 0.2, 'rush-clock': ([x, y]) => Math.abs(x - 0.5) < 0.12 && y < 0.2, 'mute': ([x, y]) => x > 0.7 && y < 0.2,
    'rush-place': ([x, y]) => x < 0.3 && y > 0.6 };
  for (const [id, ok] of Object.entries(where)) check(at[id] && ok(at[id]), `HUD part ${id} is at ${JSON.stringify(at[id])}, not where decision 069 puts it`);
  report.hud = { missing: hud.ids, gone: hud.gone, at, signal: hud.signal, title: /JINGLE RUSH/i.test(hud.text), room: /Room/i.test(hud.text) };
  check(hud.ids.length === 0, `HUD parts missing: ${hud.ids}`);
  check(hud.gone.length === 0, `HUD parts that decision 069 removed still show: ${hud.gone}`);
  check(!hud.signal, 'the Red Light signal panel shows in Jingle Rush');
  check(report.hud.title && report.hud.room, 'the bottom bar does not show the JINGLE RUSH title and the room');

  // Drive: W on both pages, the host boosts once
  const s0 = await host.evaluate(() => window.__cn.rush().s);
  const tpOf = (page) => page.evaluate(() => window.__cn.players().find((p) => p.id === window.__cn.sessionId)?.tp);
  const tp0 = await tpOf(host);
  await host.keyboard.down('KeyW');
  await guest.keyboard.down('KeyW');
  await sleep(2500);
  // F with nothing held: nothing happens (the room ignores it)
  const usesBefore = await host.evaluate(() => window.__cn.rush().pub.inv[window.__cn.sessionId] ?? null);
  if (!usesBefore) { await host.keyboard.press('KeyF'); }
  // watch the HUD every frame from the press on: the highest cooldown seen is the one set by the boost
  await host.evaluate(() => { const w = (window.__boostWatch = { cd: 0, left: 0 }); const f = () => { const h = window.__cn.rush()?.hud; if (h) { w.cd = Math.max(w.cd, h.boostCd); w.left = Math.max(w.left, h.boostLeft); } requestAnimationFrame(f); }; f(); });
  await host.keyboard.down('Space'); await sleep(150);
  await host.keyboard.up('Space');
  // a tap: the press is latched, so it boosts even when a slow frame spans the whole tap
  await until(host, () => window.__boostWatch.cd > 0, 10_000, 'the boost to start').catch(() => {});
  const boost = await host.evaluate(() => ({ boostCd: window.__boostWatch.cd, boostLeft: window.__boostWatch.left }));
  const boostAt = Date.now();
  await sleep(1500);
  // read right away: on a slow runner the sampling below can take longer than the whole 8 s cooldown
  const boostAfter = await host.evaluate(() => window.__cn.rush().hud);
  const boostAfterS = (Date.now() - boostAt) / 1000;
  // Every kart is drawn, except protected or ghosted karts, which blink (half their frames hidden).
  // Sampled over about 1.5 s: the most karts drawn in one frame is the whole field (blinks all show at once).
  // One sample per drawn frame (a slow runner can draw fewer frames than the samples taken, and a blinking kart
  // hidden in the one frame read 15 times looked like a missing kart): up to 15 distinct frames within 20 s.
  const samples = [];
  const seenFrames = new Set();
  for (const t0 = Date.now(); samples.length < 15 && Date.now() - t0 < 20_000;) {
    const f = await host.evaluate(() => ({ frame: window.__cn.rush().fleet.frame, karts: window.__cn.rush().fleet.karts }));
    if (!seenFrames.has(f.frame)) { seenFrames.add(f.frame); samples.push(f.karts); }
    await sleep(100);
  }
  const racing = { maxKarts: Math.max(...samples), minKarts: Math.min(...samples), players: await host.evaluate(() => window.__cn.players().length) };
  report.fleetRacing = racing;
  check(racing.maxKarts === racing.players, `in the race the fleet draws at most ${racing.maxKarts} karts for ${racing.players} players`);
  await sleep(2500);
  // Both pages read at the same moment: the host kart drives at 20+ m/s, so reading one page after the other on a busy
  // runner (a second apart) measured the wait, not the sync (CI on PR #70: 18.5 m). Best of three paired reads.
  const hostId = await host.evaluate(() => window.__cn.sessionId);
  let mine, seenByGuest, best = Infinity;
  for (let i = 0; i < 3 && best >= 8; i++) {
    const [m, g] = await Promise.all([
      host.evaluate(() => ({ s: window.__cn.rush().s, self: window.__cn.self(), id: window.__cn.sessionId, pub: window.__cn.rush().pub })),
      guest.evaluate((id) => { const p = window.__cn.players().find((x) => x.id === id); return p && { x: p.x, z: p.z }; }, hostId),
    ]);
    const d = g ? Math.hypot(g.x - m.self.x, g.z - m.self.z) : Infinity;
    if (!mine || d < best) { mine = m; seenByGuest = g; best = Math.min(best, d); }
    if (best >= 8) await sleep(300);
  }
  const guestPub = await guest.evaluate(() => window.__cn.rush().pub);
  report.drive = { roomCorrections: (await tpOf(host)) - tp0, s0, s: mine.s, boostLeftAtPress: boost.boostLeft, boostReadyAfter: boostAfter.boostReady, boostAfterS, boostCdAtPress: boost.boostCd, cpHost: mine.pub.cp[mine.id], cpSeenByGuest: guestPub.cp[mine.id],
    guestSeesHostAt: seenByGuest, hostAt: { x: mine.self.x, z: mine.self.z } };
  check(mine.s - s0 > 40, `local kart moved only ${(mine.s - s0).toFixed(1)} m in 6.5 s`);
  check(boost.boostLeft > 0 || boostAfter.boostCd > 0, 'Space did not start a boost');
  check(boostAfterS > 5 || !boostAfter.boostReady, `boost ready again ${boostAfterS.toFixed(1)} s after boosting (no cooldown)`);
  check(boost.boostCd > 5, `boost cooldown ${boost.boostCd} s right after the boost (expected about 8)`);
  check(seenByGuest && Math.hypot(seenByGuest.x - mine.self.x, seenByGuest.z - mine.self.z) < 8, `guest sees the host kart ${seenByGuest ? Math.hypot(seenByGuest.x - mine.self.x, seenByGuest.z - mine.self.z).toFixed(1) : '?'} m away`);
  check(Math.abs((guestPub.cp[mine.id] ?? -1) - (mine.pub.cp[mine.id] ?? -1)) <= 1, 'pages disagree on checkpoints');
  // Phase 02 on screen: dressing, obstacles, Santa, gift boxes (the room's boxes, drawn)
  // the drawn boxes follow the room's on the next frame: wait for them to agree (a racer may take one in between)
  await until(host, () => { const r = window.__cn.rush(); return r.live.boxes === r.pub.boxes.length; }, 5000, 'drawn boxes to match the room').catch(() => {});
  const live = await host.evaluate(() => { const r = window.__cn.rush(); return { phase: window.__cn.round().phase, live: r.live, dressing: r.dressing, boxes: r.pub.boxes.length, santa: r.pub.santa, inv: r.pub.inv } ; });
  report.phase02 = live;
  check(live.dressing.built && live.dressing.shapes > 1000, `course dressing: ${live.dressing.shapes} shapes`);
  check(live.live.obstacles >= 13, `moving obstacles drawn: ${live.live.obstacles}`);
  check(live.boxes > 0 && live.boxes <= 8 && Math.abs(live.live.boxes - live.boxes) <= 1, // one may be taken between two frames
    `gift boxes: room ${live.boxes}, drawn ${live.live.boxes}`);
  check(live.live.santaVisible, `Santa is not drawn (phase ${live.phase})`);
  if (!usesBefore) {
    const fx = await host.evaluate(() => window.__cn.rush().pub.fx[window.__cn.sessionId] ?? '');
    check(!/[TFSR]/.test(fx), `F with nothing held started an effect (${fx})`);
  }
  await host.keyboard.up('KeyW'); await guest.keyboard.up('KeyW');
  report.render = await host.evaluate(() => window.__cn.renderInfo());

  // Phase 03: festive sound loops run, the final 30 s notice shows, and the race ends on the results board
  report.phase03 = { audio: await host.evaluate(() => window.__cnRushAudio?.() ?? null), music: await host.evaluate(() => window.__cnRushMusic?.() ?? null), audioEngine: await host.evaluate(() => window.__cnAudio?.() ?? null) };
  if (report.phase03.audioEngine?.state === 'running') check(report.phase03.audio?.ambience && report.phase03.audio?.engine, `Christmas Rush sound loops not running: ${JSON.stringify(report.phase03.audio)}`);
  check(!report.phase03.audioEngine?.ambience, 'the Stage 01 night drone plays in Christmas Rush');
  // The race screenshots come after every check that needs the race running: on the busy CI runner one WebGL capture
  // can take over a minute, and two of them before the Santa and sound checks let the 3-minute race end first (PR #70).
  await host.screenshot({ path: `${shots}/stage03-race.png`, timeout: 90_000 });
  await guest.screenshot({ path: `${shots}/stage03-race-guest.png`, timeout: 90_000 });
  await until(host, () => window.__cn.round().phase !== 'active', 240_000, 'race end (timer)');
  report.phase03.final30 = await host.evaluate(() => window.__final30);
  check(report.phase03.final30, 'the final 30 seconds notice never showed');
  // Decision 066: same results as the other stages: the podium ceremony plus the shared stage board (placement points).
  await until(host, () => document.querySelectorAll('[data-testid=stage-board] tbody tr').length > 0 && !!document.querySelector('[data-testid=podium], [data-testid=ceremony-reveal]'), 30_000, 'stage results (podium + stage board)');
  const board = await host.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-testid=stage-board] tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()));
    const res = window.__cn.results?.() ?? null;
    return { rows: rows.length, first: rows[0], last: rows[rows.length - 1], heads: [...document.querySelectorAll('[data-testid=stage-board] th')].map((th) => th.textContent), res };
  });
  report.phase03.board = { rows: board.rows, first: board.first, last: board.last, heads: board.heads };
  const players = await host.evaluate(() => window.__cn.players().filter((p) => p.status !== 'waiting').length);
  check(board.rows === players, `results board lists ${board.rows} of ${players} drivers`);
  check(board.first?.[0] === '1' && board.first?.[3] === `+${players}`, `first row should be place 1 with +${players} points: ${board.first}`);
  check(board.last?.[3] === '+1', `last row should score +1: ${board.last}`);
  check(['Contestant', 'Result', 'Points'].every((h) => board.heads.includes(h)), `results board columns: ${board.heads}`);
  // unfinished drivers are ranked by checkpoints, then distance (the room's order, shown as is)
  if (Array.isArray(board.res)) {
    const un = board.res.filter((r) => r.status !== 'finished');
    const sorted = un.every((r, i) => i === 0 || (un[i - 1].checkpoints > r.checkpoints) || (un[i - 1].checkpoints === r.checkpoints && un[i - 1].progress >= r.progress));
    report.phase03.unfinished = un.length;
    check(sorted, 'unfinished drivers are not ranked by checkpoints, then progress');
  }
  await host.screenshot({ path: `${shots}/stage03-results.png`, timeout: 90_000 });
  report.pageErrors = pageErrors;
  check(pageErrors.length === 0, `page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
} catch (e) {
  errors.push(String(e?.stack ?? e));
} finally {
  await browser?.close();
  worker.stop();
}
report.errors = errors;
writeReport('rush-browser.json', report);
console.log(JSON.stringify(report, null, 2));
if (errors.length) { console.error(`FAILED (${errors.length})`); process.exit(1); }
console.log('Christmas Rush browser test: PASS');
process.exit(0);
