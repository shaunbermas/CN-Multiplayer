// Stage 02 · Agawan Base theme: the notes (owner, 15 Dec 2026: "Change the music that matches the stage of the game
// theme"). An original 16-bar carol in D minor for a Philippine Christmas street at night: a rondalla (bandurria)
// tune in the A section, the same answer on a music box in the B section, a bass that plucks like a guitar, and
// the carollers' percussion: bottle-cap tambourines (tansan) and a tin-can drum (lata). Minor key and a small
// ostinato keep it mysterious; the bells and the carol shape keep it Christmas. No existing carol is quoted.
// Kept free of imports so the unit test can check it without the audio engine.

export type ChordName = 'Dm' | 'Bb' | 'A' | 'Gm';

/** Chord tones around middle C (MIDI) for pads and strums. */
export const CHORD: Record<ChordName, readonly number[]> = { Dm: [62, 65, 69], Bb: [58, 62, 65], A: [57, 61, 64], Gm: [55, 58, 62] };
/** Bass root (MIDI), kept at 98-147 Hz so laptop speakers still play it. */
export const ROOT: Record<ChordName, number> = { Dm: 50, Bb: 46, A: 45, Gm: 43 };

/** Harmony per bar: first half, second half. */
export const HARMONY: readonly (readonly [ChordName, ChordName])[] = [
  ['Dm', 'Dm'], ['Dm', 'Dm'], ['Bb', 'Bb'], ['A', 'A'], ['Gm', 'Gm'], ['Dm', 'Dm'], ['Bb', 'A'], ['Dm', 'Dm'],
  ['Gm', 'Gm'], ['A', 'A'], ['Dm', 'Dm'], ['Bb', 'Bb'], ['Gm', 'Gm'], ['A', 'A'], ['Bb', 'A'], ['Dm', 'Dm'],
];

/** Melody per bar as [start beat, MIDI note, length in beats], 4/4. */
export type Note = readonly [number, number, number];
export const MELODY: readonly (readonly Note[])[] = [
  // A: the rondalla asks
  [[0, 69, 1], [1, 74, 1], [2, 73, 0.5], [2.5, 74, 0.5], [3, 76, 1]],
  [[0, 77, 1.5], [1.5, 76, 0.5], [2, 74, 1], [3, 69, 1]],
  [[0, 70, 1], [1, 74, 1], [2, 77, 1], [3, 76, 0.5], [3.5, 74, 0.5]],
  [[0, 73, 2], [2, 69, 1]],
  [[0, 67, 1], [1, 70, 1], [2, 74, 1.5], [3.5, 72, 0.5]],
  [[0, 69, 1], [1, 65, 1], [2, 62, 1], [3, 65, 0.5], [3.5, 67, 0.5]],
  [[0, 69, 1], [1, 70, 1], [2, 69, 0.5], [2.5, 67, 0.5], [3, 65, 0.5], [3.5, 64, 0.5]],
  [[0, 62, 3]],
  // B: the music box answers, higher and tighter
  [[0, 74, 1], [1, 79, 1], [2, 77, 0.5], [2.5, 76, 0.5], [3, 74, 1]],
  [[0, 76, 1], [1, 73, 1], [2, 69, 2]],
  [[0, 77, 1], [1, 81, 1], [2, 79, 0.5], [2.5, 77, 0.5], [3, 76, 1]],
  [[0, 74, 1.5], [1.5, 77, 0.5], [2, 74, 1], [3, 70, 1]],
  [[0, 67, 1], [1, 70, 0.5], [1.5, 74, 0.5], [2, 79, 1], [3, 77, 1]],
  [[0, 76, 1], [1, 74, 0.5], [1.5, 73, 0.5], [2, 76, 1], [3, 69, 1]],
  [[0, 74, 1], [1, 70, 1], [2, 69, 1], [3, 73, 1]],
  [[0, 74, 3]],
];

/** How the theme is played: lobby (soft, no drums), play, tense (last 30 s and sudden death), held (in a pen). */
export type Mood = 'lobby' | 'play' | 'tense' | 'held';
export const TEMPO: Record<Mood, number> = { lobby: 84, play: 96, tense: 118, held: 96 };

export const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
