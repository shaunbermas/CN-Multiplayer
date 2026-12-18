// Christmas Rush (Stage 03, decision 060): your own kart. Every 1/30 s the browser steps the shared kart controller
// (packages/shared/src/rush/kart.ts) with your keys, so steering answers at once, and reports the kart's position,
// velocity and heading to the room (player-side movement, decision 054). The room checks each report (speed, road,
// props) and decides checkpoints, falls, rewinds and bumps: a rewind arrives as a teleport epoch, a bump as an event.
//
// Keys (reference pack controls): W / Up accelerate, S / Down brake then reverse, A D / Left Right steer, Space quick
// boost (Left Shift too), F use the power-up held, Escape or P pause.
// Phase 02: the kart meets the same moving obstacles and rivals' Frost Trail as the room's karts (stepKart env); a
// hazard hit or a Turbo the room confirms arrives as an event and is applied here.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RUSH, SIM_DT, forwardSpeed, sectionAt, solidsNear, stepKart, zoneAt, type RushItem } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { attachInput, input } from '../../game/input.ts';
import { spectateStep } from '../../game/spectate.ts';
import { hud } from '../../game/hudStore.ts';
import { rushAudioState, rushMix, rushSound, stopRushAudio } from './rushAudio.ts';
import { courseShare, groundAt, kartPoses, localKart, resetLocalKart, rushObstacles, rushRaceT, rushTrack } from './rushClient.ts';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Values the Christmas Rush HUD shows (written here every frame, read by React a few times a second). */
export const rushHud = {
  speedKmh: 0,
  boostReady: true,
  boostCd: 0,
  boostLeft: 0,
  share: 0,
  s: 0,
  falling: false,
  flipping: false,
  /** Thin ice: 1 = another kart is crossing the patch ahead (it falls in behind it), 2 = falling in / open water ahead,
   *  3 = you are crossing it and it is falling in behind you, 0 = nothing. */
  iceAhead: 0,
  /** Power-up held (from the room), and the effects running on your kart. */
  item: null as RushItem | null,
  fx: '',
  /** On the coaster ride / on ice right now. */
  ride: false,
  /** When the final-30-seconds notice started (performance.now(), 0 = not yet). */
  final30At: 0,
};

/** Can your kart drive right now? Lobby practice, or the race once GO has been given (not while falling). */
export function kartCanMove(room: TrialRoom): boolean {
  const me = room.self;
  if (!me || room.round.paused) return false;
  if (room.round.rush?.falls.includes(room.id) || room.round.rush?.spin?.includes(room.id) || room.round.rush?.flip?.includes(room.id) || room.round.rush?.sunk?.includes(room.id)) return false;
  if (localKart.fallT >= 0 || localKart.flipT >= 0 || localKart.sinkT >= 0) return false;
  if (room.round.phase === 'lobby') return true;
  // Owner (18 Dec 2026): a finished kart is parked at the end of the track by the room and stays still.
  return room.round.phase === 'active' && me.status === 'active';
}

/** Keep our kart clear of the karts we draw (each browser does this for its own kart; the room does it for bots). */
function separate(room: TrialRoom): void {
  const k = localKart.k;
  const ghosts = room.round.rush?.ghost ?? [];
  if (ghosts.includes(room.id)) return;
  const R2 = RUSH.kart.radius * 2;
  for (const [id, pose] of kartPoses) {
    if (id === room.id || !pose.visible || ghosts.includes(id)) continue;
    const p = room.players.get(id);
    if (!p || p.status === 'waiting' || (room.round.phase === 'active' && p.status !== 'active')) continue;
    const dx = k.x - pose.x, dz = k.z - pose.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= R2 * R2) continue;
    const d = Math.sqrt(d2) || 1e-6;
    const nx = dx / d, nz = dz / d;
    k.x += nx * (R2 - d); k.z += nz * (R2 - d);
    const into = k.vx * nx + k.vz * nz;
    if (into < 0) { k.vx -= nx * into * 0.8; k.vz -= nz * into * 0.8; }
  }
}

export function RushController({ room }: { room: TrialRoom }) {
  const { camera, gl } = useThree();
  const acc = useRef(0);
  const seq = useRef(0);
  const tpSeen = useRef<number | null>(null);
  const feedSeen = useRef(0);
  /** A power-up this browser already used ahead of the room's answer (player-side, like Stages 01 and 02). */
  const predicted = useRef<{ item: string; at: number } | null>(null);
  const cam = useRef({ yaw: 0, x: 0, y: 3, z: 0, init: false });
  const look = useRef(new THREE.Vector3());
  const orbitWas = useRef(false);
  const specWas = useRef('');

  const boostTap = useRef(false);
  const snd = useRef({ braking: false, fx: '', left: Infinity });
  const itemTap = useRef(false);
  useEffect(() => attachInput(gl.domElement), [gl]);
  useEffect(() => {
    localKart.active = true;
    feedSeen.current = room.rushFeed.length ? room.rushFeed[room.rushFeed.length - 1].n : 0;
    const me = room.self;
    if (me) resetLocalKart(me.x, me.z, me.yaw);
    // Escape pauses like P does (owner's controls table); the HUD listens for P.
    // A Shift tap shorter than a frame (slow computers) still boosts: the press is latched until a step uses it.
    const esc = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !e.repeat) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP' }));
      if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat) boostTap.current = true;
      if (e.code === 'KeyF' && !e.repeat) itemTap.current = true;
    };
    window.addEventListener('keydown', esc);
    (window as unknown as { __cnRushAudio?: typeof rushAudioState }).__cnRushAudio = rushAudioState;
    return () => { localKart.active = false; window.removeEventListener('keydown', esc); stopRushAudio(); };
  }, [room]);

  useFrame((_, dtRaw) => {
    const me = room.self;
    if (!me) return;
    const dt = Math.min(dtRaw, 1.0);
    const phase = room.round.phase;
    const lk = localKart;
    if (input.skip) { input.skip = false; if (phase === 'briefing') room.skipBriefing(); }
    input.emote = null; input.respawn = false; input.pulse = false; input.interactPressed = false;
    // The room placed our kart (new stage, rewind, respawn): take its position and heading.
    if (tpSeen.current !== me.tp) {
      tpSeen.current = me.tp;
      if (tpSeen.current !== null && (lk.fallT >= 0 || lk.flipT >= 0)) lk.rewindFx = 1.2; // back from a fall or a flip (not from the ice: you climb out)
      resetLocalKart(me.x, me.z, me.yaw);
    }
    // Bumps (from the room): a sideways nudge, a short slow-down and a wobble; control stays with you.
    for (const e of room.rushFeed) {
      if (e.n <= feedSeen.current) continue;
      feedSeen.current = e.n;
      if (e.kind === 'bump' && (e.id === room.id || e.by === room.id)) rushSound.bump(true);
      if (e.kind === 'bump' && e.id === room.id) {
        const k = lk.k;
        k.bumpLeft = RUSH.bump.slowS;
        // decision 086: the shove follows the line between the karts and how hard they met (older rooms: sideways)
        if (e.nx !== undefined && e.nz !== undefined && e.imp) {
          k.vx += e.nx * e.imp; k.vz += e.nz * e.imp;
          k.h += e.side * RUSH.bump.yawKick * Math.min(1, e.imp / RUSH.bump.maxShove);
        } else { k.vx += Math.cos(k.h) * e.side * RUSH.bump.nudge; k.vz += -Math.sin(k.h) * e.side * RUSH.bump.nudge; }
        lk.wobble = 0.8;
      }
      // you hit someone: some of your speed went into their kart
      if (e.kind === 'bump' && e.by === room.id && e.nx !== undefined && e.nz !== undefined && e.imp) {
        const k = lk.k;
        k.vx -= e.nx * e.imp * RUSH.bump.hitterLoss; k.vz -= e.nz * e.imp * RUSH.bump.hitterLoss;
      }
      if (e.kind === 'rewind' && e.id === room.id) { lk.rewindFx = 1.2; lk.spinFx = 0; rushSound.rewind(); }
      if (e.kind === 'hit' && e.id === room.id) {
        const k = lk.k, H = RUSH.hazards;
        if (e.fx === 'bump') { k.bumpLeft = H.slowS; k.vx += e.nx * H.nudge; k.vz += e.nz * H.nudge; lk.wobble = 0.8; rushSound.bump(true); }
        else { k.wobbleLeft = H.wobbleS; lk.wobble = H.wobbleS; rushSound.wobble(); }
      }
      // the room's answer to our own F: already applied here when it was pressed (predicted), so only a use this
      // browser did not predict (e.g. a test or a lost frame) is applied now
      const echo = e.kind === 'use' && e.id === room.id && predicted.current?.item === e.item && performance.now() - predicted.current.at < 2500;
      if (echo) predicted.current = null;
      if (e.kind === 'use' && e.id === room.id && !echo) {
        if (e.item === 'turbo') { lk.k.turboLeft = RUSH.items.turbo.durationS; lk.boostFx = RUSH.items.turbo.durationS; }
      }
      if (e.kind === 'use' && !echo) rushSound.use(e.item, e.id === room.id);
      if (e.kind === 'item' && e.id === room.id) rushSound.gift();
      if (e.kind === 'shield' && e.id === room.id) rushSound.shieldPop();
      if (e.kind === 'santa' && e.id === room.id) { lk.spinFx = RUSH.santa.knockS + 0.4; rushSound.santaHit(); }
      else if (e.kind === 'santa') rushSound.santaOther();
      if (e.kind === 'santaWarn') { const z = rushTrack.santaZones[e.z]; rushSound.santaWarn(!!z && lk.s > z.s0 - RUSH.santa.triggerAheadM - 40 && lk.s < z.s1 + 10); }
      if (e.kind === 'checkpoint' && e.id === room.id) rushSound.checkpoint();
      if (e.kind === 'finish') { if (e.id === room.id) rushSound.finish(e.place); else rushSound.finishOther(); }
      if (e.kind === 'fall' && e.id === room.id && lk.fallT < 0) rushSound.fall();
      // the room flipped our kart (a hard hit from a rival): roll it here too
      if (e.kind === 'flip' && e.id === room.id && lk.flipT < 0) { lk.flipT = 0; rushSound.flip(true); }
      else if (e.kind === 'flip' && e.id !== room.id) rushSound.flip(false);
      // thin ice: through the ice (float frozen, then climb out), and the patch breaking
      if (e.kind === 'sink' && e.id === room.id && lk.sinkT < 0) { lk.sinkT = 0; lk.k.vx = 0; lk.k.vz = 0; rushSound.sink(true); }
      else if (e.kind === 'sink') rushSound.sink(false);
      if (e.kind === 'thaw') rushSound.thaw(e.id === room.id);
    }
    const mobile = kartCanMove(room);
    if (!mobile && lk.fallT < 0 && phase !== 'lobby' && phase !== 'active') {
      // briefing, countdown, results: sit on the grid where the room put us
      if (Math.hypot(lk.k.x - me.x, lk.k.z - me.z) > 0.5) resetLocalKart(me.x, me.z, me.yaw);
      lk.k.vx = 0; lk.k.vz = 0;
    }
    if (lk.flipT >= 0) {
      lk.flipT += dt;
      if (lk.flipT > RUSH.flip.flipS + 1.5 && !room.round.rush?.flip?.includes(room.id)) resetLocalKart(me.x, me.z, me.yaw);
    }
    if (lk.sinkT >= 0) {
      lk.sinkT += dt;
      // the room thaws the kart onto the bank (a new position): if that never came, carry on
      if (lk.sinkT > RUSH.thinIce.sinkS + RUSH.thinIce.frozenS + 1.5 && !room.round.rush?.sunk?.includes(room.id)) resetLocalKart(me.x, me.z, me.yaw);
    }
    if (lk.fallT >= 0) {
      lk.fallT += dt;
      // The room did not see the fall (it should have, from the same report): carry on after a while.
      if (lk.fallT > RUSH.rewind.fallS + 1.5 && !room.round.rush?.falls.includes(room.id)) resetLocalKart(me.x, me.z, me.yaw);
    }
    acc.current += dt;
    while (acc.current >= SIM_DT) {
      acc.current -= SIM_DT;
      const k = lk.k;
      lk.prev = { x: k.x, z: k.z, h: k.h };
      const go = kartCanMove(room);
      const inp = go ? { throttle: input.forward, steer: input.right, boost: input.sprint || boostTap.current } : { throttle: 0, steer: 0, boost: false };
      // a tap made while the kart cannot move (spun out, countdown) waits for the next step that can use it
      if (go) boostTap.current = false;
      // F: ask the room to use the power-up held (it checks there is one; one report carries it)
      const held = room.round.rush?.inv?.[room.id] ?? null;
      const useItem = go && itemTap.current && !!held && !(predicted.current && performance.now() - predicted.current.at < 600);
      if (go && itemTap.current && !held) rushSound.empty();
      // player-side (owner 15 Dec 2026, as Stages 01 and 02): the power-up starts the moment F is pressed, not a
      // round trip later. The room still checks it (one item held, not falling) and owns what it does to others.
      if (useItem && held && phase === 'active' && lk.fallT < 0 && lk.flipT < 0 && lk.sinkT < 0) {
        if (held === 'turbo') { k.turboLeft = RUSH.items.turbo.durationS; lk.boostFx = RUSH.items.turbo.durationS; }
        rushSound.use(held, true);
        predicted.current = { item: held, at: performance.now() };
      }
      itemTap.current = false;
      let flipped = false;
      if (go) {
        const env = { self: room.id, shield: !!room.round.rush?.fx?.[room.id]?.includes('S'), frost: room.round.rush?.frost, solids: solidsNear(rushObstacles, rushRaceT(room), lk.s || k.hint * 2) };
        const r = stepKart(k, inp, SIM_DT, rushTrack, env);
        rushHud.ride = r.ride;
        if (r.boosted) { lk.boostFx = RUSH.boost.durationS; rushSound.boost(); }
        if (r.spun) { lk.spinOutFx = RUSH.items.spin.spinS; rushSound.wobble(); }
        lk.water = r.water ?? '';
        lk.s = r.s; lk.lat = r.lat;
        separate(room);
        if (r.fell) { lk.fallT = 0; rushSound.fall(); }
        // a crash at speed or a crooked landing rolls the kart (RUSH.flip); the report tells the room (flag 8)
        else if (r.flip) { lk.flipT = 0; flipped = true; rushSound.flip(true); }
        // the Canyon Cliff Jump: a heads-up on the approach
        const cliff = rushTrack.gaps.find((g) => g.cliff);
        if (cliff && r.s > cliff.s0 - 70 && r.s < cliff.s0 - 66) lk.cliffFx = 2.2;
      } else if (lk.fallT < 0 && lk.flipT < 0) { k.vx = 0; k.vz = 0; }
      if (lk.sinkT >= 0) { k.vx = 0; k.vz = 0; }
      seq.current++;
      room.send({ t: 'pos', seq: seq.current, x: r3(k.x), z: r3(k.z), vx: r3(k.vx), vz: r3(k.vz), yaw: Math.round(k.h * 1000) / 1000, tp: me.tp, ...(inp.boost || useItem || flipped ? { k: (inp.boost ? 2 : 0) | (useItem ? 4 : 0) | (flipped ? 8 : 0) } : {}) });
    }
    // draw between the last two fixed steps
    const a = Math.max(0, Math.min(1, acc.current / SIM_DT));
    const k = lk.k;
    const dh = Math.atan2(Math.sin(k.h - lk.prev.h), Math.cos(k.h - lk.prev.h));
    lk.render.x = lk.prev.x + (k.x - lk.prev.x) * a;
    lk.render.z = lk.prev.z + (k.z - lk.prev.z) * a;
    lk.render.h = lk.prev.h + dh * a;
    lk.wobble = Math.max(0, lk.wobble - dt);
    lk.boostFx = Math.max(0, lk.boostFx - dt);
    lk.spinOutFx = Math.max(0, lk.spinOutFx - dt);
    lk.rewindFx = Math.max(0, lk.rewindFx - dt);
    lk.spinFx = Math.max(0, lk.spinFx - dt);
    lk.cliffFx = Math.max(0, lk.cliffFx - dt);

    // Chase camera: behind the kart, swinging round with it a little late so corners read; pulls back with speed.
    // Spectator view (owner, 18 Dec 2026): once you finished (or while you wait for the next stage) Tab cycles
    // through the other karts and the mouse turns the camera freely round whoever you watch; it is never locked.
    let fx = lk.render.x, fz = lk.render.z, fh = lk.render.h;
    let spectatingId: string | null = null;
    const canSpec = phase === 'active' && (me.status === 'finished' || me.status === 'waiting');
    const others: { id: string; name: string }[] = [];
    if (canSpec) {
      const prog = room.round.rush?.prog ?? {};
      room.players.forEach((p, id) => { if (id !== room.id && p.status !== 'waiting' && kartPoses.has(id)) others.push({ id, name: p.name }); });
      others.sort((x, y) => (prog[y.id] ?? 0) - (prog[x.id] ?? 0) || (x.id < y.id ? -1 : 1)); // race order: the leader first
    }
    const specId = spectateStep(canSpec, others, me.status !== 'waiting');
    const sp = specId ? kartPoses.get(specId) : undefined;
    if (sp) { fx = sp.x; fz = sp.z; fh = sp.yaw; spectatingId = specId; }
    const follow = (window as unknown as { __cnFollow?: string }).__cnFollow; // test hook: chase another kart
    const fp = follow ? kartPoses.get(follow) : undefined;
    if (fp) { fx = fp.x; fz = fp.z; fh = fp.yaw; spectatingId = follow!; }
    const c = cam.current;
    const speed = Math.hypot(k.vx, k.vz);
    const orbit = canSpec && !fp;
    if (!c.init || (!orbit && Math.hypot(fx - c.x, fz - c.z) > 30)) { c.yaw = fh; c.init = true; }
    if (orbit && !orbitWas.current) input.pitch = -0.12; // free look starts level behind the kart
    if (orbit && specWas.current !== specId) input.yaw = fh; // a new kart to watch: start behind it
    orbitWas.current = orbit; specWas.current = specId;
    if (orbit) c.yaw = input.yaw; // the mouse turns the view (spectating)
    else {
      let dy = fh - c.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      c.yaw += dy * (1 - Math.exp(-dt * 4.5));
      input.yaw = c.yaw; // the rest of the game (HUD arrows, audio) reads the view direction from here
    }
    const g = groundAt('__cam', fx, fz);
    const drop = lk.fallT >= 0 ? Math.min(6, 9.8 * lk.fallT * lk.fallT * 0.5) : 0;
    const back = orbit ? 7 : 6.4 + speed * 0.11 + lk.boostFx * 0.6;
    const up = orbit ? 2.5 - Math.sin(input.pitch + 0.12) * 7 : 2.5 + speed * 0.025;
    const tx = fx + Math.sin(c.yaw) * back, tz = fz + Math.cos(c.yaw) * back;
    // Decision 067 (owner: "the camera angle sometimes shows the bottom of the track ... on a ramp or elevated
    // area"): follow the kart's real height (in the air over a jump or the canyon, the road under it is far below),
    // and never sit below the road between the kart and the camera (a drop or a ramp behind the kart is higher).
    const pose = kartPoses.get(spectatingId ?? room.id);
    const kartY = pose && lk.flipT < 0 && lk.fallT < 0 ? Math.max(g.y, pose.y) : g.y;
    let roadY = -Infinity;
    for (let i = 1; i <= 3; i++) {
      const f = i / 3, px = fx + (tx - fx) * f, pz = fz + (tz - fz) * f;
      const r = groundAt(`__cam${i}`, px, pz);
      if (Math.abs(r.lat) < r.half + 2.5) roadY = Math.max(roadY, r.y);
    }
    const ty = Math.max(kartY + up - drop * 0.3, roadY + 1.9);
    const kk = 1 - Math.exp(-dt * 10);
    if (Math.hypot(tx - c.x, tz - c.z) > 25) { c.x = tx; c.z = tz; c.y = ty; }
    else if (orbit) { const ko = 1 - Math.exp(-dt * 30); c.x += (tx - c.x) * ko; c.z += (tz - c.z) * ko; c.y += (ty - c.y) * ko; } // the mouse turns the view at once
    c.x += (tx - c.x) * kk; c.z += (tz - c.z) * kk; c.y += (ty - c.y) * kk;
    camera.position.set(c.x, c.y, c.z);
    look.current.set(fx - Math.sin(c.yaw) * 6, kartY + 0.9 - drop * 0.6, fz - Math.cos(c.yaw) * 6);
    camera.lookAt(look.current);
    const cp = camera as THREE.PerspectiveCamera;
    const fov = 62 + Math.min(10, speed * 0.35) + lk.boostFx * 4;
    if (Math.abs(cp.fov - fov) > 0.05) { cp.fov += (fov - cp.fov) * (1 - Math.exp(-dt * 6)); cp.updateProjectionMatrix(); }
    const view = (window as unknown as { __cnView?: { pos: [number, number, number]; look: [number, number, number] } }).__cnView;
    if (view) { camera.position.set(...view.pos); camera.lookAt(...view.look); }

    // HUD values
    rushHud.speedKmh = Math.round(Math.abs(forwardSpeed(k)) * 3.6);
    rushHud.boostCd = k.boostCd;
    rushHud.boostLeft = k.boostLeft;
    rushHud.boostReady = k.boostCd <= 0;
    rushHud.s = lk.s;
    rushHud.share = courseShare(lk.s);
    rushHud.falling = lk.fallT >= 0 || !!room.round.rush?.falls.includes(room.id);
    rushHud.flipping = lk.flipT >= 0 || !!room.round.rush?.flip?.includes(room.id);
    {
      const lv = room.round.rush?.ice ?? [];
      let ia = 0;
      rushTrack.ice.forEach((z, i) => {
        const v = lv[i] ?? 0, len = z.s1 - z.s0;
        if (!v || lk.s < z.s0 - 45 || lk.s > z.s1 || lk.lat < z.lat0 - 1 || lk.lat > z.lat1 + 1) return;
        const fallen = v >= 2 ? z.s0 + len * Math.min(1, v - 2) : z.s0 + len * Math.max(0, v - RUSH.thinIce.trailM / len);
        if (lk.s >= z.s0 && lk.s > fallen + 1 && v < 2) ia = 3; // you are the one crossing: the ice is falling in behind you
        else if (lk.s < z.s0) ia = Math.max(ia, v >= 2 ? 2 : 1);
      });
      rushHud.iceAhead = phase === 'active' && lk.sinkT < 0 ? ia : 0;
    }
    rushHud.item = room.round.rush?.inv?.[room.id] ?? null;
    rushHud.fx = room.round.rush?.fx?.[room.id] ?? '';
    hud.status = me.status;
    hud.finishTime = me.finishTime;
    hud.down = 0;

    // Sound (Phase 03): the loops follow your kart; power-ups running out, the final 30 s and the last ten seconds.
    const fwd = forwardSpeed(k);
    const sa = room.round.rush?.santa;
    const sz = sa ? rushTrack.santaZones[sa.z] : undefined;
    const santaLevel = sa && sz && (sa.st === 'warn' || sa.st === 'charge') ? Math.max(0, 1 - Math.abs(lk.s - sa.s) / 140) : 0;
    const braking = input.forward < -0.2 && fwd > 6;
    if (braking && !snd.current.braking && mobile) rushSound.brake();
    snd.current.braking = braking;
    rushMix({
      on: (phase === 'active' || phase === 'lobby' || phase === 'countdown') && me.status !== 'waiting',
      speed: fwd, throttle: mobile ? input.forward : 0, braking, boosting: k.boostLeft > 0 || k.turboLeft > 0,
      sec: sectionAt(rushTrack, lk.s || rushTrack.startS).index, ride: rushHud.ride,
      ice: !!zoneAt(rushTrack.ice, lk.s, lk.lat), santa: santaLevel,
    });
    const fxNow = rushHud.fx;
    for (const ch of 'TFSR') if (snd.current.fx.includes(ch) && !fxNow.includes(ch) && !(ch === 'S' && room.rushFeed.some((e) => e.kind === 'shield' && e.id === room.id && Date.now() - e.at < 500))) rushSound.expire();
    snd.current.fx = fxNow;
    if (phase === 'active') {
      const left = room.remaining();
      if (left <= 30 && snd.current.left > 30 && room.round.elapsed > 5) { rushSound.final30(); rushHud.final30At = performance.now(); }
      const sec = Math.ceil(left);
      if (left <= 10 && left > 0 && sec !== Math.ceil(snd.current.left)) rushSound.tick();
      snd.current.left = left;
    } else snd.current.left = Infinity;
  }, -1);
  return null;
}
