// Christmas Rush (Stage 03, Phase 03) sound: festive, readable, cheap. Every sound is synthesised with the Web Audio
// API like the rest of the game (decision B: code-made, nothing to download or license), through the shared buses,
// compressor and volume / mute setting (game/audio.ts). No spatial panning: distance only scales loudness, which is
// enough for a chase camera and costs nothing.
//
//   loops (only while you are in the race or practising)
//     village ambience   soft wind, distant sleigh bells now and then, and one layer per area that fades with the
//                        section you are in: market murmur and stall bells, coaster rattle, icy shimmer on the
//                        lake, the factory's clanking machinery
//     your kart          a light two-oscillator engine whose pitch follows speed and whose filter opens with the
//                        throttle; tyre roll on the road, a hiss on ice; a brake scrub when you brake at speed
//     Santa              sleigh bells and hooves that swell while he warns and charges near you
//   one-shots            boost, collision, rewind, Santa's warning horn and hit, gift pickup, the six power-ups,
//                        a power-up running out, checkpoint, the final 30 seconds, your finish
// Overlap is kept in check by a short minimum gap per cue (`gate`) and by the shared compressor.
import { RUSH, type RushItem } from '@cn-trials/shared';
import { audioCore, synthImpact as impact, synthNoise as noise, synthTone as tone } from '../../game/audio.ts';

const last = new Map<string, number>();
/** True at most once per `ms` for a cue (stops piles of the same sound). */
function gate(cue: string, ms: number): boolean {
  const now = performance.now();
  if (now - (last.get(cue) ?? -1e9) < ms) return false;
  last.set(cue, now);
  return true;
}

const bell = (f: number, at = 0, g = 0.08) => {
  tone(f, at, 1.6, { type: 'sine', gain: g, attack: 0.003 });
  tone(f * 2.0, at, 0.9, { type: 'sine', gain: g * 0.4, attack: 0.003 });
  tone(f * 2.76, at, 0.5, { type: 'sine', gain: g * 0.2, attack: 0.002 });
};
const jingle = (at = 0, n = 5, g = 0.05) => {
  for (let i = 0; i < n; i++) noise(at + i * 0.065 + Math.random() * 0.02, 0.08, { type: 'highpass', freq: 6200 + Math.random() * 1500, gain: g, q: 1.4 });
};
/** A cheerful major arpeggio (gift pickup, checkpoint). */
const sparkle = (root: number, at = 0, g = 0.06) => [1, 1.25, 1.5, 2].forEach((m, i) => tone(root * m, at + i * 0.05, 0.35, { type: 'triangle', gain: g, attack: 0.004 }));

export const rushSound = {
  boost(): void {
    noise(0, 0.55, { type: 'bandpass', freq: 500, to: 3200, q: 1.2, gain: 0.16, attack: 0.04 });
    tone(220, 0, 0.45, { type: 'sawtooth', to: 520, gain: 0.05, filter: 1400 });
    jingle(0.05, 3, 0.03);
  },
  brake(): void { if (gate('brake', 700)) noise(0, 0.32, { type: 'bandpass', freq: 2400, to: 1500, q: 6, gain: 0.06, attack: 0.02 }); },
  /** Kart-to-kart or hazard bump: a padded thump with a toy clunk. Distant ones are quiet. */
  bump(near: boolean): void {
    if (!gate(near ? 'bumpN' : 'bumpF', near ? 140 : 350)) return;
    const g = near ? 1 : 0.3;
    tone(140, 0, 0.22, { type: 'sine', to: 60, gain: 0.32 * g, attack: 0.003 });
    noise(0, 0.12, { type: 'bandpass', freq: 900, q: 1.5, gain: 0.14 * g });
    tone(392, 0.01, 0.12, { type: 'square', gain: 0.03 * g, filter: 1500 });
  },
  /** A pop-up snowman or a Pulse: a soft wobble boing. */
  wobble(): void { if (gate('wob', 200)) tone(300, 0, 0.45, { type: 'sine', gain: 0.09, vibrato: 40, vibratoHz: 11, to: 180 }); },
  /** A flip: a crunch, then the kart tumbling (quieter for someone else's). */
  flip(mine: boolean): void {
    if (!gate(mine ? 'flip' : 'flipOther', mine ? 500 : 900)) return;
    impact(0, mine ? 0.9 : 0.3);
    for (let i = 0; i < 3; i++) impact(0.26 + i * 0.3, mine ? 0.45 - i * 0.1 : 0.12);
    noise(0.05, 0.9, { type: 'bandpass', freq: 1400, q: 0.8, gain: mine ? 0.08 : 0.025 }); // scraping
  },
  fall(): void { if (gate('fall', 600)) tone(880, 0, 0.9, { type: 'triangle', to: 180, gain: 0.08, filter: 2600 }); },
  /** Rewind: a tape running backwards, then a bright "back in" chime. */
  rewind(): void {
    if (!gate('rew', 800)) return;
    tone(180, 0, 0.55, { type: 'sawtooth', to: 900, gain: 0.05, filter: 2200, vibrato: 25, vibratoHz: 16 });
    noise(0, 0.5, { type: 'bandpass', freq: 600, to: 3500, q: 2, gain: 0.07 });
    sparkle(784, 0.55, 0.05);
  },
  checkpoint(): void { if (gate('cp', 300)) { bell(1318.5, 0, 0.05); bell(1760, 0.07, 0.035); } },
  /** Santa's warning: two "ho" horn blasts under a burst of sleigh bells (playful, not scary). */
  santaWarn(near: boolean): void {
    if (!gate('sw', 900)) return;
    const g = near ? 1 : 0.35;
    for (const at of [0, 0.32]) {
      tone(196, at, 0.26, { type: 'sawtooth', gain: 0.09 * g, filter: 1300, filterTo: 700, attack: 0.02, vibrato: 3, vibratoHz: 6 });
      tone(293.66, at, 0.26, { type: 'sawtooth', gain: 0.05 * g, filter: 1300, filterTo: 700, attack: 0.02 });
    }
    jingle(0, 8, 0.06 * g);
  },
  /** Santa's sleigh hit you: a whump, a bell crash and a spinning whistle. */
  santaHit(): void {
    impact(0, 0.55);
    jingle(0, 10, 0.08);
    tone(1200, 0.05, 0.8, { type: 'sine', to: 300, gain: 0.06, vibrato: 60, vibratoHz: 9 });
  },
  /** A rival was caught by Santa somewhere: a far jingle. */
  santaOther(): void { if (gate('so', 600)) jingle(0, 4, 0.025); },
  /** Gift pickup: a golden sparkle (the "golden present" chime). */
  gift(): void { sparkle(1046.5, 0, 0.06); jingle(0.02, 3, 0.03); },
  /** Using a power-up: each one has its own short sound. */
  use(item: RushItem, mine: boolean): void {
    if (!mine && !gate('useOther', 250)) return;
    const g = mine ? 1 : 0.35;
    switch (item) {
      case 'turbo': noise(0, 0.8, { type: 'bandpass', freq: 400, to: 4200, q: 1, gain: 0.18 * g, attack: 0.03 }); tone(330, 0, 0.6, { type: 'sawtooth', to: 880, gain: 0.05 * g, filter: 1800 }); break;
      case 'float': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.07, 0.8, { type: 'sine', gain: 0.05 * g, vibrato: 6, vibratoHz: 5 })); break;
      case 'shield': tone(240, 0, 0.35, { type: 'sine', to: 720, gain: 0.12 * g }); tone(480, 0.05, 0.4, { type: 'sine', to: 960, gain: 0.05 * g }); break;
      case 'decoy': tone(660, 0, 0.12, { type: 'square', gain: 0.05 * g, filter: 2200 }); tone(880, 0.1, 0.14, { type: 'square', gain: 0.05 * g, filter: 2200 }); noise(0, 0.08, { type: 'bandpass', freq: 1800, q: 3, gain: 0.08 * g }); break;
      case 'frost': for (let i = 0; i < 6; i++) noise(i * 0.05, 0.08, { type: 'highpass', freq: 5000 + i * 400, gain: 0.05 * g, q: 3 }); tone(1568, 0, 0.6, { type: 'sine', gain: 0.04 * g, to: 2093 }); break;
      case 'pulse': bell(523.25, 0, 0.12 * g); bell(659.25, 0.02, 0.08 * g); tone(110, 0, 0.5, { type: 'sine', gain: 0.18 * g, to: 55 }); break;
    }
  },
  /** A Bubble Shield took a hit and popped. */
  /** Decision 067: thin ice cracking under three or more karts (a sharp snap, then creaks and tinkles). */
  iceCrack(near: boolean): void {
    if (!gate('ice', 900)) return;
    const g = near ? 1 : 0.4;
    noise(0, 0.07, { type: 'highpass', freq: 2500, gain: 0.16 * g, q: 0.8 });
    noise(0.02, 0.4, { type: 'bandpass', freq: 900, to: 300, q: 4, gain: 0.08 * g });
    for (let i = 0; i < 5; i++) noise(0.08 + i * 0.07 + Math.random() * 0.03, 0.05, { type: 'highpass', freq: 5200 + Math.random() * 2000, gain: 0.05 * g, q: 2 });
    tone(140, 0.03, 0.35, { type: 'sine', to: 70, gain: 0.07 * g });
  },
  /** A thin-ice patch breaks open: a deep crack, shattering ice, and the slosh of water. */
  iceBreak(near: boolean): void {
    if (!gate('iceBreak', 600)) return;
    const g = near ? 1 : 0.35;
    tone(110, 0, 0.5, { type: 'sine', to: 45, gain: 0.12 * g });
    noise(0, 0.12, { type: 'highpass', freq: 1800, gain: 0.2 * g, q: 0.7 });
    for (let i = 0; i < 9; i++) noise(0.04 + i * 0.045 + Math.random() * 0.03, 0.06, { type: 'highpass', freq: 4200 + Math.random() * 3000, gain: 0.07 * g, q: 2 });
    noise(0.15, 0.7, { type: 'lowpass', freq: 900, to: 250, gain: 0.12 * g, q: 0.8 });
  },
  /** A kart goes through the ice: a splash, then the cold crackle of freezing. */
  sink(mine: boolean): void {
    if (!gate(mine ? 'sinkMe' : 'sink', 250)) return;
    const g = mine ? 1 : 0.35;
    noise(0, 0.45, { type: 'bandpass', freq: 700, to: 260, q: 1.2, gain: 0.16 * g });
    tone(320, 0.02, 0.25, { type: 'sine', to: 90, gain: 0.06 * g });
    for (let i = 0; i < 6; i++) noise(0.55 + i * 0.05 + Math.random() * 0.03, 0.04, { type: 'highpass', freq: 6000 + Math.random() * 2500, gain: 0.05 * g, q: 2 });
    if (mine) tone(1320, 0.6, 0.5, { type: 'triangle', to: 1760, gain: 0.03 });
  },
  /** Breaking out of the ice. */
  thaw(mine: boolean): void {
    if (!gate(mine ? 'thawMe' : 'thaw', 250)) return;
    const g = mine ? 1 : 0.3;
    noise(0, 0.1, { type: 'highpass', freq: 2600, gain: 0.16 * g, q: 0.8 });
    for (let i = 0; i < 5; i++) noise(0.03 + i * 0.04, 0.05, { type: 'highpass', freq: 5000 + Math.random() * 2000, gain: 0.06 * g, q: 2 });
    if (mine) { tone(660, 0.05, 0.12, { type: 'triangle', gain: 0.05 }); tone(990, 0.14, 0.18, { type: 'triangle', gain: 0.05 }); }
  },
  shieldPop(): void { tone(900, 0, 0.12, { type: 'sine', to: 300, gain: 0.1 }); noise(0, 0.06, { type: 'highpass', freq: 3000, gain: 0.08 }); },
  /** A power-up running out on your kart: a soft falling blip. */
  expire(): void { if (gate('exp', 400)) { tone(880, 0, 0.16, { type: 'triangle', gain: 0.045 }); tone(660, 0.12, 0.2, { type: 'triangle', gain: 0.04 }); } },
  /** F with nothing held. */
  empty(): void { if (gate('empty', 300)) tone(220, 0, 0.08, { type: 'square', gain: 0.03, filter: 900 }); },
  /** Final 30 seconds: a bright two-tone chime and a quick jingle (once). */
  final30(): void { bell(1046.5, 0, 0.1); bell(1318.5, 0.18, 0.1); bell(1046.5, 0.36, 0.1); jingle(0.1, 8, 0.05); },
  /** The last ten seconds: a clock tick each second. */
  tick(): void { noise(0, 0.03, { type: 'bandpass', freq: 3200, q: 8, gain: 0.12 }); tone(1760, 0, 0.05, { type: 'square', gain: 0.02, filter: 3000 }); },
  /** Hazard cues near your kart: a toy drum roll (soldier marching in), a falling whistle (gift dropping), a spring
   *  boing (jack-in-the-box elf) and a soft snowy poof (pop-up snowman). */
  hazard(kind: 'soldier' | 'gift' | 'elf' | 'snowman'): void {
    if (!gate(`hz${kind}`, 500)) return;
    if (kind === 'soldier') for (let i = 0; i < 6; i++) noise(i * 0.06, 0.05, { type: 'bandpass', freq: 1800, q: 2, gain: 0.07 + i * 0.01 });
    else if (kind === 'gift') tone(1500, 0, 0.8, { type: 'sine', to: 500, gain: 0.04 });
    else if (kind === 'elf') tone(220, 0, 0.5, { type: 'triangle', to: 660, gain: 0.06, vibrato: 30, vibratoHz: 14 });
    else noise(0, 0.3, { type: 'lowpass', freq: 1200, to: 300, gain: 0.12, attack: 0.01 });
  },
  /** You crossed the finish: a festive run up and a chord with sleigh bells. */
  finish(place: number): void {
    const C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5;
    [C5, E5, G5, C6].forEach((f, i) => tone(f, i * 0.09, 0.3, { type: 'triangle', gain: 0.08 }));
    for (const f of place <= 3 ? [C5, E5, G5, C6] : [C5, G5]) tone(f, 0.4, 1.4, { type: 'sawtooth', gain: 0.035, filter: 2200, filterTo: 900, attack: 0.03, vibrato: 3, vibratoHz: 5.5 });
    jingle(0.35, 12, 0.06);
  },
  /** Someone else finished: a far bell. */
  finishOther(): void { if (gate('fo', 400)) bell(1568, 0, 0.025); },
};

interface Loop { stop: () => void }

/** What the loops follow every frame (from the controller). */
export interface RushMixState {
  /** In the race or practice, driving or waiting on the grid. */
  on: boolean;
  speed: number; throttle: number; braking: boolean; boosting: boolean;
  /** Section index 0-6 of your kart, and whether the wheels are on ice or on the coaster. */
  sec: number; ice: boolean; ride: boolean;
  /** 0..1: how close and how active Santa is (bells and hooves). */
  santa: number;
}

let amb: (Loop & { area: GainNode[]; c: AudioContext }) | null = null;
let eng: (Loop & { set: (s: RushMixState) => void }) | null = null;

/** Area layers, in section order: plaza, market, bridge, coaster, lake, pursuit, factory. */
function startAmbience(): void {
  const core = audioCore(); if (!core || amb) return;
  const { c, bus, noise: nb } = core;
  const out = c.createGain(); out.gain.value = 0.0001;
  out.gain.exponentialRampToValueAtTime(0.9, c.currentTime + 2.5);
  out.connect(bus('amb'));
  const nodes: (AudioScheduledSourceNode)[] = [];
  const src = (rate: number) => { const s = c.createBufferSource(); s.buffer = nb; s.loop = true; s.playbackRate.value = rate; nodes.push(s); return s; };
  const lfo = (hz: number, depth: number, target: AudioParam) => { const o = c.createOscillator(); o.frequency.value = hz; const g = c.createGain(); g.gain.value = depth; o.connect(g).connect(target); nodes.push(o); };
  // soft festive wind (higher and gentler than Stage 01's night wind)
  const wf = c.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 700; wf.Q.value = 0.6;
  const wg = c.createGain(); wg.gain.value = 0.05;
  lfo(0.09, 0.035, wg.gain); lfo(0.05, 260, wf.frequency);
  src(0.5).connect(wf).connect(wg).connect(out);
  // one layer per area
  const area: GainNode[] = [];
  const layer = (build: (g: GainNode) => void) => { const g = c.createGain(); g.gain.value = 0; g.connect(out); build(g); area.push(g); };
  layer(() => {}); // plaza: wind and bells only
  layer((g) => { // market: a warm murmur of voices
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 520; f.Q.value = 1.6;
    const mg = c.createGain(); mg.gain.value = 0.09; lfo(3.1, 0.04, mg.gain); lfo(0.23, 120, f.frequency);
    src(0.9).connect(f).connect(mg).connect(g);
  });
  layer(() => {}); // bridge: open air (the wind carries it)
  layer((g) => { // coaster: a chain-lift clatter
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 3;
    const cg = c.createGain(); cg.gain.value = 0; lfo(9, 0.08, cg.gain);
    src(1).connect(f).connect(cg).connect(g);
  });
  layer((g) => { // frozen lake: a thin icy shimmer
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    const ig = c.createGain(); ig.gain.value = 0.025; lfo(0.4, 0.015, ig.gain);
    src(1.3).connect(f).connect(ig).connect(g);
  });
  layer(() => {}); // pursuit: Santa's own loop takes over
  layer((g) => { // toy factory: a low machine hum and a steady clank
    const h = c.createOscillator(); h.type = 'sawtooth'; h.frequency.value = 55; nodes.push(h);
    const hf = c.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 240;
    const hg = c.createGain(); hg.gain.value = 0.05;
    h.connect(hf).connect(hg).connect(g);
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 5;
    const kg = c.createGain(); kg.gain.value = 0;
    const clank = c.createOscillator(); clank.type = 'square'; clank.frequency.value = 1.6; nodes.push(clank);
    const cg = c.createGain(); cg.gain.value = 0.05; clank.connect(cg).connect(kg.gain);
    src(1.1).connect(f).connect(kg).connect(g);
  });
  // distant sleigh bells and a church-bell note now and then
  let alive = true;
  let timer = setTimeout(function bells() {
    if (!alive) return;
    if (audioCore()) { if (Math.random() < 0.6) jingle(0, 6 + Math.floor(Math.random() * 6), 0.015); else bell([784, 880, 1046.5][Math.floor(Math.random() * 3)], 0, 0.02); }
    timer = setTimeout(bells, 5000 + Math.random() * 7000);
  }, 3000);
  for (const n of nodes) n.start();
  amb = {
    c, area,
    stop: () => {
      alive = false; clearTimeout(timer);
      const t = c.currentTime;
      out.gain.cancelScheduledValues(t); out.gain.setTargetAtTime(0.0001, t, 0.3);
      for (const n of nodes) n.stop(t + 1.5);
    },
  };
}

function startEngine(): void {
  const core = audioCore(); if (!core || eng) return;
  const { c, bus, noise: nb } = core;
  const out = c.createGain(); out.gain.value = 0; out.connect(bus('sfx'));
  // engine: a buzzy saw and a square an octave down through a low-pass that opens with the throttle
  const o1 = c.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 60;
  const o2 = c.createOscillator(); o2.type = 'square'; o2.frequency.value = 30;
  const ef = c.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 400; ef.Q.value = 3;
  const eg = c.createGain(); eg.gain.value = 0.0;
  const g2 = c.createGain(); g2.gain.value = 0.5;
  o1.connect(ef); o2.connect(g2).connect(ef); ef.connect(eg).connect(out);
  // tyres: road roll (low noise) and ice hiss (high noise)
  const mk = (type: BiquadFilterType, f: number, q: number) => {
    const s = c.createBufferSource(); s.buffer = nb; s.loop = true;
    const bf = c.createBiquadFilter(); bf.type = type; bf.frequency.value = f; bf.Q.value = q;
    const g = c.createGain(); g.gain.value = 0;
    s.connect(bf).connect(g).connect(out); return { s, g };
  };
  const roll = mk('lowpass', 380, 0.7), hiss = mk('highpass', 5200, 0.7);
  // Santa: bells (high noise gated at a trot) and hooves (low thumps)
  const bellsS = c.createBufferSource(); bellsS.buffer = nb; bellsS.loop = true;
  const bf = c.createBiquadFilter(); bf.type = 'bandpass'; bf.frequency.value = 7200; bf.Q.value = 2.5;
  const trot = c.createGain(); trot.gain.value = 0;
  const trotL = c.createOscillator(); trotL.type = 'square'; trotL.frequency.value = 7;
  const trotD = c.createGain(); trotD.gain.value = 0.5; trotL.connect(trotD).connect(trot.gain);
  const santaG = c.createGain(); santaG.gain.value = 0;
  bellsS.connect(bf).connect(trot).connect(santaG).connect(out);
  const hoof = c.createOscillator(); hoof.type = 'sine'; hoof.frequency.value = 70;
  const hoofG = c.createGain(); hoofG.gain.value = 0;
  const hoofL = c.createOscillator(); hoofL.type = 'square'; hoofL.frequency.value = 3.5;
  const hoofD = c.createGain(); hoofD.gain.value = 0.5; hoofL.connect(hoofD).connect(hoofG.gain);
  hoof.connect(hoofG).connect(santaG);
  const all: AudioScheduledSourceNode[] = [o1, o2, roll.s, hiss.s, bellsS, trotL, hoof, hoofL];
  for (const n of all) n.start();
  out.gain.setTargetAtTime(1, c.currentTime, 0.2);
  let lastSet = { speed: -1, throttle: -1, ice: false, santa: -1, boosting: false };
  eng = {
    set: (s) => {
      const t = c.currentTime;
      const v = Math.min(1.4, Math.abs(s.speed) / RUSH.kart.maxSpeed);
      if (Math.abs(v - lastSet.speed) < 0.01 && Math.abs(s.throttle - lastSet.throttle) < 0.05 && s.ice === lastSet.ice && Math.abs(s.santa - lastSet.santa) < 0.02 && s.boosting === lastSet.boosting) return;
      lastSet = { speed: v, throttle: s.throttle, ice: s.ice, santa: s.santa, boosting: s.boosting };
      const on = s.on ? 1 : 0;
      const f = 48 + v * 110 + (s.boosting ? 25 : 0);
      o1.frequency.setTargetAtTime(f, t, 0.08); o2.frequency.setTargetAtTime(f / 2, t, 0.08);
      ef.frequency.setTargetAtTime(320 + Math.max(0, s.throttle) * 900 + v * 500 + (s.boosting ? 600 : 0), t, 0.06);
      eg.gain.setTargetAtTime(on * (s.ride ? 0.012 : 0.028 + Math.max(0, s.throttle) * 0.02 + v * 0.012), t, 0.08);
      roll.g.gain.setTargetAtTime(on * (s.ice || s.ride ? 0.01 : v * 0.07), t, 0.1);
      hiss.g.gain.setTargetAtTime(on * (s.ice ? v * 0.05 : 0), t, 0.1);
      santaG.gain.setTargetAtTime(on * s.santa * 0.16, t, 0.15);
      trotL.frequency.setTargetAtTime(6 + s.santa * 4, t, 0.2); hoofL.frequency.setTargetAtTime(3 + s.santa * 3, t, 0.2);
    },
    stop: () => {
      const t = c.currentTime;
      out.gain.cancelScheduledValues(t); out.gain.setTargetAtTime(0, t, 0.1);
      for (const n of all) n.stop(t + 0.6);
    },
  };
}

let areaGains = [1, 0, 0, 0, 0, 0, 0];
/** Every frame from the controller: start the loops once sound is allowed, follow the kart, stop when off. */
export function rushMix(s: RushMixState): void {
  if (!s.on) { stopRushAudio(); return; }
  if (!amb) startAmbience();
  if (!eng) startEngine();
  eng?.set(s);
  if (amb) {
    const want = areaGains.map((_, i) => (i === s.sec ? 1 : 0));
    if (want.some((w, i) => w !== areaGains[i])) {
      areaGains = want;
      const t = amb.c.currentTime;
      amb.area.forEach((g, i) => g.gain.setTargetAtTime(want[i], t, 1.2));
    }
  }
}

export function stopRushAudio(): void {
  amb?.stop(); amb = null;
  eng?.stop(); eng = null;
  areaGains = [1, 0, 0, 0, 0, 0, 0];
}

/** For tests: which loops are running. */
export function rushAudioState(): { ambience: boolean; engine: boolean } { return { ambience: !!amb, engine: !!eng }; }
