// In-game interface driven by the live room state (no demo values). Stage 01 refinement redesign (24 Nov 2026):
// visual reference docs/ui/STAGE_01_UI_MOCKUP.html (same stylesheet). Screens: lobby (ready / start, add random
// players, player count) · briefing and next-stage intro · countdown · HUD (stage of match, your points, GO / STOP
// banner, timer) · frozen / finished / knocked-down banners · feed · spectator · stage results with points
// and overall standings · final winner and leaderboard.
import { useEffect, useState } from 'react';
import { AGAWAN_STAGE_ID, BOT_LIMITS, DEFAULT_STAGE_ID, MATCH, MAX_PLAYERS, OFFICIAL_ORDER, ROUND, STARTABLE_STAGES, colorwayById, getStage, matchOrder, stageNumber, type Standing, type TeamSlot } from '@cn-trials/shared';
import type { TrialRoom } from '../net.ts';
import { inviteLink } from '../net.ts';
import { hud } from '../game/hudStore.ts';
import { signalView } from '../game/roundClock.ts';
import { freezeView } from '../game/freeze.ts';
import { stageLoading } from '../game/qualityStore.ts';
import { activeStage } from '../game/stage.ts';
import { STAGE_SCENES } from '../stages/registry.ts';
import { Brand, Modal, SettingsPanel } from './Menu.tsx';
import { HowToBody, STAGE_TIPS, barKeys } from './howto.tsx';
import { useSettings } from './settings.ts';
import { settings, updateSettings } from './settings.ts';
import { IconBars, IconBook, IconFlag, IconGear, IconHome, IconMouse, IconPause, IconPin, IconPlay, IconRestart, IconRestartCcw, IconVolume, IconVolumeOff } from './icons.tsx';
import { setMuted } from '../game/audio.ts';
import { HuntBriefingRole, HuntPanel, HuntRoleChip, HuntTop, captureText } from './HuntHud.tsx';
import { RushClock, RushNameCard, RushNotices, RushPlaceCard, rushFeedLines } from './RushHud.tsx';
import { AgawanBoost, AgawanPanel, AgawanResultsBoard, AgawanTeamChip, AgawanTeamStatus, AgawanTop, TeamChampionshipBoard, teamName } from './AgawanHud.tsx';
import { TeamLobby, teamsVisible } from './TeamLobby.tsx';
import { WinnerCeremony } from './WinnerCeremony.tsx';

// Decision 037: no time-left bar, no "get ready" warning and no hint text: knowing when red comes is part of the
// challenge. Owner's HUD design (25 Nov 2026): the signal reads GO or STOP, with no lens icon.
const SIGNAL_UI = {
  green: { word: 'GO', cls: 'go' },
  warning: { word: 'GO', cls: 'go' },
  red: { word: 'STOP', cls: 'stop' },
} as const;

const pad2 = (n: number) => String(n).padStart(2, '0');
const coat = (id: string | undefined) => colorwayById(id);
// Decision 045: a stage keeps its own number everywhere (The Hunt is always Stage 03), whatever its place in the match.
// "/ 03" counts the official stages; "2 of 2" counts the stages in this match.
const ALL_STAGES = pad2(OFFICIAL_ORDER.length);
/** Registry id of the stage at 1-based match position n (the client knows the same order as the server). */
const stageAt = (total: number, n: number) => matchOrder(total)[n - 1] ?? DEFAULT_STAGE_ID;
const stageNoAt = (total: number, n: number) => pad2(stageNumber(stageAt(total, n)));
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const fmtClock = (t: number) => { const c = Math.ceil(Math.max(0, t)); return `${pad2(Math.floor(c / 60))}:${pad2(c % 60)}`; };

/** The stage this player wants the match to start at: ?startStage=… (tests), else the main-menu pick. */
function pickedStage(): string {
  const q = new URLSearchParams(location.search).get('startStage');
  return getStage(q ?? settings.startStage).id;
}

function startOptions(lobbyStage?: string) {
  // Obstacles are always on (decision 031). Test hooks: ?testSeed=…&testRound=…&testBriefing=…&testStages=…&obstacles=0
  // (the server honours these only in test mode).
  const q = new URLSearchParams(location.search);
  const test: Record<string, unknown> = q.get('obstacles') === '0' ? { obstacles: false } : {};
  // The stage picked on the main menu (decision 042). ?startStage=… overrides it (tests).
  // Decision 047: the lobby already shows the host's pick, so the match starts where everyone practised.
  test.startStage = q.get('startStage') ?? lobbyStage ?? settings.startStage;
  if (q.get('testStages')) test.stages = Number(q.get('testStages'));
  if (q.get('testResults')) test.resultsS = Number(q.get('testResults'));
  if (q.get('testFinalResults')) test.finalResultsS = Number(q.get('testFinalResults'));
  if (q.get('testAutoNext') === '1') test.autoNext = true;
  if (!q.get('testSeed')) return test;
  return { ...test, seed: Number(q.get('testSeed')), roundS: Number(q.get('testRound') ?? 30), briefingS: Number(q.get('testBriefing') ?? 2) };
}

function useTick(ms: number) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

function Swatch({ colorway }: { colorway: string | undefined }) {
  const c = coat(colorway);
  return <span className="swatch" style={{ background: `#${c?.coatSecondary ?? '445'}`, borderColor: `#${c?.identifierAccent ?? 'ccc'}` }} aria-hidden="true" />;
}

function Lobby({ room }: { room: TrialRoom }) {
  const r = room.round;
  const players = [...room.players.values()].sort((a, b) => a.spawn - b.spawn);
  const me = room.self;
  const bots = players.filter((p) => p.bot).length;
  const humans = players.length - bots;
  const ready = players.filter((p) => p.ready).length;
  const free = MAX_PLAYERS - players.length;
  const [copied, setCopied] = useState('');
  const link = inviteLink(room.room);
  const lobbyStage = getStage(r.stage || DEFAULT_STAGE_ID).id;
  // Decision 047 (owner, 26 Nov 2026): the lobby is the stage the host picked on the main menu, not always Stage 01.
  const isHost = room.isHost;
  // Decision 050: between two stages of a match the lobby is the next stage's; the stage order is fixed.
  const between = !!r.match?.between;
  const nextLabel = `Stage ${pad2(getStage(lobbyStage).number)} · ${getStage(lobbyStage).name}`;
  useEffect(() => {
    if (!isHost || r.phase !== 'lobby' || between) return;
    const want = pickedStage();
    if (STARTABLE_STAGES.includes(want) && want !== lobbyStage) room.setLobbyStage(want);
  }, [isHost, r.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickStage = (id: string) => { updateSettings({ startStage: id }); room.setLobbyStage(id); };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); } catch { setCopied('select'); }
    setTimeout(() => setCopied(''), 2500);
  };
  return (
    <section className="card lobby" data-testid="lobby" aria-label="Private room lobby">
      <div className="lobby-roster">
        <header className="card-head"><span className="card-title">Contestants</span><span className="eyebrow" style={{ marginLeft: 'auto' }}>Colours are dealt at random</span></header>
        <ol className="slots30 lobby-slots" aria-label={`${players.length} of ${MAX_PLAYERS} players`}>
          {Array.from({ length: MAX_PLAYERS }, (_, i) => {
            const p = players.find((x) => x.spawn === i + 1);
            const c = coat(p?.colorway);
            const host = p?.id === r.host;
            const meta = !p ? '' : host ? 'Host' : p.bot ? 'Bot' : p.ready ? 'Ready' : '';
            return (
              <li key={i} className={`slot${p ? ' taken' : ' empty'}${p?.id === room.id ? ' me' : ''}${p?.ready ? ' ready' : ''}${host ? ' host' : ''}`}
                title={p ? `${p.name}${p.bot ? ' (bot)' : ''} · ${c?.displayName ?? ''}` : 'Open slot'} data-bot={p?.bot ? '1' : undefined}>
                <i className="coat" style={p ? { background: `#${c?.coatSecondary ?? '445'}`, boxShadow: `inset -2px 0 0 #${c?.identifierAccent ?? 'ccc'}` } : undefined} />
                <span className="slot-name">{p ? p.name : 'Open'}</span>
                <span className="slot-meta">{meta}</span>
                <span className="slot-n">{pad2(i + 1)}</span>
              </li>
            );
          })}
        </ol>
        {/* Decision 048: team setup shows only in an Agawan Base lobby; Stage 01 and The Hunt have no teams. */}
        {teamsVisible() && lobbyStage === AGAWAN_STAGE_ID && <TeamLobby room={room} />}
      </div>
      <aside className="lobby-side">
        <div className="invite">
          <span className="eyebrow">Invite code</span>
          <code className="code" data-testid="room-code-display">{room.room.toUpperCase()}</code>
          <div className="invite-row">
            <button className="btn" onClick={() => copy(link, 'link')} data-testid="copy-link">Copy link</button>
            <button className="btn" onClick={() => copy(room.room.toUpperCase(), 'code')}>Copy code</button>
          </div>
          <span className="muted small" aria-live="polite">{copied === 'select' ? `Copy this link: ${link}` : copied ? `${copied === 'link' ? 'Invite link' : 'Code'} copied` : 'Friends open the link, pick a nickname and join.'}</span>
        </div>
        {between ? (
          <div className="lobby-next" data-testid="lobby-next">
            <span className="eyebrow">Next up · stage {r.match.stage} of {r.match.total}</span>
            <b>{nextLabel}</b>
          </div>
        ) : (
        <div className="lobby-stage" data-testid="lobby-stage">
          <span className="eyebrow">{isHost ? 'Start at' : 'Starting at'}</span>
          <div className="lobby-stage-row" role="radiogroup" aria-label="Stage the match starts at">
            {STARTABLE_STAGES.map((id) => {
              const st = getStage(id);
              return (
                <button key={id} role="radio" aria-checked={id === lobbyStage} disabled={!isHost && id !== lobbyStage}
                  className={`lobby-stage-pick${id === lobbyStage ? ' on' : ''}`} data-testid={`lobby-stage-${pad2(st.number)}`}
                  onClick={() => { if (isHost && id !== lobbyStage) pickStage(id); }}>
                  <small>Stage {pad2(st.number)}</small><b>{st.name}</b>
                </button>
              );
            })}
          </div>
        </div>
        )}
        <div>
          <span className="eyebrow">Players</span>
          <div className="count-big num" data-testid="players">{players.length}<small>/ {MAX_PLAYERS}</small></div>
          <div className="count-split"><span><b data-testid="humans">{humans}</b> {humans === 1 ? 'person' : 'people'}</span><span><b data-testid="bots">{bots}</b> random</span><span><b>{ready}</b> ready</span></div>
        </div>
        <div className="lobby-actions">
          {room.isHost
            ? <button className="btn go big wide" data-testid="start" onClick={() => room.start(startOptions(lobbyStage))}>{between ? `Start stage ${pad2(getStage(lobbyStage).number)}` : 'Start game'}</button>
            : <button className={`btn big wide${me?.ready ? ' on' : ''}`} onClick={() => room.setReady(!me?.ready)} data-testid="ready" aria-pressed={!!me?.ready}>{me?.ready ? '✓ Ready' : 'Ready'}</button>}
          {room.isHost && (
            <>
              {/* Final pass (16 Dec 2026): a full room says so once, instead of a "+0" button beside a greyed "Room is full". */}
              <button className="btn wide" disabled={free <= 0} onClick={() => room.addBots()} data-testid="add-bots">
                {free > 0 ? <>Add random players <span className="k">+{Math.min(BOT_LIMITS.addStep, free)}</span></> : `Room is full · ${MAX_PLAYERS} players`}
              </button>
              {(free > 0 || bots > 0) && <div className="bot-tools">
                <div className="row">
                  {free > 0 && <button className="btn ghost" onClick={() => room.fillBots()} data-testid="fill-bots">Fill all {free} free slots</button>}
                  {bots > 0 && <button className="btn ghost" onClick={() => room.clearBots()} data-testid="clear-bots">Remove random players</button>}
                </div>
              </div>}
            </>
          )}
        </div>
        {me && <div className="my-contestant" data-testid="my-contestant" title="Colours are dealt at random and kept if you rejoin; nobody in the room shares yours">
          <Swatch colorway={me.colorway} />You are <b>{coat(me.colorway)?.displayName ?? 'a contestant'}</b></div>}
        <p className="lobby-hint">{between
          ? (room.isHost ? `Set up ${getStage(lobbyStage).name} and start when everyone is ready. Points so far are kept.` : `Get ready for ${getStage(lobbyStage).name}. The host starts the stage. Walk around to practise.`)
          : room.isHost
          ? `${lobbyStage !== DEFAULT_STAGE_ID ? `The match starts at Stage ${pad2(getStage(lobbyStage).number)} · ${getStage(lobbyStage).name}. ` : `${MATCH.stages} stages, starting with Red Light. `}Points add up across stages. Walk around this stage to practise.`
          : 'Waiting for the host to start. Walk around this stage to practise.'}</p>
      </aside>
    </section>
  );
}

/** A centred confirm pop-up (owner, 25 Nov 2026: restart asks in a pop-up, not a small inline prompt). */
function Confirm({ title, text, yes, onYes, onNo, testid, yesId, noId }: {
  title: string; text: string; yes: string; onYes: () => void; onNo: () => void; testid: string; yesId: string; noId: string;
}) {
  return (
    <div className="modal-backdrop" role="alertdialog" aria-modal="true" aria-label={title} data-testid={testid} onKeyDown={(e) => { if (e.key === 'Escape') onNo(); }}>
      <section className="glass-card confirm">
        <h2>{title}</h2>
        <p>{text}</p>
        <div className="confirm-row">
          <button className="pause-btn" onClick={onNo} data-testid={noId} autoFocus>Cancel</button>
          <button className="pause-btn danger" onClick={onYes} data-testid={yesId}>{yes}</button>
        </div>
      </section>
    </div>
  );
}

/**
 * Pause panel (owner's HUD design, 25 Nov 2026): Resume, Restart stage, Main menu. The host's pause freezes the whole
 * room for everyone; anyone else gets the same menu while the game keeps running.
 */
function PausePanel({ room, onResume, onRestart, onMenu, onHowTo }: { room: TrialRoom; onResume: () => void; onRestart: () => void; onMenu: () => void; onHowTo?: () => void }) {
  const paused = !!room.round.paused;
  const host = room.isHost;
  return (
    <section className="glass-card pause-panel" data-testid="pause-menu" aria-label="Paused">
      <h2>Paused</h2>
      {!host && <p className="pause-note">{paused ? 'The host paused the game.' : 'Only the host can pause. The game keeps running.'}</p>}
      {(host || !paused) && <button className="pause-btn" onClick={onResume} data-testid="resume" autoFocus><IconPlay size={24} /><span>Resume</span></button>}
      {onHowTo && <button className="pause-btn" onClick={onHowTo} data-testid="pause-howto"><IconBook size={26} /><span>How to play</span></button>}
      {host && <button className="pause-btn" onClick={onRestart} data-testid="pause-restart"><IconRestartCcw size={26} /><span>Restart stage</span></button>}
      <button className="pause-btn" onClick={onMenu} data-testid="main-menu"><IconHome size={26} /><span>Main menu</span></button>
    </section>
  );
}

/** First finisher of the current round (server finish times), if any. */
function firstFinisherId(room: TrialRoom): string | null {
  let best: string | null = null, t = Infinity;
  for (const p of room.players.values()) if (p.status === 'finished' && p.finishTime >= 0 && p.finishTime < t) { t = p.finishTime; best = p.id; }
  return best;
}

export function GameHud({ room, stageError, onLeave }: { room: TrialRoom; stageError: string; onLeave: () => void }) {
  useTick(100);
  const s = useSettings();
  const [overlay, setOverlay] = useState<'none' | 'settings' | 'howto'>('none');
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirm, setConfirm] = useState<'none' | 'restart' | 'leave'>('none');
  const stage = activeStage(room).def;
  const scene = STAGE_SCENES[stage.id] ?? Object.values(STAGE_SCENES)[0];
  const assets = scene.assets as { environment?: string; watcher?: string; problems: string[] };
  // Also while the stage's shaders compile (the canvas holds its frame until then: no freeze at the start).
  const loading = assets.environment !== 'ready' || assets.watcher !== 'ready' || stageLoading(stage.id);
  const r = room.round;
  const m = r.match;
  const me = room.self;
  const sig = signalView(room);
  const remaining = room.remaining();
  const players = [...room.players.values()];
  const inRound = players.filter((p) => p.status !== 'waiting');
  const fz = freezeView(room);
  const finished = inRound.filter((p) => p.status === 'finished').length;
  const now = Date.now();
  const recentSpot = room.events.find((e) => e.kind === 'spotted' && e.id === room.id && now - e.at < 3000);
  const recentFinish = room.events.find((e) => e.kind === 'finished' && e.id === room.id && now - e.at < 3500);
  // Agawan Base has its own feed (tags, rescues, raids); bump toasts there would only be noise.
  const feed = room.events.filter((e) => now - e.at < 3500 && e.id !== room.id && (e.kind === 'hazard' || e.other !== room.id) && !(room.round.agawan && e.kind === 'collision')).slice(-3);
  const myStanding = room.standings.find((x) => x.id === room.id);
  const inMatch = r.phase !== 'lobby' && m.stage > 0;
  const stageNo = `STAGE ${pad2(stage.number)}`;
  const closing = r.phase === 'active' && finished > 0;
  const iWonStage = recentFinish && firstFinisherId(room) === room.id;
  const isHunt = stage.rules === 'hide_and_hunt';
  const isAgawan = stage.rules === 'agawan_base';
  const isRush = stage.rules === 'kart_race';
  // Christmas Rush has no Watcher, so no GO / STOP signal panel.
  const ui = r.phase === 'active' && sig.signal !== 'none' && !isRush ? SIGNAL_UI[sig.signal] : null;
  /** Stages without Stage 01's walking finish line (The Hunt, Agawan Base; Christmas Rush has its own progress strip). */
  const noCourse = isHunt || isAgawan || isRush;
  const tips = STAGE_TIPS[stage.id];
  const recentCaught = room.events.find((e) => e.kind === 'captured' && e.id === room.id && now - e.at < 3000);
  const playing = r.phase === 'briefing' || r.phase === 'countdown' || r.phase === 'active';
  const paused = !!r.paused;
  // The host's pause menu is the room's pause: opening it pauses everyone, Resume carries on.
  const openMenu = () => { setMenuOpen(true); if (room.isHost && playing && !paused) room.pause(true); };
  const resume = () => { setMenuOpen(false); if (room.isHost && paused) room.pause(false); };
  useEffect(() => { if (!playing) setMenuOpen(false); }, [playing]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyP' || e.repeat || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (!playing) return;
      if (menuOpen || paused) resume(); else openMenu();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const showPause = playing && (menuOpen || paused);

  return (
    <div className="hud" style={{ ['--hud-user' as string]: s.hudScale }} data-testid="hud" data-phase={r.phase} data-signal={r.phase === 'active' ? sig.signal : 'none'} data-status={me?.status}
      data-stage={m.stage} data-stages={m.total}>
      {stageError && (
        <div className="card error-panel" role="alert" data-testid="stage-error">
          <h2>The stage could not load</h2><p>{stageError}</p>
          <p className="muted">Reload the page. If it keeps happening, the stage files may be missing from this build.</p>
        </div>
      )}
      {!stageError && loading && <div className="loading-stage" data-testid="loading"><Brand /><p>Preparing {stageNo} · {stage.name}…</p><div className="spinner" aria-hidden="true" /></div>}
      {ui && s.edgeFlash && sig.signal === 'red' && <div className="edge-red" aria-hidden="true" />}

      <div className="hud-top">
        <div className="hud-left">
          {isRush && r.phase !== 'lobby' ? <RushNameCard room={room} /> : r.phase === 'lobby'
            ? <div className="glass stage-chip"><b>Lobby</b><i className="sep" /><span>{noCourse ? `${stageNo} · ${stage.name}` : 'Practice walk is open'}</span></div>
            : <div className="glass stage-chip" data-testid="stage-chip"><b>{stageNo}{inMatch && <> / {ALL_STAGES}</>}</b><i className="sep" /><span>{stage.name}</span></div>}
          {isHunt && <HuntRoleChip room={room} />}
          {isAgawan && r.phase === 'active' && <AgawanTeamChip room={room} />}
          {inMatch && me && !isRush && (
            <div className="glass pts-chip" data-testid="my-points"><IconBars size={22} /><span className="pts">{myStanding?.points ?? 0} PTS</span></div>
          )}
        </div>
        <div className="hud-centre">
          {isRush && <RushClock room={room} />}
          {ui && (
            <div className={`glass signal ${ui.cls}`} data-testid="signal" aria-live="assertive">
              <span className="word">{ui.word}</span>
            </div>
          )}
        </div>
        <div className="hud-right">
          {isRush ? null : isHunt && r.phase === 'active' ? <HuntTop room={room} /> : isAgawan && r.phase === 'active' ? <AgawanTop room={room} /> : r.phase === 'active' ? <div className={`glass timer num${closing ? ' closing' : ''}`} data-testid="timer">{closing && <small>Finish closes</small>}{fmtClock(remaining)}</div>
            : r.phase === 'lobby' && !isRush ? <div className="glass timer num" data-testid="timer">{hud.walkTime.toFixed(1)} s</div> : null}
          {/* Owner (25 Nov 2026): the button row is as wide as the counts panel above it. */}
          <div className="hud-stack">
          {/* Decision 055 (owner, 2 Dec 2026): Stage 01's racing / finished / caught counts panel is gone. */}
          <div className="hud-tools">
            {room.isHost && r.phase !== 'lobby' && (
              <button className="tool-btn" onClick={() => setConfirm('restart')} aria-label="Restart stage" title="Restart stage" data-testid="restart"><IconRestart size={30} /></button>
            )}
            {playing && (
              <button className="tool-btn" onClick={() => (showPause ? resume() : openMenu())} aria-label={showPause ? 'Resume (P)' : 'Pause (P)'} title={showPause ? 'Resume (P)' : 'Pause (P)'}
                aria-pressed={showPause} data-testid="pause">{showPause ? <IconPlay size={28} /> : <IconPause size={28} />}</button>
            )}
            {r.phase === 'lobby' && <button className="tool-btn" onClick={() => setConfirm('leave')} aria-label="Main menu" title="Main menu" data-testid="lobby-menu"><IconHome size={28} /></button>}
            <button className="tool-btn" onClick={() => setMuted(!s.muted)} aria-label={s.muted ? 'Unmute sound (M)' : 'Mute sound (M)'} aria-pressed={s.muted}
              title={s.muted ? 'Sound off (M)' : 'Sound on (M)'} data-testid="mute">{s.muted ? <IconVolumeOff size={30} /> : <IconVolume size={30} />}</button>
            <button className="tool-btn" onClick={() => setOverlay('settings')} aria-label="Settings" title="Settings" data-testid="open-settings"><IconGear size={30} /></button>
          </div>
          </div>
          {showPause && <PausePanel room={room} onResume={resume} onRestart={() => setConfirm('restart')} onMenu={() => setConfirm('leave')} onHowTo={tips ? () => setOverlay('howto') : undefined} />}
        </div>
      </div>
      {paused && !showPause && <div className="glass paused-tag" data-testid="paused">Paused</div>}

      {r.phase === 'lobby' && <Lobby room={room} />}

      {r.phase === 'briefing' && (
        <section className="card briefing" data-testid="briefing">
          {m.stage > 1 ? (
            <>
              <span className="eyebrow">Next stage</span>
              <div className="stage-of" data-testid="next-stage-intro">Stage {pad2(stage.number)} <i>/ {ALL_STAGES}</i></div>
              <p className="rule">{stage.briefing.rule}</p>
              {isHunt ? <HuntBriefingRole room={room} />
                : <p className="muted">{m.final ? 'Last stage. ' : ''}Everyone plays. Placement points: 1st scores one point per player, last scores 1.</p>}
            </>
          ) : (
            <>
              <span className="eyebrow">Stage {pad2(stage.number)} · {stage.name} · {m.stage || 1} of {m.total || 1}</span>
              <p className="rule" style={{ marginTop: 8 }}>{stage.briefing.rule}</p>
              {isHunt && <HuntBriefingRole room={room} />}
              <p className="muted">{stage.briefing.detail} Placement points: with {inRound.length || 'N'} players, 1st scores {inRound.length || 'N'}, 2nd {inRound.length ? Math.max(1, inRound.length - 1) : 'N-1'} and last 1.{isRush ? '' : ' Bumping into someone knocks you both over.'}{r.obstacles && !isRush ? ' Weave through the barricade gaps; the gate slides only on green.' : ''}</p>
            </>
          )}
          <footer className="card-foot">
            <span className="muted">Starting in {Math.ceil(remaining)} s</span>
            {me?.status === 'waiting'
              ? <span className="muted">You joined mid-stage: you play the next one.</span>
              : <button className="btn primary" onClick={() => room.skipBriefing()}>Got it <span className="k">Space</span></button>}
          </footer>
        </section>
      )}

      {r.phase === 'countdown' && (
        <div className="countdown" data-testid="countdown" aria-live="assertive">
          <span className="cd-num" data-n={Math.max(1, Math.ceil(remaining))}>{Math.max(1, Math.ceil(remaining))}</span>
        </div>
      )}

      {fz.frozen && r.phase === 'active' && (
        // Decision 054: caught = frozen, never out. The countdown only starts when the light is green again.
        <div className="banner spotted frozen" data-testid="frozen" data-thawing={fz.thawing ? '1' : '0'}>
          <b>Frozen</b>
          <span>{fz.thawing ? <>Thawing in <b className="num">{fz.left.toFixed(1)}</b> s</> : <>The Watcher saw you move. You thaw {ROUND.freezeS} s after GO.</>}</span>
        </div>
      )}
      {recentSpot && !fz.frozen && me?.status === 'spotted' && r.phase === 'active' && (
        <div className="banner spotted" data-testid="spotted"><b>Spotted</b><span>You moved while The Watcher was looking.</span></div>
      )}
      {recentFinish && r.phase === 'active' && !isRush && (
        <div className="banner finished" data-testid="finished-banner"><b>{iWonStage ? 'Finished 1st' : 'Finished'}</b>
          <span>{me ? `${me.finishTime.toFixed(2)} s` : ''}</span></div>
      )}
      {recentCaught && r.phase === 'active' && (
        <div className="banner spotted" data-testid="caught-banner"><b>Caught</b><span>{captureText(room, room.id, recentCaught.other)}. You keep your {myStanding?.points ?? 0} points and play the next stage.</span></div>
      )}
      {isHunt && <HuntPanel room={room} />}
      {isAgawan && <AgawanPanel room={room} />}
      {/* the race panels only once the race is on, so the lobby matches Stages 01 and 02 (owner, 15 Dec 2026) */}
      {/* decision 069: placement bottom left; the old speed, boost, progress and power-up panels are gone */}
      {isRush && playing && <RushPlaceCard room={room} />}
      {isRush && <RushNotices room={room} />}
      {isAgawan && playing && <AgawanTeamStatus room={room} />}
      {hud.down > 0 && !fz.frozen && (
        <div className="banner down" data-testid="knocked-down"><b>Knocked over</b><span>Back on your feet in a moment</span></div>
      )}
      <div className="feed" aria-live="polite">
        {(r.phase === 'active' || r.phase === 'lobby') && feed.map((e) => {
          const p = room.players.get(e.id);
          const o = e.other ? room.players.get(e.other) : undefined;
          const text = e.kind === 'spotted' ? `${p?.name ?? 'Player'} was frozen`
            : e.kind === 'captured' ? captureText(room, e.id, e.other)
            : e.kind === 'finished' ? `${p?.name ?? 'Player'} finished${firstFinisherId(room) === e.id ? ' first' : ''}`
            : e.kind === 'hazard' ? `${p?.name ?? 'Player'} got ${e.other === 'hammer' ? 'bopped by a hammer' : e.other === 'puncher' ? 'boxed by a glove' : 'swept off their feet'}`
            : `${p?.name ?? 'Player'} and ${o?.name ?? 'someone'} collided`;
          return <div key={`${e.kind}${e.id}${e.at}`} className={`toast ${e.kind}`}>{text}</div>;
        })}
        {isRush && (r.phase === 'active' || r.phase === 'lobby') && rushFeedLines(room).map((x) => <div key={x.key} className={`toast ${x.cls}`}>{x.text}</div>)}
      </div>

      {r.phase === 'active' && me?.status === 'spotted' && !recentSpot && (
        <div className="spectator" data-testid="spectating">
          <span className="tag out">Spotted</span> Watching <b>{hud.spectating || 'the field'}</b> · <kbd>Tab</kbd> switch player
        </div>
      )}
      {r.phase === 'active' && me?.status === 'waiting' && <div className="spectator">Stage in progress · you join the next one{hud.spectating ? <> · watching <b>{hud.spectating}</b></> : ''} · <kbd>Tab</kbd> switch player</div>}
      {r.phase === 'active' && me?.status === 'finished' && !recentFinish && !isRush && <div className="spectator status-in" data-testid="qualified">Finished in {me.finishTime.toFixed(2)} s · {hud.spectating ? <>watching <b>{hud.spectating}</b> · </> : ''}<kbd>Tab</kbd> watch other players · mouse to look</div>}

      {r.phase === 'results' && (m.final || m.total <= 1
        ? <FinalResults room={room} onLeave={onLeave} />
        : <StageResults room={room} onLeave={onLeave} />)}

      <div className="hud-lower">
        {r.phase === 'lobby' && <div className="glass objective">{isRush ? 'Practice: drive the course. Fall off and you rewind three seconds' : isAgawan ? `Practice: explore the street and find the ${room.teams?.count === 2 ? 'two bases (base C is closed with 2 teams)' : 'three bases'}` : isHunt ? 'Practice: explore the facility and its hiding places' : hud.status === 'finished' ? `Practice: finished in ${hud.finishTime.toFixed(2)} s` : 'Practice: walk to the finish line'}</div>}
      </div>
      <div className={`glass hud-bottom${isHunt ? "" : " full-keys"}`}>
        <span className="hb-cell hb-dist num">{isAgawan && r.phase !== 'lobby' ? <>{room.agawan ? (room.teams?.teams.find((t) => t.slot === room.agawan!.team)?.name ?? `Team ${room.agawan.team}`) : 'Agawan Base'}</> : isHunt && r.phase !== 'lobby' ? <>{room.hunt?.role === 'hunter' ? 'Hunter' : room.hunt?.role === 'hider' ? 'Hider' : 'The Hunt'}</> : noCourse ? <>{stage.name}</> : <><IconPin size={24} /><span><b>{hud.distance.toFixed(0)}</b> m to go</span></>}</span>
        <i className="sep" />
        <span className="hb-cell hb-keys" data-testid="key-bar">
          {isHunt ? <><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd><em>Move</em><span className="dot" aria-hidden="true">•</span><IconMouse size={26} /><em>Look</em>
            {r.phase === 'active' && <em className="extra">{room.hunt?.role === 'hunter' ? 'Q pulse · hold E capture · Shift sprint' : 'E hide · Shift sprint · C crouch'}</em>}<em className="extra">P pause</em></>
          : barKeys(stage.id, { lobby: r.phase === 'lobby', briefing: r.phase === 'briefing', spectating: r.phase === 'active' && hud.canSpectate }).map((k, i) => (
            <span key={k.label} className={`hb-key${k.minor ? ' minor' : ''}`}>{i > 0 && !k.minor && <span className="dot" aria-hidden="true">•</span>}
              {k.keys.map((c) => c === 'mouse' ? <IconMouse key={c} size={26} /> : <kbd key={c}>{c}</kbd>)}<em>{k.label}</em></span>))}
        </span>
        <i className="sep" />
        {isAgawan && <><AgawanBoost /><i className="sep" /></>}
        {!noCourse && <><span className="hb-cell hb-finish"><IconFlag size={28} /><b>Finish</b></span><i className="sep" /></>}
        <span className="hb-cell hb-room">Room <b>{room.room.toUpperCase()}</b></span>
      </div>

      {confirm === 'restart' && (
        <Confirm title={`${r.phase === 'results' ? 'Retry' : 'Restart'} stage ${pad2(stage.number)}?`} testid="restart-ask" yesId="restart-yes" noId="restart-no" yes={r.phase === 'results' ? 'Retry stage' : 'Restart stage'}
          text={r.phase === 'results' ? 'Everyone plays this stage again. The points it just gave are taken back; points from earlier stages are kept.' : 'Everyone goes back to the start of this stage. Points from earlier stages are kept.'}
          onNo={() => setConfirm('none')} onYes={() => { setConfirm('none'); setMenuOpen(false); room.restartStage(); }} />
      )}
      {confirm === 'leave' && (
        <Confirm title="Back to the main menu?" testid="leave-ask" yesId="leave-yes" noId="leave-no" yes="Main menu"
          text={r.phase === 'lobby' ? 'You leave this room. Your friends can still play.' : 'You leave the game in progress. If you come back with the same invite link, you get your seat and points back.'}
          onNo={() => setConfirm('none')} onYes={() => { setConfirm('none'); resume(); onLeave(); }} />
      )}
      {overlay === 'settings' && <SettingsPanel onClose={() => setOverlay('none')} />}
      {overlay === 'howto' && tips && (
        <Modal title={`How to play · ${stage.name}`} onClose={() => setOverlay('none')} testid="howto" wide>
          <div className="howto-panel"><HowToBody tip={tips} /></div>
        </Modal>
      )}
    </div>
  );
}

/** Per-stage points; the stage's best score (its winner, under decision 055's placement points) is highlighted. */
function StagePoints({ perStage, top = [] }: { perStage: (number | null)[]; top?: (number | null)[] }) {
  return <span className="stage-pts">{perStage.map((x, i) => <i key={i} className={x !== null && x === top[i] ? 'p2' : ''}>{x === null ? '–' : x}</i>)}</span>;
}

/**
 * Decision 052 (owner, 27 Nov 2026): after every stage the players see the ranking (podium and everyone else, like the
 * end of a match), not the old standings table, and nobody is moved on automatically: the host picks Next stage (which
 * opens the next stage's lobby, decision 050) and anyone can go back to the main menu.
 */
function StageResults({ room, onLeave }: { room: TrialRoom; onLeave: () => void }) {
  const m = room.resultsMeta?.match ?? room.round.match;
  const st = room.standings;
  const doneNo = room.round.stage ? pad2(stageNumber(room.round.stage)) : stageNoAt(m.total, m.stage);
  const nextNo = stageNoAt(m.total, m.stage + 1);
  const footer = (
    <footer className="card-foot">
      <span className="next-line">{room.isHost ? `Up next: Stage ${nextNo}. Points so far are kept.` : `Waiting for the host to continue to Stage ${nextNo}, or to retry Stage ${doneNo}.`}</span>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" onClick={onLeave} data-testid="exit">Main menu</button>
        {/* Owner (16 Dec 2026): replay the stage from here instead of going back to the main menu to restart. */}
        {room.isHost && <button className="btn" onClick={() => room.restartStage()} data-testid="retry-stage" title="Play this stage again; the points it gave are taken back">↻ Retry Stage {doneNo}</button>}
        {room.isHost && <button className="btn go" onClick={() => room.nextStage()} data-testid="next-stage">Next stage: Stage {nextNo} →</button>}
      </div>
    </footer>
  );
  // Decision 066 (owner, 15 Dec 2026): Jingle Rush scores and shows its results exactly like the other stages.
  const thisStage = room.results.length > 0 && (
    <details className="last-stage" data-testid="last-stage">
      <summary className="eyebrow">Stage {doneNo} results</summary>
      <AgawanResultsBoard room={room} />
      <StageBoard room={room} />
    </details>
  );
  return <WinnerCeremony room={room} standings={st} total={m.total} after={{ label: `Stage ${doneNo}`, played: m.stage }}
    table={<StandingsTable room={room} standings={st.slice(3)} />} extra={thisStage} footer={footer} />;
}

/** One stage's placings with the points each player earned. */
function StageBoard({ room }: { room: TrialRoom }) {
  const rows = room.results;
  return (
    <table className="board" data-testid="stage-board">
      <thead><tr><th /><th>Contestant</th><th>Result</th><th className="r">Points</th></tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.id} className={p.id === room.id ? 'me' : ''}>
            <td className="place">{p.place}</td>
            <td className="name">{p.name}{p.bot && <span className="tag bot">bot</span>}{p.status === 'spotted' && <span className="tag out">spotted</span>}{p.status === 'captured' && <span className="tag out">caught</span>}</td>
            <td className="muted">{p.teamPlace ? [`${p.team ? teamName(room, p.team as TeamSlot) : ''} · ${ordinal(p.teamPlace)}`, p.raids ? `${p.raids} ${p.raids === 1 ? 'raid' : 'raids'}` : '', p.tags ? `${p.tags} ${p.tags === 1 ? 'tag' : 'tags'}` : '', p.rescues ? `${p.rescues} ${p.rescues === 1 ? 'rescue' : 'rescues'}` : ''].filter(Boolean).join(' · ')
              : p.role === 'hunter' ? `Hunter · ${p.captures ?? 0} ${p.captures === 1 ? 'capture' : 'captures'}`
              : p.role === 'hider' ? (p.status === 'captured' ? 'Hider · caught' : 'Hider · survived')
              : p.checkpoints !== undefined ? [p.status === 'finished' ? `${p.finishTime.toFixed(2)} s` : `${Math.round(p.progress * 100)}% · checkpoint ${p.checkpoints}`, p.falls ? `${p.falls} ${p.falls === 1 ? 'fall' : 'falls'}` : ''].filter(Boolean).join(' · ')
              : [p.status === 'finished' ? `${p.finishTime.toFixed(2)} s` : p.status === 'spotted' ? 'Spotted' : `${Math.round(p.progress * 100)}% of the way`,
                p.caught ? `frozen ${p.caught}×` : ''].filter(Boolean).join(' · ')}</td>
            <td className={`r gain${p.points ? '' : ' zero'}`}>+{p.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function StandingsTable({ room, standings, compact = false }: { room: TrialRoom; standings: Standing[]; compact?: boolean }) {
  const top = (standings[0]?.perStage ?? []).map((_, i) => Math.max(...standings.map((x) => x.perStage[i] ?? -1)));
  return (
    <table className="board" data-testid="standings">
      <thead><tr><th /><th>Contestant</th><th>{compact ? 'Stages' : 'Per stage'}</th>{!compact && <><th className="r">Wins</th><th className="r">Finished</th></>}<th className="r">Total</th></tr></thead>
      <tbody>
        {standings.map((x) => (
          <tr key={x.id} className={x.id === room.id ? 'me' : ''}>
            <td className="place">{x.rank}</td>
            <td className="name">{x.name}{x.bot && <span className="tag bot">bot</span>}{x.left && <span className="tag left">left</span>}</td>
            <td><StagePoints perStage={x.perStage} top={top} /></td>
            {!compact && <><td className="r num">{x.wins}</td><td className="r num">{x.finishes}</td></>}
            <td className="r total">{x.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function FinalResults({ room, onLeave }: { room: TrialRoom; onLeave: () => void }) {
  const st = room.standings;
  const m = room.resultsMeta?.match ?? room.round.match;
  const lastNo = room.round.stage ? pad2(stageNumber(room.round.stage)) : stageNoAt(m.total, m.stage);
  const footer = (
    <footer className="card-foot">
      <span className="next-line">{room.isHost ? '' : 'Waiting for the host. '}Ties: points, stage wins, finishes, total time</span>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" onClick={onLeave} data-testid="exit">Main menu</button>
        {room.isHost && <button className="btn" onClick={() => room.nextStage()} data-testid="back-to-lobby">Back to lobby</button>}
        {/* Owner (16 Dec 2026): one restart button, the same "Retry Stage NN" every stage's ranking has. */}
        {room.isHost && <button className="btn go" onClick={() => room.restartStage()} data-testid="retry-stage" title="Play the last stage again; the points it gave are taken back">↻ Retry Stage {lastNo}</button>}
      </div>
    </footer>
  );
  // Decision 066: Jingle Rush uses the same stage board as the other stages.
  const lastStage = room.results.length > 0 && (
    <details className="last-stage" open={m.total <= 1 || undefined} data-testid="last-stage">
      <summary className="eyebrow">Stage {stageNoAt(m.total, m.stage)} results</summary>
      <AgawanResultsBoard room={room} />
      <StageBoard room={room} />
    </details>
  );
  // Decision 050 (owner, 27 Nov 2026): every completed match ends on the ranking ceremony (podium, confetti, list).
  // The last stage's own board (who was spotted or caught, times, points) stays below it.
  if (st.length > 0) {
    return <WinnerCeremony room={room} standings={st} total={m.total} table={<StandingsTable room={room} standings={st.slice(3)} />} extra={lastStage} footer={footer} />;
  }
  return (
    <section className="card results final" data-testid="results" aria-label="Final results">
      <div data-testid="final" className="results-head"><div><span className="eyebrow">Final results · {m.total} {m.total === 1 ? 'stage' : 'stages'}</span><h2>Match complete</h2>
</div></div>
      <TeamChampionshipBoard room={room} final />
      {st.length ? <StandingsTable room={room} standings={st} /> : <p className="muted">No scores were recorded.</p>}
      {lastStage}
      {footer}
    </section>
  );
}
