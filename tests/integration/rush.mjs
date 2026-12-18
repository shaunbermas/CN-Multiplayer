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
//  G  Phase 02 (reference pack): Santa warns before every charge, a Santa hit is always followed by exactly one rewind
//     and never hits the same kart twice within 12 s; gift boxes (never more than 8 out), items held are private,
//     F (report flag 4) uses the item held exactly once; hazards bump or wobble karts (never a rewind); the
//     coaster ride takes about 5 to 7 s for a real driver
// Usage: npm run test:rush   (SKIP_BUILD=1 to reuse apps/web/dist)
import { execSync } from 'node:child_process';
import { RoomClient, RUSH, RUSH_STAGE_ID, getStage, newKart, obstacleClock, obstaclesOf, projectOnTrack, sampleAt, solidsNear, stepKart, forwardSpeed, SIM_DT } from '../../packages/shared/src/index.ts';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const PORT = Number(process.env.RUSH_PORT ?? 8797);
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); return ok; };
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const worker = startWorker(PORT);
const report = { scenarios: {} };
const track = getStage(RUSH_STAGE_ID).rush.track;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const obstacles = obstaclesOf(track);

async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(50); }
  throw new Error(`Timed out waiting for ${what}`);
}

/**
 * A scripted driver: runs the shared kart controller at 30 Hz like RushController and reports its position.
 * `plan(s, kart)` may return { lat, throttle } overrides (lat = lane offset in metres, positive = left).
 */
function driver(c, plan = () => ({}), opts = {}) {
  const d = { kart: null, tp: -1, seq: 0, s: 0, timer: null, sent: 0, log: [], trace: [], usedSent: 0, lastInv: null };
  const tick = () => {
    const me = c.players.get(c.id);
    if (!me) return;
    if (me.tp !== d.tp || !d.kart) { d.tp = me.tp; d.kart = newKart(me.x, me.z, me.yaw); d.kart.hint = projectOnTrack(track, me.x, me.z).i; d.log.push({ tp: me.tp, x: me.x, z: me.z, at: Date.now() }); }
    const ph = c.round.phase;
    const falling = c.round.rush?.falls?.includes(c.id) || c.round.rush?.spin?.includes(c.id);
    if (ph !== 'active' || me.status !== 'active' || falling) return;
    const k = d.kart;
    const speed = Math.hypot(k.vx, k.vz);
    const p = projectOnTrack(track, k.x, k.z, k.hint);
    d.s = p.s;
    d.trace.push([Date.now(), p.s]);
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
    // the same road as the browser: moving obstacles and rivals' Frost Trail
    const t = obstacleClock(ph, c.round.elapsed);
    stepKart(k, { throttle, steer, boost }, SIM_DT, track, { self: c.id, frost: c.round.rush?.frost, solids: solidsNear(obstacles, t, p.s) });
    // F: use a power-up once it has been held for a moment (one report carries the flag)
    const inv = c.round.rush?.inv?.[c.id] ?? null;
    let use = false;
    if (opts.useItems && inv && inv !== d.lastInv) { d.lastInv = inv; d.heldAt = Date.now(); }
    // the room ignores F while the kart is falling or rewinding (as for a real player), so while the item is still
    // held press F again every 0.8 s instead of once (PR #54 CI: a single press landed during a rewind)
    if (opts.useItems && inv && d.heldAt && Date.now() - d.heldAt > 800) { use = true; d.heldAt = Date.now(); d.usedSent++; }
    if (!inv) d.lastInv = null;
    d.seq++;
    const k2 = (boost ? 2 : 0) | (use ? 4 : 0);
    c.send({ t: 'pos', seq: d.seq, x: +k.x.toFixed(3), z: +k.z.toFixed(3), vx: +k.vx.toFixed(3), vz: +k.vz.toFixed(3), yaw: +k.h.toFixed(3), tp: me.tp, ...(k2 ? { k: k2 } : {}) });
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
  // the browser keeps only the last 300 race events: the test keeps all of the host's
  const hostFeed = [];
  let lastN = 0;
  const feedCopy = setInterval(() => { for (const e of host.rushFeed) if (e.n > lastN) { hostFeed.push({ ...e, wall: Date.now() }); lastN = e.n; } }, 50);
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
  // A careful driver's lane: the solid half beside a bridge gap, and out of the lane Santa is warning about.
  // Layout props and obstacle hubs on the course (distance, lane, radius), for steering round them like a person.
  const blockers = [...track.props, ...obstacles.map((o) => ({ x: o.x, z: o.z, r: o.kind === 'peppermint' ? 5.2 : o.kind === 'gear' ? 4.2 : o.kind === 'cane' ? 1.2 : o.kind === 'glove' || o.kind === 'lollipop' ? 2.6 : o.kind === 'reindeer' ? 2.4 : 1.6 }))]
    .map((b) => { const q = projectOnTrack(track, b.x, b.z); return { s: q.s, lat: q.lat, r: b.r }; });
  const safe = (c, s) => {
    for (const g of track.gaps) if (!g.ramp && s > g.s0 - 22 && s < g.s1 + 1) return { lat: g.lat0 >= 0 ? -2 : 2 };
    const sa = c.round.rush?.santa, z = sa && track.santaZones[sa.z];
    if (z && (sa.st === 'warn' || sa.st === 'charge') && s > z.s0 - RUSH.santa.triggerAheadM && s < z.s1) return { lat: sa.lane >= 0 ? sa.lane - 5.4 : sa.lane + 5.4 };
    // Santa parked on the road (turning, or resting where his last charge stopped): pass him in another lane
    if (sa && (sa.st === 'rest' || sa.st === 'turn') && s > sa.s - 30 && s < sa.s + 3) return { lat: sa.lane >= 0 ? sa.lane - 5.4 : sa.lane + 5.4 };
    // thin ice another kart has claimed or broken (decision 069): drive on the solid snow beside it
    const iceNow = c.round.rush?.ice ?? [];
    for (let i = 0; i < track.ice.length; i++) {
      const z = track.ice[i];
      if (!(iceNow[i] > 0) || s < z.s0 - 25 || s > z.s1 + 1) continue;
      const half = sampleAt(track, Math.max(z.s0, Math.min(z.s1, s))).half, m = RUSH.kart.radius + 1.2;
      return { lat: half - z.lat1 >= z.lat0 + half ? (z.lat1 + half) / 2 + m / 2 : (z.lat0 - half) / 2 - m / 2 };
    }
    // water on the road (decision 086): keep to the dry line beside it
    for (const w of track.water) {
      if (s < w.s0 - 25 || s > w.s1 + 1) continue;
      const half = sampleAt(track, Math.max(w.s0, Math.min(w.s1, s))).half - 1.4;
      return { lat: w.lat0 >= 0 ? Math.max(-half, w.lat0 - 3.2) : Math.min(half, w.lat1 + 3.2) };
    }
    let lat = 0;
    // no power-up held: drive through the next gift box (like a person would)
    if (!c.round.rush?.inv?.[c.id]) for (const id of c.round.rush?.boxes ?? []) { const b = track.boxSpawns[id]; if (b.s > s + 4 && b.s < s + 32) { lat = b.lat; break; } }
    for (const b of blockers) {
      if (b.s < s - 3 || b.s > s + 28) continue;
      const clear = b.r + RUSH.kart.radius + 1;
      if (Math.abs(lat - b.lat) >= clear) continue;
      const half = sampleAt(track, b.s).half - 1.3;
      const right = b.lat - clear, left = b.lat + clear;
      lat = right > -half && (Math.abs(right) < Math.abs(left) || left > half) ? right : Math.min(half, left);
    }
    return { lat };
  };
  const boxLog = [];
  const dHost = driver(host, (s, k) => {
    for (const sp of track.boxSpawns) if (Math.abs(s - sp.s) < 0.5 && !boxLog.some((x) => x.id === sp.id && Math.abs(x.at - Date.now()) < 3000)) {
      const q = projectOnTrack(track, k.x, k.z);
      boxLog.push({ id: sp.id, at: Date.now(), lat: +q.lat.toFixed(1), want: sp.lat, there: (host.round.rush?.boxes ?? []).includes(sp.id), inv: host.round.rush?.inv?.[host.id] ?? null,
        // rolling, falling, knocked or frozen in the ice: no pickups (the room skips karts in an incident)
        busy: ['falls', 'flip', 'spin', 'sunk'].some((k) => (host.round.rush?.[k] ?? []).includes(host.id)) });
    }
    return safe(host, s);
  }, { useItems: true });
  let secondS = 0; // where Second last was (a fall before the planned one, e.g. a bump over the open edge, counts too)
  const dSecond = driver(second, (s) => {
    if (!second.rushFeed.some((e) => e.kind === 'fall' && e.id === second.id)) secondS = s;
    if (!offDone && s >= jumpOffAt && s < jumpOffAt + 25) { fellAtS ??= s; return { lat: 30 }; } // head for the left edge
    if (fellAtS !== null) offDone = true;
    return safe(second, s);
  });
  // gift boxes on the course, sampled through the race (never more than the maximum)
  let maxBoxes = 0;
  const boxSampler = setInterval(() => { maxBoxes = Math.max(maxBoxes, host.round.rush?.boxes?.length ?? 0); }, 200);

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
  fellAtS ??= secondS;
  // the rewind that ends this fall (an earlier flip may have rewound this kart already: bump flips, decision 067)
  const rewindEv = await waitFor(() => second.rushFeed.find((e) => e.kind === 'rewind' && e.id === second.id && e.n > fallEv.n), 5000, 'rewind after the fall');
  const lag = rewindEv.roundT - fallEv.roundT;
  check(Math.abs(lag - RUSH.rewind.fallS) < 0.2, `rewind ${lag.toFixed(2)} s after the fall (expected ${RUSH.rewind.fallS})`);
  check(rewindEv.fallback === false, 'rewind used the checkpoint fallback although the kart had 3 s of history');
  await sleep(250);
  const after = second.players.get(second.id);
  const ap = projectOnTrack(track, after.x, after.z);
  check(Math.abs(ap.lat) < ap.half - RUSH.rewind.safeMargin + 0.05, `rewind spot is not a safe spot (lat ${ap.lat.toFixed(1)} of ${ap.half.toFixed(1)})`);
  check(ap.s < fellAtS, `rewind spot s ${ap.s.toFixed(0)} is not behind the fall point ${fellAtS?.toFixed(0)}`);
  check(fellAtS - ap.s > 20 && fellAtS - ap.s < 130, `rewound ${(fellAtS - ap.s).toFixed(0)} m (about 3 s of driving expected, decision 089)`);
  check(dSecond.log.length >= 2, 'the browser did not get a new teleport epoch for the rewind');
  check(host.round.rush.ghost.includes(second.id), 'no recovery protection after the rewind');
  const othersRewound = hostFeed.filter((e) => e.kind === 'rewind' && e.id !== second.id).map((e) => e.id);
  const othersFell = new Set(hostFeed.filter((e) => e.kind === 'fall').map((e) => e.id));
  for (const e of hostFeed) if (e.kind === 'santa' || e.kind === 'flip') othersFell.add(e.id);
  check(othersRewound.every((id) => othersFell.has(id)), 'a kart was rewound without falling or a Santa hit');
  report.scenarios.C = { fellAtS: Math.round(fellAtS), rewoundToS: Math.round(ap.s), lagS: +lag.toFixed(2), fallback: rewindEv.fallback };

  // ---------------------------------------------------------------- B: checkpoints in order, finish
  // The scripted host needs most of the 120 s race. A random bump flip or a Santa hit costs it several seconds, so it
  // may run out of time: that is the game working (the room ends the race at 120 s), not a bug. Then the race must end
  // with the host unfinished, after such an incident, well down the course, with its checkpoints in order so far.
  await waitFor(() => hostFeed.find((e) => e.kind === 'finish' && e.id === host.id) || host.round.phase === 'results', 125_000, 'Host finishes or the race ends').catch((e) => {
    const me = host.players.get(host.id), q = projectOnTrack(track, me.x, me.z);
    report.stuck = { s: +q.s.toFixed(1), lat: +q.lat.toFixed(1), cp: host.round.rush?.cp?.[host.id], status: me.status, last: dHost.trace.slice(-1)[0]?.[1],
      hits: hostFeed.filter((x) => x.id === host.id && x.kind !== 'checkpoint').slice(-8).map((x) => `${x.kind}:${x.by ?? ''}@${x.roundT}`) };
    throw e;
  });
  const hostFinish = hostFeed.find((e) => e.kind === 'finish' && e.id === host.id);
  // a rewind (fall, flip or Santa) can put a kart back behind a gate: it is announced again when re-passed
  // (compared with the highest gate announced so far: two rewinds in a row can announce 5, 6, 5, 6)
  const cps = []; for (const e of hostFeed) if (e.kind === 'checkpoint' && e.cp > (cps.at(-1) ?? 0)) cps.push(e.cp);
  check(cps.every((c, i) => c === i + 1), `host checkpoints out of order: ${cps.join(',')}`);
  check(hostFeed.every((e) => e.kind !== 'checkpoint' || e.id === host.id), 'host received someone else\'s checkpoint');
  if (hostFinish) {
    check(cps.length === track.checkpoints.length - 1, `host passed ${cps.length} checkpoints, expected ${track.checkpoints.length - 1} (the last is the finish line)`);
    check(hostFinish.time > 60 && hostFinish.time <= RUSH.raceS, `host finish time ${hostFinish.time}`);
    report.scenarios.B = { checkpoints: cps.length, finishTime: hostFinish.time, place: hostFinish.place, reportsSent: dHost.sent };
  } else {
    // where each incident happened (the host's course position at that moment, from the driver's trace)
    const sAt = (wall) => { let v = 0; for (const [t, ss] of dHost.trace) { if (t > wall) break; v = ss; } return Math.round(v); };
    const incidents = hostFeed.filter((x) => x.id === host.id && ['flip', 'santa', 'fall', 'sink', 'rewind'].includes(x.kind)).map((x) => `${x.kind}@${x.roundT}${x.wall ? ` s${sAt(x.wall)}` : ''}`);
    const lastS = dHost.trace.slice(-1)[0]?.[1] ?? 0;
    check(incidents.length > 0, `host did not finish in ${RUSH.raceS} s without any incident (at s ${Math.round(lastS)})`);
    check(lastS > track.length * 0.8, `host did not finish and was only at s ${Math.round(lastS)} of ${Math.round(track.length)}`);
    // every gate it drove past (a little slack for the one it may be crossing as the race ends)
    const behind = track.checkpoints.filter((g) => g.index > 0 && g.s < lastS - 5).length;
    check(cps.length >= behind - 1, `host passed only ${cps.length} checkpoints of the ${behind} behind it at s ${Math.round(lastS)}`);
    report.scenarios.B = { checkpoints: cps.length, unfinished: true, at: Math.round(lastS), incidents, reportsSent: dHost.sent };
  }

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
  const bumps = hostFeed.filter((e) => e.kind === 'bump');
  check(bumps.length > 0, 'no bumps in a 30-kart race');
  const falls = hostFeed.filter((e) => e.kind === 'fall');
  const rewinds = hostFeed.filter((e) => e.kind === 'rewind');
  const santaHits = hostFeed.filter((e) => e.kind === 'santa');
  const flips = hostFeed.filter((e) => e.kind === 'flip');
  check(rewinds.length <= falls.length + santaHits.length + flips.length, `more rewinds (${rewinds.length}) than falls, flips and Santa hits (${falls.length + santaHits.length + flips.length})`);
  report.boxLog = boxLog.map(({ at, ...x }) => x);
  report.scenarios.E = { bumps: bumps.length, falls: falls.length, flips: flips.length, flipsBy: Object.fromEntries(['crash', 'landing', 'bump'].map((w) => [w, flips.filter((f) => f.why === w).length])), hostFlips: flips.filter((f) => f.id === host.id).map((f) => `${f.why}@${f.roundT}`), hostRewinds: rewinds.filter((f) => f.id === host.id).map((f) => f.roundT), hostTrace: dHost.trace.filter((x, i) => i % 75 === 0).map((x) => Math.round(x[1])), rewinds: rewinds.length };

  // ---------------------------------------------------------------- G: Phase 02
  clearInterval(boxSampler);
  const feed = hostFeed;
  const warns = feed.filter((e) => e.kind === 'santaWarn');
  check(warns.length > 0, 'Santa never warned');
  const raceEndT = RUSH.raceS; // seconds after GO on the room's clock (the roundT of feed events)
  for (const h of santaHits) {
    // the last warning before the hit in the feed's own order (a hit from the parked or turning sleigh can share its
    // tick with the next rush's warning, which comes after it)
    const hi = feed.indexOf(h);
    const w = warns.filter((x) => feed.indexOf(x) < hi).pop();
    check(!!w && h.roundT - w.roundT >= RUSH.santa.warnS - 0.05, `Santa hit ${h.id} at ${h.roundT} without a ${RUSH.santa.warnS} s warning first`);
    const rw = feed.filter((x) => x.kind === 'rewind' && x.id === h.id && x.roundT >= h.roundT && x.roundT <= h.roundT + RUSH.santa.knockS + 0.3);
    check(rw.length === 1, `Santa hit on ${h.id} gave ${rw.length} rewinds`);
  }
  const byKart = new Map();
  for (const h of santaHits) { const prev = byKart.get(h.id); if (prev !== undefined) check(h.roundT - prev >= RUSH.santa.repeatS - 0.05, `${h.id} hit by Santa twice in ${(h.roundT - prev).toFixed(1)} s`); byKart.set(h.id, h.roundT); }
  check(maxBoxes > 0 && maxBoxes <= RUSH.items.maxBoxes, `gift boxes out: max ${maxBoxes}`);
  check(feed.filter((e) => e.kind === 'item').every((e) => e.id === host.id), 'host received another player\'s pickup');
  const hostUses = feed.filter((e) => e.kind === 'use' && e.id === host.id).length;
  const hostPicks = feed.filter((e) => e.kind === 'item' && e.id === host.id).length;
  // the host drives through every box it can reach; leaders (or a rewind) may take them all first, so a pickup is only
  // required when the host went through a box that was still there with nothing held
  const chances = boxLog.filter((x) => x.there && !x.inv && !x.busy && Math.abs(x.lat - x.want) < RUSH.items.pickupR - 0.4).length;
  check(hostPicks > 0 || chances === 0, `the host drove through ${chances} gift boxes without picking one up`);
  if (hostPicks > 0) check(hostUses > 0 && hostUses <= hostPicks, `host used ${hostUses} power-ups for ${hostPicks} pickups (F sent ${dHost.usedSent} times)`);
  const uses = feed.filter((e) => e.kind === 'use');
  check(uses.length > 0, 'nobody used a power-up');
  const hits = feed.filter((e) => e.kind === 'hit');
  check(hits.length > 0, 'no hazard or obstacle hits in a 30-kart race');
  check(!feed.some((e) => e.kind === 'fall' && hits.some((h) => h.id === e.id && Math.abs(h.roundT - e.roundT) < 0.05)), 'a hazard hit caused a fall');
  // the coaster ride from the host's own trace
  const tr = dHost.trace;
  const tIn = tr.find(([, s]) => s >= track.coaster.from)?.[0], tOut = tr.find(([, s]) => s >= track.coaster.to)?.[0];
  const ride = tIn && tOut ? (tOut - tIn) / 1000 : -1;
  check(ride > 4.8 && ride < 8, `coaster ride took ${ride.toFixed(2)} s`);
  report.scenarios.G = { santaWarns: warns.length, santaHits: santaHits.length, maxBoxes, hostPickups: hostPicks, hostUses, uses: uses.length,
    usesByItem: Object.fromEntries(['turbo', 'reindeer', 'frost'].map((k) => [k, uses.filter((u) => u.item === k).length])),
    hazardHits: hits.length, reindeerHits: feed.filter((e) => e.kind === 'hit' && e.by === 'REINDEER').length, coasterRideS: +ride.toFixed(2) };
  report.scenarios.F = { rows: res.length, finished: finished.length, raceWallS: +raceWall.toFixed(1),
    top3: res.slice(0, 3).map((r) => [r.name, r.finishTime, r.points]), second: res.find((r) => r.id === second.id) };
  dHost.stop(); dSecond.stop(); clearInterval(feedCopy);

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
