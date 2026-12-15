// Stage 03 · CHRISTMAS RUSH interface (decision 060; layout from the reference pack's HUD sheet, Phase 01.5). Same
// design system as the other stages (translucent panels, display type); the stage chip "Stage 03 / 03 · Christmas
// Rush" (top left), the pause and the results come from GameHud.
//   top centre     race clock
//   top right      your race position (3rd / 30)
//   bottom left    speed and the Space boost (ready / cooldown ring)
//   bottom centre  course progress: the seven sections, the checkpoint gates, you and the karts around you
//   bottom right   the power-up held (F)
//   centre         Santa's warning, checkpoint, fall, rewind and power-up notices
// Driven by the room's public race state (round.rush), the race feed and your own kart (rushHud).
import { colorwayById, RUSH, RUSH_ITEM_NAMES, sectionAt, type RushItem } from '@cn-trials/shared';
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

/** Top centre: the race clock. */
export function RushClock({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || r.phase !== 'active') return null;
  const left = room.remaining();
  // Final 30 seconds (Phase 03): the clock turns red and a notice drops in under it for a moment
  const notice = left <= 30 && left > 27 && rushHud.final30At > 0 && performance.now() - rushHud.final30At < 3000;
  return (
    <div className={`rush-clock${left <= 30 ? ' late' : ''}${left <= 10 ? ' last' : ''}`} data-testid="rush-clock">
      <small>{left <= 30 ? 'Final seconds' : 'Race'}</small>
      <b className="num" data-testid="timer">{fmt(left)}</b>
      {notice && <span className="rush-final30" data-testid="rush-final30">Final 30 seconds!</span>}
    </div>
  );
}

/** Top right: your race position and checkpoints. */
export function RushTop({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || r.phase !== 'active') return null;
  const order = raceOrder(room);
  const place = order.indexOf(room.id) + 1;
  const cp = Math.max(0, r.rush.cp[room.id] ?? 0);
  return (
    <div className="rush-place" data-testid="rush-place">
      <small>Position</small>
      {place > 0 && <span className="rush-pos num" data-testid="rush-position"><em>{ordinal(place)}</em> / {order.length}</span>}
      {room.self?.status === 'active' && <small className="num" data-testid="rush-checkpoint">Checkpoint {cp} / {r.rush.gates}</small>}
    </div>
  );
}

/** The six power-up icons (one gift-box shape, six symbols; reference pack asset bible). */
export function ItemIcon({ item, size = 34 }: { item: RushItem; size?: number }) {
  const c = { turbo: '#e8364a', float: '#74c0fc', shield: '#63e6be', decoy: '#c98c58', frost: '#a5d8ff', pulse: '#ffd43b' }[item];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className={`rush-icon ${item}`}>
      {item === 'turbo' && <><circle cx="16" cy="16" r="12" fill="#fff" stroke={c} strokeWidth="2" /><path d="M16 4a12 12 0 0 1 0 24M16 4a12 12 0 0 0-8 21M16 4a12 12 0 0 1 9 20" stroke={c} strokeWidth="3.4" fill="none" /></>}
      {item === 'float' && <><circle cx="16" cy="14" r="10" fill={c} fillOpacity="0.35" stroke={c} strokeWidth="2" /><rect x="9" y="24" width="14" height="5" rx="1.5" fill="#8d5a3b" /><circle cx="13" cy="11" r="1.4" fill="#fff" /><circle cx="19" cy="15" r="1.1" fill="#fff" /></>}
      {item === 'shield' && <><circle cx="16" cy="16" r="12" fill={c} fillOpacity="0.25" stroke={c} strokeWidth="2.4" /><path d="M10 12a7 7 0 0 1 6-4" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" /></>}
      {item === 'decoy' && <><circle cx="16" cy="9" r="5" fill={c} /><path d="M8 28l3-12h10l3 12z" fill={c} /><path d="M9 18h14" stroke="#fff" strokeWidth="1.6" strokeDasharray="2 2" /><circle cx="14.3" cy="8.5" r="0.9" fill="#3b2314" /><circle cx="17.7" cy="8.5" r="0.9" fill="#3b2314" /></>}
      {item === 'frost' && <g stroke={c} strokeWidth="2.4" strokeLinecap="round"><path d="M16 3v26M4.7 9.5l22.6 13M4.7 22.5l22.6-13" /><path d="M13 6l3 3 3-3M13 26l3-3 3 3" fill="none" /></g>}
      {item === 'pulse' && <><path d="M16 5c-5 0-8 4-8 10v5l-2 3h20l-2-3v-5c0-6-3-10-8-10z" fill={c} /><circle cx="16" cy="26" r="2.4" fill={c} /><path d="M3 12a14 14 0 0 1 3-6M29 12a14 14 0 0 0-3-6" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round" /></>}
    </svg>
  );
}

/** Bottom right: the power-up held, and the one running. */
export function RushItemBox({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || (r.phase !== 'active' && r.phase !== 'lobby' && r.phase !== 'countdown')) return null;
  const item = rushHud.item;
  const fx = rushHud.fx;
  const running = fx.includes('T') ? 'Turbo' : fx.includes('F') ? 'Floating' : fx.includes('S') ? 'Shield up' : fx.includes('R') ? 'Frost Trail' : '';
  return (
    <div className={`rush-item${item ? ' full' : ''}`} data-testid="rush-powerup" data-item={item ?? ''}>
      <span className="rush-item-box">{item ? <ItemIcon item={item} /> : <span className="rush-slot-box" aria-hidden="true" />}</span>
      <span><b>{item ? RUSH_ITEM_NAMES[item] : running || 'Power-up'}</b><small>{item ? <><kbd>F</kbd> use</> : running ? 'active' : 'drive through a gift box'}</small></span>
    </div>
  );
}

export function RushPanel({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || (r.phase !== 'active' && r.phase !== 'lobby' && r.phase !== 'countdown')) return null;
  const boostShare = rushHud.boostReady ? 1 : 1 - rushHud.boostCd / RUSH.boost.cooldownS;
  return (
    <div className="rush-panel" data-testid="rush-panel">
      <div className="rush-speed"><small>Speed</small><b className="num" data-testid="rush-speed">{rushHud.speedKmh}</b><small>km/h</small></div>
      <div className={`rush-boost${rushHud.boostReady ? ' ready' : ''}${rushHud.boostLeft > 0 ? ' on' : ''}`} data-testid="rush-boost" data-ready={rushHud.boostReady ? '1' : '0'}>
        <span className="rush-dial" style={{ ['--cd' as string]: boostShare.toFixed(3) }}><kbd>Space</kbd></span>
        <span><b>{rushHud.boostLeft > 0 ? 'Boosting' : rushHud.boostReady ? 'Boost ready' : 'Boost'}</b><small>{rushHud.boostReady ? '+15% for 1.2 s' : `${Math.ceil(rushHud.boostCd)} s`}</small></span>
      </div>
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
  // Santa: warn the karts in and just before the zone he is about to charge (reference pack toast)
  const sa = r.rush.santa, zone = sa ? rushTrack.santaZones[sa.z] : undefined;
  const santaNear = !!zone && (sa.st === 'warn' || sa.st === 'charge') && rushHud.s > zone.s0 - RUSH.santa.triggerAheadM && rushHud.s < zone.s1 && room.self?.status === 'active';
  const used = mine.filter((e) => e.kind === 'use' || e.kind === 'shield' || e.kind === 'item').pop();
  return (
    <>
      {localKart.rewindFx > 0 && <div className="rush-rewind-fx" aria-hidden="true" />}
      {r.rush.spin?.includes(room.id) ? <div className="banner rush-note santa" data-testid="rush-santa-hit"><b>Santa got you!</b><span>Rewinding • 5 seconds</span></div>
        : rushHud.flipping ? <div className="banner rush-note fall" data-testid="rush-flip"><b>Flipped!</b><span>Rewinding • 5 seconds</span></div>
        : falling ? <div className="banner rush-note fall" data-testid="rush-fall"><b>Whoops!</b><span>Rewinding • 5 seconds</span></div>
        : localKart.cliffFx > 0 ? <div className="banner rush-note santa-warn" data-testid="rush-cliff"><b>Cliff jump ahead!</b><span>Full speed and straight · Space to boost</span></div>
        : santaNear ? <div className="banner rush-note santa-warn" data-testid="rush-santa-warn"><b>Santa is charging!</b><span>Move to a safe lane</span></div>
        : last?.kind === 'rewind' && now - last.at < 1800 ? <div className="banner rush-note rewind" data-testid="rush-rewind"><b>Rewind</b><span>{last.fallback ? 'Back to your last checkpoint' : 'Back five seconds'} · a moment of protection</span></div>
        : last?.kind === 'finish' ? <div className="banner finished" data-testid="rush-finished"><b>Finished {ordinal(last.place)}</b><span>{last.time.toFixed(2)} s</span></div>
        : last?.kind === 'checkpoint' && now - last.at < 1200 ? <div className="rush-cp-flash" data-testid="rush-cp-flash">Checkpoint {last.cp} / {r.rush.gates}</div>
        : used && now - used.at < 1400 ? <div className="rush-cp-flash item" data-testid="rush-item-flash">{used.kind === 'shield' ? 'Shield blocked it!' : used.kind === 'item' ? `Got ${RUSH_ITEM_NAMES[used.item]}` : RUSH_ITEM_NAMES[used.item]}</div>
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
  return room.rushFeed.filter((e) => now - e.at < 3500 && e.id !== room.id && (e.kind === 'fall' || e.kind === 'finish' || e.kind === 'santa' || e.kind === 'flip')).slice(-3).map((e) => {
    const name = room.players.get(e.id)?.name ?? 'Someone';
    const text = e.kind === 'fall' ? `${name} fell off the course` : e.kind === 'flip' ? `${name} flipped over` : e.kind === 'santa' ? `Santa caught ${name}` : `${name} finished ${ordinal((e as { place: number }).place)}`;
    return { key: `${e.kind}${e.n}`, cls: e.kind === 'finish' ? 'finished' : 'collision', text };
  });
}

const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

/**
 * Race results (Phase 03, owner brief section 10): the winner's card (kart colour, nickname, finish time) and the full
 * leaderboard: rank, nickname, finish time or progress (unfinished karts are ranked by checkpoints, then distance,
 * by the room), gift boxes collected, rewinds and the placement points this stage gave (decision 055 scoring,
 * unchanged). Rows arrive in the room's final order.
 */
export function RushResultsBoard({ room }: { room: TrialRoom }) {
  const rows = room.results;
  if (!rows.length || !rows.some((r) => r.checkpoints !== undefined)) return null;
  const w = rows[0];
  const kart = (id: string) => `#${colorwayById(room.players.get(id)?.colorway)?.coatSecondary ?? 'c92a2a'}`;
  const result = (r: (typeof rows)[number]) => r.status === 'finished' ? fmtTime(r.finishTime) : `${Math.round(r.progress * 100)}% · checkpoint ${r.checkpoints ?? 0}`;
  return (
    <div className="rush-results" data-testid="rush-results">
      <div className={`rush-winner${w.id === room.id ? ' me' : ''}`} data-testid="rush-winner">
        <span className="rush-winner-kart" style={{ background: kart(w.id) }} aria-hidden="true"><i /></span>
        <span className="rush-winner-txt">
          <small>{w.status === 'finished' ? 'Race winner' : 'Leader when time ran out'}</small>
          <b>{w.name}{w.id === room.id && <em> (you)</em>}</b>
          <span className="num">{w.status === 'finished' ? `Finished in ${fmtTime(w.finishTime)}` : result(w)}</span>
        </span>
        <span className="rush-winner-place">1<sup>st</sup></span>
      </div>
      <table className="board rush-board" data-testid="rush-board">
        <thead><tr><th /><th>Driver</th><th>Time / progress</th><th className="r">Gifts</th><th className="r">Rewinds</th><th className="r">Points</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.id === room.id ? 'me' : ''} data-testid="rush-row">
              <td className="place">{r.place}</td>
              <td className="name"><i className="rush-dotc" style={{ background: kart(r.id) }} />{r.name}{r.bot && <span className="tag bot">bot</span>}</td>
              <td className="num">{result(r)}</td>
              <td className="r num">{r.gifts ?? 0}</td>
              <td className="r num">{r.rewinds ?? 0}</td>
              <td className={`r gain${r.points ? '' : ' zero'}`}>+{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
