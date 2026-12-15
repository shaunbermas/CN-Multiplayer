// Stage 03 · JINGLE RUSH interface. Decision 069 (owner, 15 Dec 2026 7:03 PM: "put the placement of the player on the
// lower left ... The player name on the upper left and timer on the middle. Then keep the buttons on the upper right.
// The rest can be removed except the lower middle guide and title and room of the game"):
//   top left       your name on a badge in your kart's colours (RushNameCard)
//   top centre     race clock (RushClock)
//   top right      the buttons (GameHud)
//   bottom left    your placement, big (3rd / 30), with the power-up you hold and a thin boost bar (RushPlaceCard)
//   bottom centre  the key guide, the stage title and the room (GameHud)
//   centre         Santa's warning, ice, fall, rewind and power-up notices (moments, not panels)
// The old position panel, speed and boost panel, course progress strip and power-up box are gone.
// Driven by the room's public race state (round.rush), the race feed and your own kart (rushHud).
import { RUSH, RUSH_ITEM_NAMES, type RushItem } from '@cn-trials/shared';
import type { TrialRoom } from '../net.ts';
import { rushHud } from '../stages/rush/RushController.tsx';
import { localKart, rushTrack } from '../stages/rush/rushClient.ts';
import { kartColours } from '../stages/rush/KartFleet.tsx';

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

/** Top left (decision 069): your name on a badge in your kart's colours. */
export function RushNameCard({ room }: { room: TrialRoom }) {
  const me = room.self;
  if (!me) return null;
  const c = kartColours(me.colorway);
  return (
    <div className="rush-name" data-testid="rush-name">
      <span className="rush-face" style={{ background: `radial-gradient(circle at 35% 30%, #fff8 0 18%, transparent 19%), ${c.body}`, borderColor: c.accent }} aria-hidden="true">
        {me.name.slice(0, 1).toUpperCase()}
      </span>
      <b>{me.name}</b>
    </div>
  );
}

/** Bottom left (decision 069): your placement, big, like an arcade kart racer; the power-up held and the boost. */
export function RushPlaceCard({ room }: { room: TrialRoom }) {
  const r = room.round;
  if (!r.rush || r.phase !== 'active') return null;
  const order = raceOrder(room);
  const place = order.indexOf(room.id) + 1;
  const item = rushHud.item;
  const boostShare = rushHud.boostReady ? 1 : 1 - rushHud.boostCd / RUSH.boost.cooldownS;
  return (
    <div className={`rush-place p${Math.min(place, 4)}`} data-testid="rush-place">
      <span className="rush-pos num" data-testid="rush-position">
        <em>{place > 0 ? place : '–'}</em><sup>{place > 0 ? ordinal(place).replace(/^\d+/, '') : ''}</sup><small>/ {order.length}</small>
      </span>
      <span className={`rush-slot${item ? ' full' : ''}`} data-testid="rush-powerup" data-item={item ?? ''} title={item ? `${RUSH_ITEM_NAMES[item]} (F)` : 'Drive through a gift box'}>
        {item ? <ItemIcon item={item} size={30} /> : <span className="rush-slot-box" aria-hidden="true" />}
        {item && <kbd>F</kbd>}
      </span>
      <span className={`rush-boostbar${rushHud.boostReady ? ' ready' : ''}${rushHud.boostLeft > 0 ? ' on' : ''}`} data-testid="rush-boost" data-ready={rushHud.boostReady ? '1' : '0'} aria-label="Boost">
        <i style={{ width: `${(boostShare * 100).toFixed(1)}%` }} />
      </span>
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
        : r.rush.sunk?.includes(room.id) || localKart.sinkT >= 0 ? <div className="banner rush-note frozen" data-testid="rush-sunk"><b>Through the ice!</b><span>Frozen solid · thawing out in {Math.max(1, Math.ceil(RUSH.thinIce.sinkS + RUSH.thinIce.frozenS - Math.max(0, localKart.sinkT)))}</span></div>
        : rushHud.flipping ? <div className="banner rush-note fall" data-testid="rush-flip"><b>Flipped!</b><span>Rewinding • 5 seconds</span></div>
        : falling ? <div className="banner rush-note fall" data-testid="rush-fall"><b>Whoops!</b><span>Rewinding • 5 seconds</span></div>
        : localKart.cliffFx > 0 ? <div className="banner rush-note santa-warn" data-testid="rush-cliff"><b>Cliff jump ahead!</b><span>Full speed and straight · Space to boost</span></div>
        : rushHud.iceAhead === 2 ? <div className="banner rush-note santa-warn" data-testid="rush-ice-open"><b>Open water ahead!</b><span>Keep to the snow</span></div>
        : rushHud.iceAhead === 1 ? <div className="banner rush-note santa-warn" data-testid="rush-ice-cracking"><b>The ice is cracking!</b><span>Someone is on it · go round</span></div>
        : rushHud.iceAhead === 3 ? <div className="banner rush-note" data-testid="rush-ice-run"><b>Keep going!</b><span>The ice is falling in behind you</span></div>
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
  return room.rushFeed.filter((e) => now - e.at < 3500 && e.id !== room.id && (e.kind === 'fall' || e.kind === 'finish' || e.kind === 'santa' || e.kind === 'flip' || e.kind === 'sink')).slice(-3).map((e) => {
    const name = room.players.get(e.id)?.name ?? 'Someone';
    const text = e.kind === 'fall' ? `${name} fell off the course` : e.kind === 'flip' ? `${name} flipped over` : e.kind === 'sink' ? `${name} fell through the ice` : e.kind === 'santa' ? `Santa caught ${name}` : `${name} finished ${ordinal((e as { place: number }).place)}`;
    return { key: `${e.kind}${e.n}`, cls: e.kind === 'finish' ? 'finished' : 'collision', text };
  });
}
