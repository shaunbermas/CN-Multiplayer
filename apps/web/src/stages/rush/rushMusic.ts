// Jingle Rush music (owner 15 Dec 2026, 8:50 PM Manila: "Change the music that matches the stage of the game theme").
// An original, bouncy candyland Christmas kart-race tune, synthesised with the Web Audio API like every other
// sound in the game (decision B: code-made, nothing to download or license). It is not an existing song or carol.
//
//   152 BPM in F major, 32 bars (about 50 s) after a 2-bar intro, looping A A' B A:
//     lead      a glockenspiel / celesta bell melody (candy sparkle) doubled softly by a triangle for body
//     chords    short "pah" stabs on the off-beats, square through a low-pass (the oom-pah of a fairground)
//     bass      bouncy root / fifth on every beat
//     drums     a soft kick on 1 and 3, a short clap on 2 and 4, tonal sleigh-bell pings off the beat (no hiss)
//   Plays all through Jingle Rush (lobby and briefing quieter, the race full, results soft). In the final 30 seconds
//   the tempo lifts 8% and a sparkling counter-arpeggio joins in. Everything goes through one gain on the shared ui
//   bus (no hall reverb: it keeps the beat crisp), so mute and the volume setting apply and it fades in and out.
import { audioCore } from '../../game/audio.ts';

export const BPM = 152;
/** MIDI note to Hz. */
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

// Melody: eight eighth-notes per bar. 0 = rest, -1 = hold the previous note.
const A1 = [
  [72, 0, 69, 72, 77, -1, 76, 74], [74, -1, 69, 74, 77, -1, -1, 0], [74, 0, 70, 74, 72, 70, 69, 70], [72, -1, 67, -1, 64, -1, 67, 0],
  [72, 0, 69, 72, 77, -1, 79, 81], [81, -1, 76, -1, 72, -1, 76, 0], [74, -1, 77, 74, 72, -1, 76, 79], [77, -1, -1, -1, 72, 0, 77, 0],
];
const A2 = A1.slice(0, 7).concat([[77, -1, 76, 74, 72, -1, 69, 67]]); // A': the last bar runs down into B
const B = [
  [70, 74, 77, 74, 70, 74, 77, -1], [77, -1, 72, -1, 69, -1, 72, 0], [70, 74, 79, 74, 70, 74, 79, -1], [79, -1, 76, -1, 72, -1, 67, 0],
  [74, 77, 82, -1, 81, 79, 77, -1], [76, 77, 72, -1, 69, -1, 72, 0], [70, -1, 74, -1, 76, -1, 79, -1], [77, -1, -1, -1, 0, 0, 0, 0],
];
// Chords per bar (two halves of the bar each): root MIDI (bass octave 2-3) and the triad.
const F = [53, [65, 69, 72]], Dm = [50, [62, 65, 69]], Bb = [46, [62, 65, 70]], C = [48, [64, 67, 72]], Am = [45, [64, 69, 72]], Gm = [43, [62, 67, 70]];
type Ch = typeof F;
const CA: [Ch, Ch][] = [[F, F], [Dm, Dm], [Bb, Bb], [C, C], [F, F], [Am, Am], [Bb, C], [F, F]];
const CB: [Ch, Ch][] = [[Bb, Bb], [F, F], [Gm, Gm], [C, C], [Bb, Bb], [F, F], [Gm, C], [F, F]];
const SONG: { mel: number[][]; ch: [Ch, Ch][] }[] = [{ mel: A1, ch: CA }, { mel: A2, ch: CA }, { mel: B, ch: CB }, { mel: A1, ch: CA }];
const BARS = SONG.length * 8;

export type RushMusicMode = 'lobby' | 'race' | 'final' | 'results' | 'off';
const LEVEL: Record<RushMusicMode, number> = { lobby: 0.5, race: 0.85, final: 0.95, results: 0.32, off: 0 };

let state: {
  c: AudioContext; out: GainNode; timer: ReturnType<typeof setInterval>;
  next: number; step: number; mode: RushMusicMode;
} | null = null;

function voice(c: BaseAudioContext, out: AudioNode, type: OscillatorType, f: number, t: number, dur: number, gain: number, attack = 0.004, cutoff = 0): void {
  const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  if (cutoff) { const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff; o.connect(lp).connect(g); } else o.connect(g);
  g.connect(out);
  o.start(t); o.stop(t + dur + 0.02);
}

function hiss(c: BaseAudioContext, out: AudioNode, buf: AudioBuffer, t: number, dur: number, gain: number, type: BiquadFilterType, freq: number, q = 1): void {
  const s = c.createBufferSource(); s.buffer = buf; s.playbackRate.value = 0.95 + Math.random() * 0.1;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
}

/** A glockenspiel-like bell: fundamental and the bright 2.76 partial, decaying fast; a soft triangle body. */
function bell(c: BaseAudioContext, out: AudioNode, m: number, t: number, len: number, g: number): void {
  const f = hz(m);
  voice(c, out, 'sine', f, t, Math.max(0.5, len + 0.3), g);
  voice(c, out, 'sine', f * 2.76, t, 0.18, g * 0.16, 0.002);
  voice(c, out, 'triangle', f, t, len * 0.95, g * 0.35, 0.02);
}

/** A sleigh-bell ping: two detuned high sines, very short. */
function jingleBell(c: BaseAudioContext, out: AudioNode, t: number, g: number): void {
  voice(c, out, 'sine', 2637 + Math.random() * 60, t, 0.06, g, 0.002);
  voice(c, out, 'sine', 3520 + Math.random() * 80, t + 0.012, 0.05, g * 0.7, 0.002);
}

/** An off-beat chord stab: the triad's squares share one filter and one envelope (fewer audio nodes per beat). */
function chord(c: BaseAudioContext, out: AudioNode, fs: number[], t: number, dur: number, gain: number): void {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
  lp.connect(g).connect(out);
  for (const f of fs) { const o = c.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(f, t); o.connect(lp); o.start(t); o.stop(t + dur + 0.02); }
}

/** Schedule one eighth-note step (`i` counts from the start: two intro bars, then the song loop). */
export function play(c: BaseAudioContext, out: AudioNode, buf: AudioBuffer, i: number, t: number, e: number, final: boolean): void {
  const intro = i < 16;
  const k = intro ? 0 : (i - 16) % (BARS * 8);
  const bar = Math.floor(k / 8), pos = k % 8;
  const part = SONG[Math.floor(bar / 8)];
  const [ch1, ch2] = part.ch[bar % 8];
  const ch = pos < 4 ? ch1 : ch2;
  const beat = pos % 2 === 0;
  // drums
  if (pos === 0 || pos === 4) voice(c, out, 'sine', 110, t, 0.22, 0.42, 0.002);
  if (pos === 2 || pos === 6) hiss(c, out, buf, t, 0.07, 0.09, 'bandpass', 1500, 0.9); // a short clap
  // sleigh bells: tiny tonal pings off the beat, not noise (owner 15 Dec 2026: no static or hiss under the race)
  if (!beat) jingleBell(c, out, t, 0.02);
  if (final && beat) jingleBell(c, out, t, 0.012);
  // bass: root on 1 and 3, fifth on 2 and 4 (a bouncy oom)
  if (beat) {
    const root = ch[0] as number, f = hz(pos === 2 || pos === 6 ? root + 7 : root);
    voice(c, out, 'triangle', f, t, e * 1.6, 0.26, 0.006);
    voice(c, out, 'square', f, t, e * 0.9, 0.035, 0.006, 600);
  } else if (!intro) {
    // pah: chord stab on the off-beat
    chord(c, out, (ch[1] as number[]).map((n) => hz(n - 12)), t, e * 0.7, 0.018);
  }
  if (intro) {
    if (i >= 8 && pos % 2 === 0) bell(c, out, [65, 69, 72, 77][(pos / 2) % 4] + 12, t, e, 0.05); // a twinkly run-in
    return;
  }
  // lead
  const mel = part.mel[bar % 8];
  const n = mel[pos];
  if (n > 0) {
    let len = 1;
    while (pos + len < 8 && mel[pos + len] === -1) len++;
    bell(c, out, n, t, len * e, 0.085);
  }
  // final 30 s: a sparkling counter-arpeggio two octaves up, 16ths
  if (final) {
    const tri = ch[1] as number[];
    for (let h = 0; h < 2; h++) voice(c, out, 'sine', hz(tri[(pos * 2 + h) % 3] + 24), t + h * e * 0.5, 0.12, 0.022);
  }
}

/** Start or follow the music for the current phase. Called often (cheap when nothing changes). */
export function rushMusic(mode: RushMusicMode): void {
  if (mode === 'off') { stopRushMusic(); return; }
  const core = audioCore();
  if (!core) return; // locked or muted: nothing to schedule (the master is silent anyway)
  if (!state) {
    const { c, bus, noise: buf } = core;
    const out = c.createGain(); out.gain.value = 0.0001; out.connect(bus('ui'));
    const s = { c, out, timer: 0 as unknown as ReturnType<typeof setInterval>, next: c.currentTime + 0.1, step: 0, mode };
    s.timer = setInterval(() => {
      if (!audioCore()) { s.next = Math.max(s.next, c.currentTime + 0.05); return; }
      const e = 60 / (BPM * (s.mode === 'final' ? 1.08 : 1)) / 2;
      while (s.next < c.currentTime + 0.18) {
        if (s.next >= c.currentTime - 0.02) play(c, out, buf, s.step, s.next, e, s.mode === 'final');
        s.step++; s.next += e;
      }
    }, 30);
    state = s;
    out.gain.exponentialRampToValueAtTime(LEVEL[mode], c.currentTime + 1.5);
    return;
  }
  if (state.mode !== mode) {
    state.mode = mode;
    const t = state.c.currentTime;
    state.out.gain.cancelScheduledValues(t);
    state.out.gain.setTargetAtTime(LEVEL[mode], t, 0.6);
  }
}

export function stopRushMusic(): void {
  if (!state) return;
  const s = state; state = null;
  clearInterval(s.timer);
  const t = s.c.currentTime;
  s.out.gain.cancelScheduledValues(t);
  s.out.gain.setTargetAtTime(0.0001, t, 0.25);
  setTimeout(() => s.out.disconnect(), 1500);
}

/** For tests: is the music running, and in which mode. */
export function rushMusicState(): { music: boolean; mode: RushMusicMode } { return { music: !!state, mode: state?.mode ?? 'off' }; }
