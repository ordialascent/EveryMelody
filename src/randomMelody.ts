/**
 * Random melodies that sound like tunes. Every choice is left to chance, but
 * from musical options:
 *
 * - a key (any tonic) and a scale or mode;
 * - a metre (3/4 or 4/4) and two or four bars of rhythm patterns that fill them,
 *   sometimes with triplets;
 * - a form such as ABAC or AABA, so bars come back (some come back moved up
 *   or down the scale: a sequence);
 * - a walk through the scale that mostly moves by step, sometimes leaps,
 *   and ends on the home note, held.
 */
import type { Melody } from './codec';

export type Rand = () => number;

const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

function weighted<T>(r: Rand, xs: readonly (readonly [T, number])[]): T {
  let x = r() * xs.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of xs) if ((x -= w) < 0) return v;
  return xs[xs.length - 1][0];
}

export const SCALES: Record<string, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10],
};
const SCALE_WEIGHTS: [string, number][] = [
  ['major', 5],
  ['minor', 3],
  ['harmonic minor', 1],
  ['dorian', 1],
  ['mixolydian', 1],
  ['major pentatonic', 2],
  ['minor pentatonic', 2],
];

/** Rhythms that fill one bar, in beats. */
const RHYTHMS: Record<number, number[][]> = {
  3: [[1, 1, 1], [2, 1], [1, 2], [1.5, 0.5, 1], [0.5, 0.5, 1, 1], [1, 0.5, 0.5, 1], [0.5, 0.5, 0.5, 0.5, 1]],
  4: [
    [1, 1, 1, 1], [2, 1, 1], [1, 1, 2], [1.5, 0.5, 1, 1], [1, 1, 1.5, 0.5], [0.5, 0.5, 1, 2],
    [1, 0.5, 0.5, 1, 1], [0.5, 0.5, 0.5, 0.5, 1, 1], [2, 2], [3, 1], [1.5, 0.5, 2],
  ],
};
/** Triplets: three notes in the time of two (⅓ + ⅓ + ⅓ = one beat, ⅔ × 3 = two beats). */
const T = 1 / 3;
const H = 2 / 3;
const TRIPLET_RHYTHMS: Record<number, number[][]> = {
  3: [[T, T, T, 1, 1], [1, T, T, T, 1], [T, T, T, T, T, T, 1]],
  4: [[T, T, T, 1, 1, 1], [1, 1, T, T, T, 1], [T, T, T, T, T, T, 2], [H, H, H, 1, 1], [1, 1, H, H, H]],
};
const TRIPLET_ENDINGS: Record<number, number[][]> = {
  3: [[T, T, T, 2]],
  4: [[T, T, T, 1, 2], [H, H, H, 2]],
};
/** Chance that a tune uses triplets at all, and then that a new bar does. */
const TRIPLET_TUNE = 0.3;
const TRIPLET_BAR = 0.45;

/** Rhythms for the last bar: the final note is held. */
const ENDINGS: Record<number, number[][]> = {
  3: [[3], [1, 2], [0.5, 0.5, 2]],
  4: [[4], [2, 2], [1, 1, 2], [1, 3], [0.5, 0.5, 1, 2]],
};

/** Phrase forms: equal letters are the same bar; an apostrophe means "moved along the scale". */
const FORMS: [string[], number][] = [
  [['A', 'B'], 2],
  [['A', "A'"], 1],
  [['A', 'B', 'A', 'C'], 4],
  [['A', 'A', 'B', 'C'], 2],
  [['A', "A'", 'B', 'C'], 2],
  [['A', 'B', "A'", 'C'], 2],
  [['A', 'A', 'B', 'A'], 2],
];

/** How far the tune moves from one note to the next, in scale steps. */
const STEPS: [number, number][] = [
  [0, 3], [1, 6], [-1, 7], [2, 3], [-2, 3], [3, 1], [-3, 1], [4, 1], [-4, 0.7], [7, 0.3], [-7, 0.3],
];
/** Range, in semitones from the home note: a fifth below to a tenth above. */
const LOW = -7;
const HIGH = 16;

export interface RandomTune {
  melody: Melody;
  description: string;
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export function randomTune(r: Rand = Math.random): RandomTune {
  const scaleName = weighted(r, SCALE_WEIGHTS);
  const scale = SCALES[scaleName];
  const n = scale.length;
  const tonic = 57 + Math.floor(r() * 9); // A3 .. F4
  const beats = weighted(r, [[4, 3], [3, 2]] as const);
  const form = weighted(r, FORMS);
  const triplets = r() < TRIPLET_TUNE;
  const offset = (d: number) => 12 * Math.floor(d / n) + scale[((d % n) + n) % n];
  const pitch = (d: number) => tonic + offset(d);
  const inRange = (d: number) => offset(d) >= LOW && offset(d) <= HIGH;
  // Notes of the home chord (root, third, fifth), as scale degrees in the playable range.
  const chordIdx = scale.flatMap((st, i) => ([0, 3, 4, 7].includes(st) ? [i] : []));
  const chord = [-n, 0, n].flatMap((o) => chordIdx.map((i) => o + i)).filter(inRange);
  const nearest = (xs: number[], to: number) => xs.reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a));

  const walk = (from: number, count: number): number[] => {
    const out: number[] = [];
    let d = from;
    for (let i = 0; i < count; i++) {
      let s = weighted(r, STEPS);
      if (!inRange(d + s)) s = -s;
      if (!inRange(d + s)) s = 0;
      d += s;
      out.push(d);
    }
    return out;
  };

  // Bars by letter, generated the first time a letter appears.
  const bars = new Map<string, { rhythm: number[]; degrees: number[] }>();
  const played: { rhythm: number[]; degrees: number[] }[] = [];
  let last = pick(r, [0, 0, ...chordIdx]); // start on a note of the home chord
  form.forEach((letter, i) => {
    const final = i === form.length - 1;
    const base = letter.replace("'", '');
    let bar = bars.get(base);
    if (!bar) {
      const trip = triplets && r() < TRIPLET_BAR;
      const rhythm = pick(r, (trip ? (final ? TRIPLET_ENDINGS : TRIPLET_RHYTHMS) : final ? ENDINGS : RHYTHMS)[beats]);
      const first = i === 0 ? [last] : walk(last, 1);
      bar = { rhythm, degrees: [...first, ...walk(first[0], rhythm.length - 1)] };
      bars.set(base, bar);
    }
    let degrees = bar.degrees;
    if (letter.endsWith("'")) {
      const shift = weighted(r, [[1, 2], [-1, 2], [2, 1], [-2, 1]] as const);
      degrees = degrees.map((d) => d + shift);
      if (!degrees.every(inRange)) degrees = degrees.map((d) => d - 2 * shift);
      if (!degrees.every(inRange)) degrees = bar.degrees;
    }
    degrees = [...degrees];
    if (final) {
      // Land on the home note nearest the note before.
      const before = degrees.length > 1 ? degrees[degrees.length - 2] : last;
      degrees[degrees.length - 1] = nearest([0, n], before);
    } else if (form.length === 4 && i === 1 && r() < 0.6) {
      // Halfway: pause on a note of the home chord (a half cadence).
      degrees[degrees.length - 1] = nearest(chord, degrees[degrees.length - 1]);
    }
    played.push({ rhythm: bar.rhythm, degrees });
    last = degrees[degrees.length - 1];
  });

  const melody: Melody = [];
  played.forEach((bar, i) => {
    bar.rhythm.forEach((dur, j) => {
      const lastOfBar = j === bar.rhythm.length - 1;
      // A breath at the middle of a four-bar tune: a held note gives up its last beat.
      if (lastOfBar && form.length === 4 && i === 1 && dur >= 2 && r() < 0.5) {
        melody.push({ pitch: pitch(bar.degrees[j]), dur: dur - 1 }, { pitch: null, dur: 1 });
      } else melody.push({ pitch: pitch(bar.degrees[j]), dur });
    });
  });

  return {
    melody,
    description: `${NOTE_NAMES[tonic % 12]} ${scaleName}, ${beats}/4${melody.some((e) => Math.abs(e.dur * 3 - Math.round(e.dur * 3)) < 1e-9 && !Number.isInteger(e.dur * 2)) ? ' with triplets' : ''}, ${form.join(' ')}`,
  };
}
