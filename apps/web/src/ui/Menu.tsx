// Out-of-game screens and shared panels. Stage 01 refinement redesign (24 Nov 2026): visual reference
// docs/ui/STAGE_01_UI_MOCKUP.html, which uses the same stylesheet (styles.css).
import { useState, type ReactNode } from 'react';
import { AGAWAN_ENABLED, AGAWAN_STAGE_ID, DEFAULT_STAGE_ID, RUSH_STAGE_ID, STARTABLE_STAGES, stageNumber } from '@cn-trials/shared';
import { IconArrowRight, IconCode, IconGear, IconInfo, IconUser, IconUsers } from './icons.tsx';
import { applyGraphicsSetting } from '../game/qualityStore.ts';
import { updateSettings, useSettings, type GraphicsSetting } from './settings.ts';
import { applyVolume, setMuted } from '../game/audio.ts';

/** The CN TRIAL wordmark (decision 037: no eye logo; a heavy condensed display face, slanted, with a red slash). */
export function Brand({ small = false }: { small?: boolean }) {
  return (
    <div className={`brand${small ? ' small' : ''}`} aria-label="CN TRIAL">
      <span className="brand-word">CN TRIAL</span>
      <span className="brand-slash" aria-hidden="true">//</span>
    </div>
  );
}

export function Modal({ title, onClose, children, wide = false, testid }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; testid?: string }) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} data-testid={testid}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <section className={`card modal${wide ? ' wide' : ''}`}>
        <header className="card-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close" autoFocus>✕</button></header>
        {children}
      </section>
    </div>
  );
}

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const s = useSettings();
  const setGraphics = (g: GraphicsSetting) => { updateSettings({ graphics: g }); applyGraphicsSetting(g); };
  return (
    <Modal title="Settings" onClose={onClose} testid="settings">
      <div className="form">
        <label>Graphics
          <select value={s.graphics} onChange={(e) => setGraphics(e.target.value as GraphicsSetting)} data-testid="graphics">
            <option value="auto">Auto (High, lowers itself if the game stutters)</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label>Mouse sensitivity <output>{s.sensitivity.toFixed(1)}×</output>
          <input type="range" min={0.3} max={2.5} step={0.1} value={s.sensitivity} onChange={(e) => updateSettings({ sensitivity: Number(e.target.value) })} />
        </label>
        <label className="check"><input type="checkbox" checked={s.invertY} onChange={(e) => updateSettings({ invertY: e.target.checked })} /> Invert vertical look</label>
        <label>Interface size
          <select value={s.hudScale} onChange={(e) => updateSettings({ hudScale: Number(e.target.value) })}>
            <option value={1}>Normal</option><option value={1.25}>Large</option><option value={1.5}>Extra large</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={s.edgeFlash} onChange={(e) => updateSettings({ edgeFlash: e.target.checked })} /> Red screen-edge pulse on red light</label>
        <label className="check"><input type="checkbox" checked={!s.muted} onChange={(e) => setMuted(!e.target.checked)} data-testid="sound-on" /> Sound on <span className="muted">(<kbd>M</kbd> in a game)</span></label>
        <label>Volume <output>{Math.round(s.volume * 100)} %</output>
          <input type="range" min={0} max={1} step={0.05} value={s.volume} disabled={s.muted} onChange={(e) => { updateSettings({ volume: Number(e.target.value) }); applyVolume(); }} data-testid="volume" />
        </label>
        <p className="muted">Signals always show a word as well as a colour, and each one also has its own sound, so the game works with the sound off.</p>
      </div>
    </Modal>
  );
}

/**
 * Stages on the main menu, in the official order (decision 060): 01 Red Light, Green Light, 02 Agawan Base, 03 Christmas
 * Rush. The Hunt (Stage 03 until decision 060) is no longer offered.
 * Agawan Base shows as "Coming soon" and cannot be picked until it is built and switched on (AGAWAN_ENABLED).
 */
type Tip = { summary: string[]; keys: [ReactNode, string][] };

/**
 * How to play, one tooltip per stage card (owner, 17 Dec 2026: "a summary that even a 12 year old can understand" plus
 * every control of that stage; the How to play button is gone). Keep these in step with the stage controls.
 */
const TIPS: Record<string, Tip> = {
  [DEFAULT_STAGE_ID]: {
    summary: [
      'Race to the finish line at the far end of the yard.',
      'Walk on GREEN. Stop dead on RED: The Watcher turns around, and anyone still moving gets frozen in ice for a moment.',
      'Dodge the barriers, sweepers and hammers on the way. Finish first for the most points.',
    ],
    keys: [
      [<><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows</>, 'Move'],
      ['Mouse (click the game first)', 'Look around'],
      [<kbd>Space</kbd>, 'Jump (lobby, just for fun)'],
      [<kbd>E</kbd>, 'Dive (lobby, just for fun)'],
      [<kbd>R</kbd>, 'Respawn (lobby)'],
      [<kbd>P</kbd>, 'Pause (host only)'],
      [<kbd>M</kbd>, 'Sound on or off'],
      [<kbd>Esc</kbd>, 'Free the mouse'],
    ],
  },
  [AGAWAN_STAGE_ID]: {
    summary: [
      'Teams battle for bases. Your team is the colour of your suit.',
      'Stand in a rival base to take it over (more teammates take it faster). Hit rivals to knock off their hearts: lose all 3 and you are caught.',
      'Caught players wait in jail until a teammate frees them. Hold the most bases when the whistle blows to win.',
    ],
    keys: [
      [<><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows</>, 'Move'],
      ['Mouse (click the game first)', 'Look around'],
      [<><kbd>Space</kbd> or <kbd>Shift</kbd></>, 'Speed boost (1.2 s burst, ready again after 8 s)'],
      [<>Tap <kbd>E</kbd></>, 'Hit a rival'],
      [<>Hold <kbd>E</kbd></>, 'Free a teammate at the jail fence'],
      [<>Hold <kbd>Tab</kbd></>, 'Team status'],
      [<kbd>R</kbd>, 'Respawn (lobby)'],
      [<kbd>P</kbd>, 'Pause (host only)'],
      [<kbd>M</kbd>, 'Sound on or off'],
      [<kbd>Esc</kbd>, 'Free the mouse'],
    ],
  },
  [RUSH_STAGE_ID]: {
    summary: [
      'A Christmas kart race! Drive around the candy track and cross the finish line first.',
      'Drive through gift boxes to grab power-ups, and boost on the straights.',
      "Watch out for Santa's sleigh and the candy traps. Fall off or flip over and you jump back a few seconds.",
    ],
    keys: [
      [<><kbd>W</kbd> or <kbd>↑</kbd></>, 'Gas'],
      [<><kbd>S</kbd> or <kbd>↓</kbd></>, 'Brake and reverse'],
      [<><kbd>A</kbd><kbd>D</kbd> or <kbd>←</kbd><kbd>→</kbd></>, 'Steer'],
      [<><kbd>Space</kbd> or <kbd>Shift</kbd></>, 'Speed boost (1.2 s burst, ready again after 8 s)'],
      [<kbd>F</kbd>, 'Use your power-up'],
      [<><kbd>P</kbd> or <kbd>Esc</kbd></>, 'Pause (host only)'],
      [<kbd>M</kbd>, 'Sound on or off'],
    ],
  },
};

/** The how-to-play tooltip in a stage card's top-right corner: shows on hover or keyboard focus. */
function StageTip({ no, name, tip }: { no: string; name: string; tip: Tip }) {
  const id = `stage-tip-${no}`;
  return (
    <span className="stage-tip" data-testid={id}>
      <button type="button" className="stage-tip-btn" aria-label={`How to play ${name}`} aria-describedby={id + '-pop'}><IconInfo size={18} /></button>
      <span className="stage-tip-pop" role="tooltip" id={id + '-pop'}>
        <b className="stage-tip-title">How to play · {name}</b>
        {tip.summary.map((t, i) => <span key={i} className="stage-tip-line">{t}</span>)}
        <span className="stage-tip-keys">{tip.keys.map(([k, what], i) => <span key={i} className="stage-tip-row"><span className="k">{k}</span><span>{what}</span></span>)}</span>
      </span>
    </span>
  );
}

const STAGE_PICKS = [
  { id: DEFAULT_STAGE_ID, name: 'Red Light, Green Light', sub: '' },
  { id: AGAWAN_STAGE_ID, name: 'Agawan Base', sub: AGAWAN_ENABLED ? '' : 'Coming soon' },
  { id: RUSH_STAGE_ID, name: 'Jingle Rush', sub: '' },
].map((p) => ({ ...p, no: String(stageNumber(p.id)).padStart(2, '0'), enabled: STARTABLE_STAGES.includes(p.id) }));

/** Where the match starts. The host's pick is used. Owner's menu design (25 Nov 2026): three stage cards. */
function StagePicker({ value }: { value: string }) {
  return (
    <div className="stage-pick-wrap">
    <span className="menu-label" id="stage-pick-label">Select stage</span>
    <div className="stage-picker" role="radiogroup" aria-labelledby="stage-pick-label" data-testid="stage-picker">
      {STAGE_PICKS.map((p) => (
        <div key={p.id} className="stage-card">
        <button type="button" role="radio" aria-checked={p.id === value} aria-disabled={!p.enabled} className={`stage-opt${p.enabled ? '' : ' soon'}`}
          onClick={() => { if (p.enabled) updateSettings({ startStage: p.id }); }} title={p.enabled ? undefined : 'Coming soon'} data-testid={`stage-pick-${p.no}`}>
          <b>Stage {p.no}</b><span className="stage-name">{p.name.split(', ').map((w, i, all) => <span key={i}>{w}{i < all.length - 1 ? ',' : ''}<br hidden={i === all.length - 1} /></span>)}</span>{p.sub && <small>{p.sub}</small>}
        </button>
        {TIPS[p.id] && <StageTip no={p.no} name={p.name} tip={TIPS[p.id]} />}
        </div>
      ))}
    </div>
    </div>
  );
}

export function MainMenu({ initialName, inviteCode, busy, error, onJoin }: {
  initialName: string; inviteCode: string | null; busy: boolean; error: string;
  onJoin: (name: string, code: string | null) => void;
}) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(inviteCode ?? '');
  const [panel, setPanel] = useState<'none' | 'join' | 'settings'>('none');
  const nameOk = name.trim().length > 0;
  const s = useSettings();
  const pick = STAGE_PICKS.find((x) => x.id === s.startStage && x.enabled) ?? STAGE_PICKS[0];
  return (
    <main className="menu" data-testid="menu">
      <div className="menu-art" aria-hidden="true" data-stage={pick.id} data-testid="menu-art">
        {STAGE_PICKS.map((p) => <i key={p.id} className={`menu-shot${p.id === pick.id ? ' on' : ''}`} data-shot={`STG${p.no}`} />)}
      </div>
      <section className="menu-col">
        <div className="menu-title">
          <Brand />
        </div>
        <StagePicker value={pick.id} />
        <label className="name-field"><span className="menu-label">Your nickname</span>
          <span className="field-box"><IconUser size={22} />
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Guest nickname" maxLength={16} autoFocus={!inviteCode} data-testid="nickname" /></span>
        </label>
        {inviteCode && <p className="notice invite" data-testid="invite-notice"><IconUsers size={24} /><span>You were invited to room <b>{inviteCode.toUpperCase()}</b>.</span></p>}
        <div className="menu-actions">
          {inviteCode ? (
            <button className="btn red big wide" disabled={!nameOk || busy} onClick={() => onJoin(name.trim(), inviteCode)} data-testid="join-invite">
              <span>Join room {inviteCode.toUpperCase()}</span><IconArrowRight size={26} /></button>
          ) : (
            <button className="btn red big wide" disabled={!nameOk || busy} onClick={() => onJoin(name.trim(), null)} data-testid="create-room">
              <span>Create private room</span><IconArrowRight size={26} /></button>
          )}
          {/* Owner (17 Dec 2026): no How to play button; Join with a code is full width and turns into the code field + Join. */}
          {panel === 'join' ? (
            <form className="join-row" data-testid="join-row" onSubmit={(e) => { e.preventDefault(); if (nameOk && code.trim()) onJoin(name.trim(), code.trim().toLowerCase()); }}>
              <span className="field-box"><IconCode size={22} />
                <input value={code} onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 32))} placeholder="Room code" aria-label="Room code" data-testid="room-code" autoFocus
                  onKeyDown={(e) => { if (e.key === 'Escape') setPanel('none'); }} /></span>
              <button className="btn red" disabled={!nameOk || !code.trim() || busy} data-testid="join-code"><span>Join</span><IconArrowRight size={24} /></button>
            </form>
          ) : (
            <button className="btn outline wide" onClick={() => setPanel('join')} data-testid="join-toggle"><IconCode size={22} />Join with a code</button>
          )}
          <span className="menu-divider" aria-hidden="true" />
          <button className="btn settings-link" onClick={() => setPanel('settings')}><IconGear size={26} />Settings</button>
        </div>
        {busy && <p className="muted" role="status">Connecting…</p>}
        {error && <p className="error" role="alert" data-testid="menu-error">{error}</p>}
      </section>
      {panel === 'settings' && <SettingsPanel onClose={() => setPanel('none')} />}
    </main>
  );
}
