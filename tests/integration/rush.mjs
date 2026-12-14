// Stage 03 · CHRISTMAS RUSH multiplayer integration test (Phase 01), against the real Worker + Durable Object rooms
// under `wrangler dev`. Real WebSocket clients that drive their karts the way the browser does (the shared kart
// controller at 30 Hz, position reports, decision 054), plus server bots:
//  A  a full room of 30 (2 drivers + 28 bots): Start goes to Christmas Rush (Stage 03 / 03), 30 distinct grid slots
//     and colourways, synchronised countdown, a race of exactly 120 s
//  B  a clean driver passes the checkpoints in order (server-validated, own events only) and finishes
//  C  the second driver drives off the open edge of Peppermint Bridge: fall -> rewind to a safe spot about 5 s back
//     (new teleport epoch, on the road, behind the fall point), recovery protection, then carries on
//  D  a teleport report far down the course is clamped by the room: no checkpoint can be skipped
//  E  bots bump each other (a nudge and slow-down, never a rewind); falls and rewinds only for the karts that fell
//  F  results: finishers by time, then checkpoints, then distance; 30 rows; placement points N..1 recorded once;
//     both people see the same race state
// Usage: npm run test:rush   (SKIP_BUILD=1 to reuse apps/web/dist)
import { execSync } from 'node:child_process';
import { RoomClient, RUSH, RUSH_STAGE_ID, getStage, newKart, projectOnTrack, sampleAt, stepKart, forwardSpeed, SIM_DT } from '../../packages/shared/src/index.ts';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const PORT = Number(process.env.RUSH_PORT ?? 8797);
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); return ok; };
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const worker = startWorker(PORT);
const report = { scenarios: {} };
const track = getStage(RUSH_STAGE_ID).rush.track;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(50); }
  throw new Error(`Timed out waiting for ${what}`);
}

/**
 * A scripted driver: runs the shared kart controller at 30 Hz like RushController and reports its position.
 * `plan(s, kart)` may return { lat, throttle } overrides (lat = lane offset in metres, positive = left).
 */
function driver(c, plan = () => ({})) {
  const d = { kart: null, tp: -1, seq: 0, s: 0, timer: null, sent: 0, log: [] };
  const tick = () => {
    const me = c.players.get(c.id);
    if (!me) return;
    if (me.tp !== d.tp || !d.kart) { d.tp = me.tp; d.kart = newKart(me.x, me.z, me.yaw); d.kart.hint = projectOnTrack(track, me.x, me.z).i; d.log.push({ tp: me.tp, x: me.x, z: me.z, at: Date.now() }); }
    const ph = c.round.phase;
    const falling = c.round.rush?.falls?.includes(c.id);
    if (ph !== 'active' || me.status !== 'active' || falling) return;
    const k = d.kart;
    const speed = Math.hypot(k.vx, k.vz);
    const p = projectOnTrack(track, k.x, k.z, k.hint);
    d.s = p.s;
    const o = plan(p.s, k) ?? {};
    const ahead = sampleAt(track, p.s + 7 + speed * 0.55);
    const lat = o.lat ?? 0;
    const tx = ahead.x + ahead.lx * lat, tz = ahead.z + ahead.lz * lat;
    const want = Math.atan2(-(tx - k.x), -(tz - k.z));
    const diff = wrap(want - k.h);
    const far = sampleAt(track, p.s + 22 + speed * 0.8);
    const bend = Math.abs(wrap(far.yaw - track.samples[p.i].yaw));
    let throttle = o.throttle ?? 1;
    if (o.throttle === undefined && bend > 0.75 && speed > RUSH.kart.maxSpeed * 0.62) throttle = 0.45;
    if (o.throttle === undefined && p.grip < 1 && bend > 0.5 && speed > RUSH.kart.maxSpeed * 0.55) throttle = 0.3;
    const steer = o.steer ?? Math.max(-1, Math.min(1, -diff * 2.4));
    const boost = !!o.boost;
    stepKart(k, { throttle, steer, boost }, SIM_DT, track);
    d.seq++;
    c.send({ t: 'pos', seq: d.seq, x: +k.x.toFixed(3), z: +k.z.toFixed(3), vx: +k.vx.toFixed(3), vz: +k.vz.toFixed(3), yaw: +k.h.toFixed(3), tp: me.tp, ...(boost ? { k: 2 } : {}) });
    d.sent++;
  };
  d.timer = setInterval(tick, 1000 * SIM_DT);
  d.stop = () => clearInterval(d.timer);
  return d;
}

let clients = [];
try {
  await worker.ready;
  const url = (room) => `ws://127.0.0.1:${PORT}/api/room/${room}/ws`;
  const ROOM = 'rush-it-a';
  const host = await RoomClient.connect(url(ROOM), 'Host', 10_000, 'rushhost0001');
  const second = await RoomClient.connect(url(ROOM), 'Second', 10_000, 'rushsecond01');
  clients = [host, second];
  host.fillBots();
  await waitFor(() => host.players.size === 30, 8000, '30 players');

  // ---------------------------------------------------------------- A: start, grid, colours, countdown
  host.start({ startStage: RUSH_STAGE_ID, seed: 2026, briefingS: 1, resultsS: 4 });
  await waitFor(() => host.round.stage === RUSH_STAGE_ID && host.round.phase === 'briefing', 10_000, 'Christmas Rush briefing');
  await sleep(300);
  const ps = [...host.players.values()];
  const slots = ps.map((p) => track.grid.findIndex((g) => Math.hypot(g.x - p.x, g.z - p.z) < 0.6));
  check(slots.every((i) => i >= 0), `everyone on a grid slot (${slots.filter((i) => i < 0).length} off)`);
  check(new Set(slots).size === 30, `30 distinct grid slots (${new Set(slots).size})`);
  check(new Set(ps.map((p) => p.colorway)).size === 30, `30 distinct colourways (${new Set(ps.map((p) => p.colorway)).size})`);
  check(host.round.match.stage === 3 && host.round.match.total === 3, `match shows Stage ${host.round.match.stage} / ${host.round.match.total}`);
  report.scenarios.A = { players: ps.length, slots: new Set(slots).size, colorways: new Set(ps.map((p) => p.colorway)).size };

  // Drivers: Host drives clean; Second leaves the bridge once, sideways, about 8 s after reaching it.
  const bridge = track.sections.find((s) => s.key === 'bridge');
  const openRun = track.samples.filter((x) => x.edge === 'open' && x.sec === bridge.index);
  const jumpOffAt = openRun[Math.floor(openRun.length / 2)].s;
  let offDone = false, fellAtS = null;
  const dHost = driver(host);
  const dSecond = driver(second, (s) => {
    if (!offDone && s >= jumpOffAt && s < jumpOffAt + 25) { fellAtS ??= s; return { lat: 30 }; } // head for the left edge
    if (fellAtS !== null) offDone = true;
    return {};
  });

  const goWall = await waitFor(() => host.round.phase === 'active' && Date.now(), 20_000, 'race active');
  const goRemaining = host.remaining();
  check(Math.abs(goRemaining - RUSH.raceS) < 1.5, `race clock ${goRemaining.toFixed(1)} s at GO`);

  // ---------------------------------------------------------------- D: a cheat report far down the course
  await sleep(4000);
  const meH = host.players.get(host.id);
  const far = sampleAt(track, track.checkpoints[6].s + 2);
  const cpBefore = host.round.rush?.cp?.[host.id] ?? -1;
  second.send({ t: 'pos', seq: 999999, x: far.x, z: far.z, vx: 0, vz: -18, yaw: far.yaw, tp: second.players.get(second.id).tp });
  await sleep(600);
  const sp = second.players.get(second.id);
  const sProj = projectOnTrack(track, sp.x, sp.z).s;
  check(sProj < track.checkpoints[3].s, `teleport report was not clamped (now at s ${sProj.toFixed(0)})`);
  check((second.round.rush?.cp?.[second.id] ?? -1) <= 2, `teleport skipped checkpoints (cp ${second.round.rush?.cp?.[second.id]})`);
  report.scenarios.D = { reportedS: Math.round(track.checkpoints[6].s), roomS: Math.round(sProj), cp: second.round.rush?.cp?.[second.id], hostCpBefore: cpBefore, hostAt: [meH.x, meH.z] };

  // ---------------------------------------------------------------- C: fall and rewind
  const fallEv = await waitFor(() => second.rushFeed.find((e) => e.kind === 'fall' && e.id === second.id), 70_000, 'Second falls off the bridge');
  const rewindEv = await waitFor(() => second.rushFeed.find((e) => e.kind === 'rewind' && e.id === second.id), 5000, 'rewind after the fall');
  const lag = rewindEv.roundT - fallEv.roundT;
  check(Math.abs(lag - RUSH.rewind.fallS) < 0.2, `rewind ${lag.toFixed(2)} s after the fall (expected ${RUSH.rewind.fallS})`);
  check(rewindEv.fallback === false, 'rewind used the checkpoint fallback although the kart had 5 s of history');
  await sleep(250);
  const after = second.players.get(second.id);
  const ap = projectOnTrack(track, after.x, after.z);
  check(Math.abs(ap.lat) < ap.half - RUSH.rewind.safeMargin + 0.05, `rewind spot is not a safe spot (lat ${ap.lat.toFixed(1)} of ${ap.half.toFixed(1)})`);
  check(ap.s < fellAtS, `rewind spot s ${ap.s.toFixed(0)} is not behind the fall point ${fellAtS?.toFixed(0)}`);
  check(fellAtS - ap.s > 30 && fellAtS - ap.s < 130, `rewound ${(fellAtS - ap.s).toFixed(0)} m (about 5 s of driving expected)`);
  check(dSecond.log.length >= 2, 'the browser did not get a new teleport epoch for the rewind');
  check(host.round.rush.ghost.includes(second.id), 'no recovery protection after the rewind');
  const othersRewound = host.rushFeed.filter((e) => e.kind === 'rewind' && e.id !== second.id).map((e) => e.id);
  const othersFell = new Set(host.rushFeed.filter((e) => e.kind === 'fall').map((e) => e.id));
  check(othersRewound.every((id) => othersFell.has(id)), 'a kart was rewound without falling');
  report.scenarios.C = { fellAtS: Math.round(fellAtS), rewoundToS: Math.round(ap.s), lagS: +lag.toFixed(2), fallback: rewindEv.fallback };

  // ---------------------------------------------------------------- B: checkpoints in order, finish
  const hostFinish = await waitFor(() => host.rushFeed.find((e) => e.kind === 'finish' && e.id === host.id), 120_000, 'Host finishes');
  const cps = host.rushFeed.filter((e) => e.kind === 'checkpoint').map((e) => e.cp);
  check(cps.every((c, i) => c === i + 1), `host checkpoints out of order: ${cps.join(',')}`);
  check(cps.length === track.checkpoints.length - 1, `host passed ${cps.length} checkpoints, expected ${track.checkpoints.length - 1} (the last is the finish line)`);
  check(host.rushFeed.every((e) => e.kind !== 'checkpoint' || e.id === host.id), 'host received someone else\'s checkpoint');
  check(hostFinish.time > 60 && hostFinish.time <= RUSH.raceS, `host finish time ${hostFinish.time}`);
  report.scenarios.B = { checkpoints: cps.length, finishTime: hostFinish.time, place: hostFinish.place, reportsSent: dHost.sent };

  // ---------------------------------------------------------------- F: results
  await waitFor(() => host.round.phase === 'results', 80_000, 'race results');
  const raceWall = (Date.now() - goWall) / 1000;
  await sleep(400);
  const res = host.results;
  check(res.length === 30, `results rows ${res.length}`);
  res.forEach((r, i) => check(r.points === res.length - i, `${r.name} placed ${i + 1} got ${r.points}, expected ${res.length - i}`));
  for (let i = 1; i < res.length; i++) {
    const a = res[i - 1], b = res[i];
    if (a.status === 'finished' && b.status === 'finished') check(a.finishTime <= b.finishTime, `finish order ${a.name} ${a.finishTime} before ${b.name} ${b.finishTime}`);
    if (a.status !== 'finished') check(b.status !== 'finished', `${b.name} finished but ranks below ${a.name}`);
    if (a.status !== 'finished' && b.status !== 'finished') check((a.checkpoints ?? 0) >= (b.checkpoints ?? 0), `checkpoint order ${a.name} ${a.checkpoints} before ${b.name} ${b.checkpoints}`);
  }
  // checkpoints always agree with the distance driven (no kart stranded past a gate it missed)
  const span = track.finishS - track.startS;
  for (const r of res.filter((x) => x.status !== 'finished')) {
    const at = track.startS + r.progress * span;
    const gatesBehind = track.checkpoints.filter((g, i) => i > 0 && g.s <= at).length;
    check(Math.abs((r.checkpoints ?? 0) - gatesBehind) <= 1, `${r.name}: ${r.checkpoints} checkpoints but ${gatesBehind} gates behind it (progress ${r.progress})`);
  }
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  check(sum(host.standings.map((s) => s.points)) === sum(res.map((r) => r.points)), 'standings do not equal the stage points (duplicate or missing award)');
  check(JSON.stringify(second.results.map((r) => r.id)) === JSON.stringify(res.map((r) => r.id)), 'the two people see different results');
  const finished = res.filter((r) => r.status === 'finished');
  const unfinishedAllRacing = finished.length < 30;
  check(!unfinishedAllRacing || Math.abs(raceWall - RUSH.raceS) < 6, `race with unfinished karts lasted ${raceWall.toFixed(1)} s (expected about ${RUSH.raceS})`);

  // ---------------------------------------------------------------- E: bumps
  const bumps = host.rushFeed.filter((e) => e.kind === 'bump');
  check(bumps.length > 0, 'no bumps in a 30-kart race');
  const falls = host.rushFeed.filter((e) => e.kind === 'fall');
  const rewinds = host.rushFeed.filter((e) => e.kind === 'rewind');
  check(rewinds.length <= falls.length, `more rewinds (${rewinds.length}) than falls (${falls.length})`);
  report.scenarios.E = { bumps: bumps.length, falls: falls.length, rewinds: rewinds.length };
  report.scenarios.F = { rows: res.length, finished: finished.length, raceWallS: +raceWall.toFixed(1),
    top3: res.slice(0, 3).map((r) => [r.name, r.finishTime, r.points]), second: res.find((r) => r.id === second.id) };
  dHost.stop(); dSecond.stop();

  // the room's tick cost with 30 karts
  const m = await fetch(`http://127.0.0.1:${PORT}/api/room/${ROOM}/health`).then((r) => r.json()).catch(() => null);
  if (m) report.health = m;
} catch (e) {
  errors.push(String(e?.stack ?? e));
} finally {
  for (const c of clients) c.leave();
  worker.stop();
}
report.errors = errors;
writeReport('rush-integration.json', report);
console.log(JSON.stringify(report, null, 2));
if (errors.length) { console.error(`FAILED (${errors.length})`); process.exit(1); }
console.log('Christmas Rush integration: PASS');
process.exit(0);
