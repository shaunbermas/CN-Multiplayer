// Stage 02 · Agawan Base music (owner, 15 Dec 2026: "Change the music that matches the stage of the game theme").
// Replaces Stage 01's yard drone, metal creaks and heartbeat on this stage with its own theme: a Philippine Christmas
// street at night, thrilling and mysterious (decision 057), never horror (decision 008). The notes are in
// agawanScore.ts; this file plays them with the shared engine (game/audio.ts: same buses, reverb, compressor, volume
// and mute), synthesised like every other sound in the game (decision B: nothing to download or license).
//
//   no noise loops: only short noise hits (tansan, lata, sleigh bells), sent dry past the reverb (no hiss bed)
//   instruments  bandurria (rondalla: paired strings, tremolo on long notes), music box, plucked bass,
//                a low string pad, tansan (bottle-cap tambourine) and lata (tin-can drum), a church bell for
//                Simbang Gabi, sleigh bells at the end of a phrase, and night crickets
//   moods        lobby: soft, no drums · play: full band at 96 BPM · tense (last 30 s, sudden death): 118 BPM,
//                driving bass and tambourine, a heartbeat on the drum · held (in a pen): muffled, as if indoors
//
// A small look-ahead scheduler places each sixteenth note a quarter of a second ahead, so the music stays in time
// even when the frame rate drops. Each note is one or two oscillators that stop themselves.
import { audioCore } from '../../game/audio.ts';
import { CHORD, HARMONY, MELODY, ROOT, TEMPO, midiHz, type Mood } from './agawanScore.ts';

interface Player {
  timer: ReturnType<typeof setInterval>;
  out: GainNode;
  filt: BiquadFilterNode;
  /** Noise percussion goes out dry (no hall reverb), so short hits never pile up into a hiss under the music. */
  dry: GainNode;
  dryFilt: BiquadFilterNode;
  mood: Mood;
  next: number;
  step: number;
}

let p: Player | null = null;
const LOOKAHEAD = 0.25;

const OUT_LEVEL: Record<Mood, number> = { lobby: 1.1, play: 1.5, tense: 1.65, held: 1 };
/** The ui bus plays at 0.45 against the amb bus's 0.5 plus its reverb: this keeps the percussion at the level it had. */
const DRY_LEVEL = 1.3;
const OUT_CUTOFF: Record<Mood, number> = { lobby: 9000, play: 14000, tense: 16000, held: 650 };

type Ctx = AudioContext;

function osc(c: Ctx, type: OscillatorType, f: number, t: number, end: number, detune = 0): OscillatorNode {
  const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (detune) o.detune.value = detune;
  o.start(t); o.stop(end + 0.05);
  return o;
}
/** A gain node with a fast attack and an exponential fade to silence at `end`. */
function env(c: Ctx, t: number, peak: number, attack: number, end: number): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  return g;
}

/** Bandurria: two slightly detuned strings (the paired courses), a bright pluck; tremolo on long notes. */
function bandurria(c: Ctx, out: AudioNode, f: number, t: number, len: number, gain: number, tremolo: boolean): void {
  const end = t + (tremolo ? len + 0.12 : Math.max(0.35, len) + 0.25);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1.2;
  lp.frequency.setValueAtTime(3600, t); lp.frequency.exponentialRampToValueAtTime(1300, t + Math.min(0.5, len));
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
  if (tremolo) { g.gain.exponentialRampToValueAtTime(gain * 0.65, t + len * 0.85); }
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  const a = osc(c, 'sawtooth', f, t, end), b = osc(c, 'sawtooth', f, t, end, 7);
  a.connect(lp); b.connect(lp);
  if (tremolo) {
    // The rondalla's rapid picking: the level flutters at 13 Hz.
    const trem = c.createGain(); trem.gain.value = 0.55;
    const lfo = osc(c, 'triangle', 13, t, end); const lg = c.createGain(); lg.gain.value = 0.45;
    lfo.connect(lg).connect(trem.gain);
    lp.connect(trem).connect(g);
  } else lp.connect(g);
  g.connect(out);
}

/** Music box tine: a sine with a quick metallic overtone. */
function musicBox(c: Ctx, out: AudioNode, f: number, t: number, gain: number): void {
  const end = t + 1.5;
  osc(c, 'sine', f, t, end).connect(env(c, t, gain, 0.003, end)).connect(out);
  const e2 = t + 0.35;
  osc(c, 'sine', f * 4.2, t, e2).connect(env(c, t, gain * 0.3, 0.002, e2)).connect(out);
}

/** Plucked bass (guitar-like), with a quiet octave below for headphones. */
function bass(c: Ctx, out: AudioNode, f: number, t: number, len: number, gain: number): void {
  const end = t + Math.max(0.3, len);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1100, t); lp.frequency.exponentialRampToValueAtTime(300, end);
  const g = env(c, t, gain, 0.006, end);
  osc(c, 'triangle', f, t, end).connect(lp);
  osc(c, 'sine', f / 2, t, end).connect(env(c, t, gain * 0.3, 0.01, end)).connect(out);
  lp.connect(g).connect(out);
}

/** Low string pad: one soft sawtooth per chord tone, an octave down. */
function pad(c: Ctx, out: AudioNode, notes: readonly number[], t: number, len: number, gain: number): void {
  const end = t + len + 0.4;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 650;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.6, len * 0.4));
  g.gain.setValueAtTime(gain, t + len - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, end);
  notes.forEach((m, i) => osc(c, 'sawtooth', midiHz(m - 12), t, end, (i - 1) * 6).connect(lp));
  lp.connect(g).connect(out);
}

function noiseHit(c: Ctx, out: AudioNode, buf: AudioBuffer, t: number, len: number, type: BiquadFilterType, freq: number, q: number, gain: number): void {
  const s = c.createBufferSource(); s.buffer = buf; s.playbackRate.value = 0.9 + Math.random() * 0.25;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  s.connect(f).connect(env(c, t, gain, 0.002, t + len)).connect(out);
  s.start(t, Math.random() * 1.5); s.stop(t + len + 0.05);
}
/** Tansan: bottle caps on a wire, a bright rattle with a second loose shake. */
function tansan(c: Ctx, out: AudioNode, buf: AudioBuffer, t: number, gain: number): void {
  noiseHit(c, out, buf, t, 0.06, 'bandpass', 6800, 1.4, gain);
  noiseHit(c, out, buf, t + 0.022, 0.05, 'highpass', 8000, 0.8, gain * 0.5);
}
/** Lata: a tin-can drum, a dull thump with a little ring. */
function lata(c: Ctx, out: AudioNode, dry: AudioNode, buf: AudioBuffer, t: number, gain: number): void {
  const end = t + 0.2;
  const o = c.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(175, t); o.frequency.exponentialRampToValueAtTime(72, end);
  o.start(t); o.stop(end + 0.05);
  o.connect(env(c, t, gain, 0.003, end)).connect(out);
  noiseHit(c, dry, buf, t, 0.07, 'bandpass', 420, 1.5, gain * 0.5);
}
/** A church bell (Simbang Gabi): long, with the inharmonic minor-third partial of real bells. */
function churchBell(c: Ctx, out: AudioNode, f: number, t: number, gain: number): void {
  for (const [m, g, d] of [[1, 1, 3.8], [2, 0.5, 2.6], [2.4, 0.35, 2], [3, 0.2, 1.3], [4.2, 0.12, 0.8]] as const) {
    const end = t + d;
    osc(c, 'sine', f * m, t, end).connect(env(c, t, gain * g, 0.003, end)).connect(out);
  }
}
/** Crickets in the dark: three quick chirps. */
function cricket(c: Ctx, out: AudioNode, t: number, gain: number): void {
  const f = 4100 + Math.random() * 500;
  for (let i = 0; i < 3; i++) { const s = t + i * 0.05, end = s + 0.03; osc(c, 'sine', f, s, end).connect(env(c, s, gain, 0.005, end)).connect(out); }
}

/** Plays one sixteenth note of the arrangement at time `t`. */
function playStep(c: Ctx, out: AudioNode, dry: AudioNode, buf: AudioBuffer, mood: Mood, step: number, t: number): void {
  const s16 = step % 16, bar = Math.floor(step / 16) % MELODY.length, beat = s16 / 4;
  const spb = 60 / TEMPO[mood];
  const [c1, c2] = HARMONY[bar];
  const chord = beat < 2 ? c1 : c2;
  const lobby = mood === 'lobby', tense = mood === 'tense', bSection = bar >= 8;

  // Pad and church bell on the bar (the pad changes on the half bar if the harmony does).
  if (s16 === 0) pad(c, out, CHORD[c1], t, (c1 === c2 ? 4 : 2) * spb, tense ? 0.03 : 0.022);
  if (s16 === 8 && c1 !== c2) pad(c, out, CHORD[c2], t, 2 * spb, tense ? 0.03 : 0.022);
  if (s16 === 0 && (bar === 0 || bar === 8)) churchBell(c, out, midiHz(bar === 0 ? 50 : 57), t, lobby ? 0.05 : 0.06);

  // Bass.
  const root = midiHz(ROOT[chord]);
  if (lobby) { if (s16 === 0) bass(c, out, root, t, 3 * spb, 0.11); }
  else if (tense) { if (s16 % 2 === 0) bass(c, out, root * [1, 1, 1.5, 2][(s16 / 2) % 4], t, 0.45 * spb, 0.12); }
  else if (s16 === 0 || s16 === 8) bass(c, out, s16 === 0 ? root : root * 1.5, t, 1.6 * spb, 0.12);

  // Melody: the rondalla in A, the music box answering in B (doubled softly by the rondalla); lobby on the music box.
  for (const [start, m, len] of MELODY[bar]) {
    if (start * 4 !== s16) continue;
    const f = midiHz(m);
    if (lobby) musicBox(c, out, f * 2, t, 0.05);
    else if (!bSection) bandurria(c, out, f, t, len * spb, tense ? 0.075 : 0.065, len >= 1);
    else { musicBox(c, out, f * 2, t, 0.055); bandurria(c, out, f, t, len * spb, tense ? 0.05 : 0.03, len >= 1); }
  }
  // B section: rondalla strums the chord on 2 and 4.
  if (!lobby && bSection && (s16 === 4 || s16 === 12)) CHORD[chord].forEach((m, i) => bandurria(c, out, midiHz(m), t + i * 0.018, 0.3, 0.022, false));
  // Tense: a high tremolo pedal on A shimmers over everything.
  if (tense && s16 === 0) bandurria(c, out, midiHz(81), t, 4 * spb, 0.018, true);

  // Carollers' percussion.
  if (!lobby) {
    if (tense) tansan(c, dry, buf, t, s16 % 4 === 2 ? 0.06 : 0.028);
    else if (s16 % 2 === 0) tansan(c, dry, buf, t, s16 % 4 === 2 ? 0.05 : 0.022);
    if (s16 === 0 || s16 === 8) {
      lata(c, out, dry, buf, t, tense ? 0.32 : 0.22);
      if (tense) lata(c, out, dry, buf, t + 0.16, 0.2); // lub-dub: a heartbeat on the tin drum
    }
    // Sleigh bells at the end of each phrase.
    if ((bar === 7 || bar === 15) && s16 === 12) for (let i = 0; i < 6; i++) noiseHit(c, dry, buf, t + i * 0.06, 0.08, 'highpass', 6500, 1.2, 0.035);
  }
  // Crickets now and then (fewer when the band is driving).
  if (Math.random() < (tense ? 0.006 : 0.025)) cricket(c, out, t + Math.random() * 0.1, 0.012);
}

/** Start the theme (no-op while sound is locked or muted, or once running). */
export function startAgawanMusic(mood: Mood = 'lobby'): void {
  if (p) return;
  const core = audioCore(); if (!core) return;
  const { c } = core;
  const filt = c.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = OUT_CUTOFF[mood]; filt.Q.value = 0.5;
  const out = c.createGain(); out.gain.value = 0.0001;
  out.gain.exponentialRampToValueAtTime(OUT_LEVEL[mood], c.currentTime + 2);
  out.connect(filt).connect(core.bus('amb'));
  // The ui bus has no reverb send: percussion stays crisp and dry.
  const dryFilt = c.createBiquadFilter(); dryFilt.type = 'lowpass'; dryFilt.frequency.value = OUT_CUTOFF[mood]; dryFilt.Q.value = 0.5;
  const dry = c.createGain(); dry.gain.value = 0.0001;
  dry.gain.exponentialRampToValueAtTime(OUT_LEVEL[mood] * DRY_LEVEL, c.currentTime + 2);
  dry.connect(dryFilt).connect(core.bus('ui'));
  const player: Player = { timer: 0 as unknown as ReturnType<typeof setInterval>, out, filt, dry, dryFilt, mood, next: c.currentTime + 0.1, step: 0 };
  player.timer = setInterval(() => {
    const k = audioCore(); if (!k) return; // muted: hold, and pick up again in time when unmuted
    if (player.next < k.c.currentTime) player.next = k.c.currentTime + 0.05;
    while (player.next < k.c.currentTime + LOOKAHEAD) {
      playStep(k.c, out, dry, k.noise, player.mood, player.step, player.next);
      player.next += 60 / TEMPO[player.mood] / 4;
      player.step++;
    }
  }, 50);
  p = player;
}

/** Change how the theme is played; the level and the muffling glide, the tempo changes on the next note. */
export function setAgawanMood(mood: Mood): void {
  if (!p || p.mood === mood) return;
  const core = audioCore();
  p.mood = mood;
  if (!core) return;
  const t = core.c.currentTime;
  p.out.gain.cancelScheduledValues(t); p.out.gain.setTargetAtTime(OUT_LEVEL[mood], t, 0.4);
  p.dry.gain.cancelScheduledValues(t); p.dry.gain.setTargetAtTime(OUT_LEVEL[mood] * DRY_LEVEL, t, 0.4);
  for (const f of [p.filt, p.dryFilt]) { f.frequency.cancelScheduledValues(t); f.frequency.setTargetAtTime(OUT_CUTOFF[mood], t, mood === 'held' ? 0.15 : 0.5); }
}

/** Back to the first bar (at GO, so the tune starts with the match). */
export function restartAgawanPhrase(): void { if (p) p.step = 0; }

export function stopAgawanMusic(): void {
  if (!p) return;
  const { out, dry, timer } = p; p = null;
  clearInterval(timer);
  const core = audioCore();
  if (core) { const t = core.c.currentTime; for (const g of [out, dry]) { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0.0001, t, 0.4); } }
  setTimeout(() => { out.disconnect(); dry.disconnect(); }, 3000);
}

/** For tests (window.__cnAgawanMusic). */
export function agawanMusicState(): { playing: boolean; mood: Mood | null; bar: number } {
  return { playing: !!p, mood: p?.mood ?? null, bar: p ? Math.floor(p.step / 16) % MELODY.length : -1 };
}
