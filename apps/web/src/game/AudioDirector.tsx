// Plays the game's sound cues from the room state (second pass, decision 034 B). Sound is presentation only:
// it reads the same signal schedule and events the HUD shows and never affects the simulation.
import { useEffect } from 'react';
import type { TrialRoom } from '../net.ts';
import { signalView } from './roundClock.ts';
import { AGAWAN_STAGE_ID, RUSH_STAGE_ID, resolveStageId } from '@cn-trials/shared';
import { agawanMusicState, restartAgawanPhrase, setAgawanMood, startAgawanMusic, stopAgawanMusic } from '../stages/agawan/agawanMusic.ts';
import { rushMusic, rushMusicState, stopRushMusic } from '../stages/rush/rushMusic.ts';
import { audioState, bindAudioUnlock, setHeartbeat, sfx, startAmbience, startHeartbeat, startScan, stopAmbience, stopHeartbeat, stopScan, toggleMute } from './audio.ts';

export function AudioDirector({ room }: { room: TrialRoom }) {
  useEffect(() => {
    bindAudioUnlock();
    (window as unknown as { __cnAudio?: () => unknown }).__cnAudio = audioState;
    (window as unknown as { __cnAgawanMusic?: () => unknown }).__cnAgawanMusic = agawanMusicState;
    (window as unknown as { __cnRushMusic?: () => unknown }).__cnRushMusic = rushMusicState;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || e.repeat) return;
      if (e.code === 'KeyM') toggleMute();
    };
    window.addEventListener('keydown', onKey);

    let phase = room.round.phase;
    let signal = 'none';
    let count = -1;
    let lastEventAt = Date.now();
    let lastOther = 0;
    let released = false, pulseN = -1, wasHidden = false;
    let agSeen = room.agawanFeed.length ? room.agawanFeed[room.agawanFeed.length - 1].at : 0;
    const tick = () => {
      const r = room.round;
      // Christmas Rush has its own festive ambience and kart sounds (stages/rush/rushAudio.ts): no night drone there.
      // Agawan Base has its own theme (stages/agawan/agawanMusic.ts, owner 15 Dec 2026): no night drone there either.
      const agawanStage = resolveStageId(r.stage || room.stage) === AGAWAN_STAGE_ID;
      if (r.rush || r.stage === RUSH_STAGE_ID || agawanStage) stopAmbience();
      else startAmbience(); // no-op until sound is allowed and unmuted, or once running
      // Jingle Rush music (owner 15 Dec 2026: music that matches the stage's theme): all through the stage.
      if (r.stage === RUSH_STAGE_ID) rushMusic(r.phase === 'active' ? (room.remaining() <= 30 ? 'final' : 'race') : r.phase === 'results' ? 'results' : 'lobby');
      else stopRushMusic();
      if (agawanStage) {
        startAgawanMusic(); // no-op until sound is allowed and unmuted, or once running
        const me = room.agawan;
        setAgawanMood(r.phase !== 'active' ? 'lobby' : me?.pen ? 'held' : r.agawan?.sudden || room.remaining() < 30 ? 'tense' : 'play');
      } else stopAgawanMusic();
      // Countdown 3, 2, 1, then GO when the round starts.
      if (r.phase === 'countdown') {
        const n = Math.max(1, Math.ceil(room.remaining()));
        if (n !== count) { count = n; sfx.count(n); }
      }
      if (r.phase !== phase) {
        if (phase === 'countdown' && r.phase === 'active') { sfx.count(0); if (agawanStage) restartAgawanPhrase(); }
        if (phase === 'active') { stopScan(); stopHeartbeat(); signal = 'none'; released = false; pulseN = -1; wasHidden = false; }
        if (r.phase === 'results') sfx.stageEnd();
        if (r.phase !== 'countdown') count = -1;
        phase = r.phase;
      }
      if (r.phase === 'active' && r.agawan) {
        // Agawan Base: the stage theme carries the tension (its mood is set above); the hit, rescue and base cues play over it.
        const me = room.agawan;
        for (const e of room.agawanFeed) {
          if (e.at <= agSeen) continue;
          if (e.kind === 'tag') { if (e.id === room.id) sfx.agTagged(); else if (e.by === room.id) sfx.agTagMade(); else sfx.agTagOther(); }
          else if (e.kind === 'rescue') sfx.agRescue(e.id === room.id || e.by === room.id);
          else if (e.kind === 'hit') { if (e.id === room.id) sfx.agTagOther(); else if (e.by === room.id) sfx.agTagMade(); }
          else if (e.kind === 'base') sfx.agRaid(me && e.team === me.team ? 'ours' : me && (e.from === me.team || e.base === me.team) ? 'against' : 'other');
        }
        if (room.agawanFeed.length) agSeen = Math.max(agSeen, room.agawanFeed[room.agawanFeed.length - 1].at);
      } else if (r.phase === 'active' && r.hunt) {
        // The Hunt: heartbeat follows the hider's threat level; the hunter's is steady. Gates, pulses, hiding.
        startHeartbeat();
        const h = room.hunt;
        if (!h || h.captured) setHeartbeat(64, 0.25);
        else if (h.role === 'hider') setHeartbeat(h.threat === 2 ? 160 : h.threat === 1 ? 128 : 92, h.threat ? 0.9 : 0.4);
        else setHeartbeat(100, 0.35);
        if (r.hunt.released && !released) sfx.gates();
        released = r.hunt.released;
        if (h?.pulse && h.pulse.n !== pulseN) { sfx.pulse(h.pulse.strength); pulseN = h.pulse.n; }
        const hidden = !!h?.hide;
        if (hidden !== wasHidden) { sfx.hide(); wasHidden = hidden; }
      } else if (r.phase === 'active' && !r.rush) {
        // Heartbeat (decision 037): races on green while you are still in it, pounds on red; calm once you are out.
        startHeartbeat();
        const me = room.self;
        const sv = signalView(room);
        const out = me && me.status !== 'active';
        if (out) setHeartbeat(64, 0.25);
        else if (sv.signal === 'red') setHeartbeat(150, 1);
        else setHeartbeat(118 + 30 * Math.min(1, room.round.elapsed / 60), 0.6);
        const s = sv.signal;
        if (s !== signal) {
          const first = signal === 'none';
          if (s === 'green' && !first) sfx.green(); // the first green is covered by the GO beep
          if (s === 'warning') sfx.warning();
          if (s === 'red') { sfx.red(); startScan(); }
          if (s !== 'red') stopScan();
          signal = s;
        }
      }
      // Spotted, finished and collision events (newest first in no particular order: walk them all).
      const now = Date.now();
      for (const e of room.events) {
        if (e.at <= lastEventAt) continue;
        const mine = e.id === room.id || e.other === room.id;
        if (e.kind === 'spotted') {
          if (e.id === room.id) sfx.spottedMe();
          else if (now - lastOther > 150) { sfx.spottedOther(); lastOther = now; }
        } else if (e.kind === 'finished') {
          if (e.id === room.id) sfx.finishMe();
          else if (now - lastOther > 150) { sfx.finishOther(); lastOther = now; }
        } else if (e.kind === 'captured') {
          if (e.id === room.id) sfx.caught();
          else if (e.other === room.id) sfx.captureMade();
          else if (now - lastOther > 150) { sfx.spottedOther(); lastOther = now; }
        } else if (e.kind === 'collision' || e.kind === 'hazard') {
          if (mine) sfx.bump(true);
          else if (now - lastOther > 150) { sfx.bump(false); lastOther = now; }
        }
      }
      for (const e of room.events) if (e.at > lastEventAt) lastEventAt = e.at;
    };
    const t = setInterval(tick, 40);
    return () => {
      clearInterval(t);
      window.removeEventListener('keydown', onKey);
      stopScan();
      stopHeartbeat();
      stopAmbience();
      stopAgawanMusic();
      stopRushMusic();
    };
  }, [room]);
  return null;
}
