// Stage 03 · CHRISTMAS RUSH interface (decision 060, Phase 01). Same design system as the other stages (translucent
// panels, display type); the stage chip "Stage 03 / 03 · Christmas Rush", the pause and the results come from GameHud.
//   top right   race clock and your race position (3rd / 30)
//   lower left  speed, Left Shift boost (ready / cooldown ring), power-up slot (Space; power-ups arrive in Phase 02)
//   bottom      course progress: the seven sections, the checkpoint gates, you and the karts around you
//   centre      checkpoint, fall and rewind notices
// Driven by the room's public race state (round.rush), the race feed and your own kart (rushHud).
import { RUSH, sectionAt } from '@cn-trials/shared';
import type { TrialRoom } from '../net.ts';
import { rushHud } from '../stages/rush/RushController.tsx';
import { localKart, rushTrack } from '../stages/rush/rushClient.ts';

const fmt = (t: number) => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.floor(Math.max(0, t)) % 60).padStart(2, '0')}`;
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** Race order from the room's public state: finishers in finish order, then checkpoints passed, then distance. */
export function raceOrder(room: TrialRoom): string[] {
  const r = room.round.rush;
  if (!r) return [];
  const fin = new Map(r.fin.map((id, i) => [id, i]));
  const ids = Object.keys(r.prog).filter((id) => { const p = room.players.get(id); return p && p.status !== 'waiting'; });
  return ids.sort((a, b) => {
    const fa = fin.get(a), fb = fin.get(b);
    if (fa !== undefined || fb !== undefined) return (fa ?? Infinity) - (fb ?? Infinity);
    return (r.cp[b] ?? -1) - (r.cp[a] ?? -1) || (r.prog[b] ?? 0) - (r.prog[a] ?? 0) || a.localeCompare(b);
  });
}

export function RushTop({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || r.phase !== 'active') return null;
  const order = raceOrder(room);
  const place = order.indexOf(room.id) + 1;
  const left = room.remaining();
  return (
    <div className={`rush-clock${left <= 15 ? ' late' : ''}`} data-testid="rush-clock">
      <small>Race</small>
      <b className="num" data-testid="timer">{fmt(left)}</b>
      {place > 0 && <span className="rush-pos num" data-testid="rush-position"><em>{ordinal(place)}</em> / {order.length}</span>}
    </div>
  );
}

export function RushPanel({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || (r.phase !== 'active' && r.phase !== 'lobby' && r.phase !== 'countdown')) return null;
  const me = room.self;
  const cp = Math.max(0, r.rush.cp[room.id] ?? 0);
  const boostShare = rushHud.boostReady ? 1 : 1 - rushHud.boostCd / RUSH.boost.cooldownS;
  return (
    <div className="rush-panel" data-testid="rush-panel">
      <div className="rush-speed"><small>Speed</small><b className="num" data-testid="rush-speed">{rushHud.speedKmh}</b><small>km/h</small></div>
      <div className={`rush-boost${rushHud.boostReady ? ' ready' : ''}${rushHud.boostLeft > 0 ? ' on' : ''}`} data-testid="rush-boost" data-ready={rushHud.boostReady ? '1' : '0'}>
        <span className="rush-dial" style={{ ['--cd' as string]: boostShare.toFixed(3) }}><kbd>Shift</kbd></span>
        <span><b>{rushHud.boostLeft > 0 ? 'Boosting' : rushHud.boostReady ? 'Boost ready' : 'Boost'}</b><small>{rushHud.boostReady ? '+15% for 1.2 s' : `${Math.ceil(rushHud.boostCd)} s`}</small></span>
      </div>
      <div className="rush-slot" data-testid="rush-powerup"><span className="rush-slot-box" aria-hidden="true" /><span><b>Power-up</b><small><kbd>Space</kbd> empty</small></span></div>
      {r.phase === 'active' && me?.status === 'active' && <div className="rush-cp"><small>Checkpoint</small><b className="num" data-testid="rush-checkpoint">{cp} / {r.rush.gates}</b></div>}
    </div>
  );
}

/** Course progress: the seven sections in a strip, gates as ticks, every kart as a dot, you as the big marker. */
export function RushProgress({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || r.phase === 'results') return null;
  const span = rushTrack.finishS - rushTrack.startS;
  const at = (s: number) => Math.max(0, Math.min(1, (s - rushTrack.startS) / span));
  const mine = r.phase === 'lobby' ? rushHud.share : (r.rush.prog[room.id] ?? rushHud.share);
  const mySection = sectionAt(rushTrack, rushHud.s || rushTrack.startS);
  return (
    <div className="rush-progress" data-testid="rush-progress">
      <div className="rush-sec-name" data-testid="rush-section">{mySection.name}</div>
      <div className="rush-strip">
        {rushTrack.sections.map((s, i) => {
          const a = at(s.from), b = at(s.to);
          return <span key={s.key} className={`rush-sec s${i}${s.index === mySection.index ? ' here' : ''}`} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} title={s.name} />;
        })}
        {rushTrack.checkpoints.slice(1, -1).map((g) => <i key={g.index} className="rush-gate" style={{ left: `${at(g.s) * 100}%` }} />)}
        {Object.entries(r.rush.prog).filter(([id]) => id !== room.id).map(([id, v]) => <i key={id} className="rush-dot" style={{ left: `${v * 100}%` }} />)}
        <i className="rush-me" style={{ left: `${mine * 100}%` }} />
      </div>
    </div>
  );
}

/** Centre notices: checkpoint passed, falling, rewinding, finished. */
export function RushNotices({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush) return null;
  const now = Date.now();
  const mine = room.rushFeed.filter((e) => e.id === room.id && now - e.at < 2600);
  const last = mine[mine.length - 1];
  const falling = rushHud.falling;
  const order = raceOrder(room);
  return (
    <>
      {localKart.rewindFx > 0 && <div className="rush-rewind-fx" aria-hidden="true" />}
      {falling ? <div className="banner rush-note fall" data-testid="rush-fall"><b>Whoops!</b><span>Rewinding five seconds</span></div>
        : last?.kind === 'rewind' && now - last.at < 1800 ? <div className="banner rush-note rewind" data-testid="rush-rewind"><b>Rewind</b><span>{last.fallback ? 'Back to your last checkpoint' : 'Back five seconds'} · a moment of protection</span></div>
        : last?.kind === 'finish' ? <div className="banner finished" data-testid="rush-finished"><b>Finished {ordinal(last.place)}</b><span>{last.time.toFixed(2)} s</span></div>
        : last?.kind === 'checkpoint' && now - last.at < 1200 ? <div className="rush-cp-flash" data-testid="rush-cp-flash">Checkpoint {last.cp} / {r.rush.gates}</div>
        : null}
      {r.phase === 'active' && room.self?.status === 'finished' && !(last?.kind === 'finish') && (
        <div className="spectator status-in" data-testid="qualified">Finished {ordinal(order.indexOf(room.id) + 1)} in {room.self.finishTime.toFixed(2)} s · keep cruising</div>
      )}
    </>
  );
}

/** Race feed lines for other karts (falls and finishes), for the shared toast column. */
export function rushFeedLines(room: TrialRoom): { key: string; text: string; cls: string }[] {
  const now = Date.now();
  return room.rushFeed.filter((e) => now - e.at < 3500 && e.id !== room.id && (e.kind === 'fall' || e.kind === 'finish')).slice(-3).map((e) => {
    const name = room.players.get(e.id)?.name ?? 'Someone';
    return { key: `${e.kind}${e.n}`, cls: e.kind === 'fall' ? 'collision' : 'finished', text: e.kind === 'fall' ? `${name} fell off the course` : `${name} finished ${ordinal((e as { place: number }).place)}` };
  });
}
