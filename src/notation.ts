/**
 * A tiny text notation for melodies.
 *
 *   C4 D4 E4:2 r G4:1/2 A#4:1.5 Bb3
 *
 * Each token is a pitch (letter, optional # or b, optional octave; default 4)
 * or a rest (r, -, _), optionally followed by :duration in beats (default 1).
 * Durations may be integers, decimals or fractions. Commas and bar lines (|)
 * are ignored, so you can paste "C4 D4 E4 | F4 G4".
 */

import { gcd, toFraction, type Melody } from './codec/melody';

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  return SHARP_NAMES[pc] + (Math.floor(midi / 12) - 1);
}

export function nameToMidi(name: string): number {
  const m = /^([a-gA-G])([#♯]{1,2}|[b♭]{1,2})?(-?\d+)?$/.exec(name.trim());
  if (!m) throw new Error(`"${name}" is not a pitch (try C4, F#3, Bb5).`);
  let pc = LETTERS[m[1].toLowerCase()];
  for (const ch of m[2] ?? '') pc += ch === '#' || ch === '♯' ? 1 : -1;
  const octave = m[3] === undefined ? 4 : parseInt(m[3], 10);
  return 12 * (octave + 1) + pc;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function parseDuration(s: string): number {
  const t = s.trim();
  let v: number;
  if (/^\d+\/\d+$/.test(t)) {
    const [p, q] = t.split('/').map(Number);
    v = p / q;
  } else if (/^\d*\.?\d+$/.test(t)) v = parseFloat(t);
  else throw new Error(`"${s}" is not a duration (try 1, 2, 0.5 or 1/3).`);
  if (!(v > 0)) throw new Error(`Durations must be positive (got "${s}").`);
  return v;
}

export function parseNotation(text: string): Melody {
  const tokens = text
    .replace(/[,|]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return tokens.map((tok) => {
    const [p, d] = tok.split(':');
    const dur = d === undefined ? 1 : parseDuration(d);
    if (/^(r|rest|-|_)$/i.test(p)) return { pitch: null, dur };
    return { pitch: nameToMidi(p), dur };
  });
}

function formatDur(x: number): string {
  if (Math.abs(x - 1) < 1e-9) return '';
  const [p, q] = toFraction(x, 48);
  const g = gcd(p, q);
  return ':' + (q / g === 1 ? `${p / g}` : `${p / g}/${q / g}`);
}

/**
 * Format a melody as text. Durations are divided by `beat` (default: see
 * beatLength, so the most common note reads as 1 beat, or triplets as ⅓ or ⅔).
 */
export function formatNotation(melody: Melody, beat?: number): string {
  const unit = beat ?? beatLength(melody);
  return melody.map((e) => (e.pitch === null ? 'r' : midiToName(e.pitch)) + formatDur(e.dur / unit)).join(' ');
}

/** The most common note duration (ties -> shorter). */
export function commonDuration(melody: Melody): number {
  const counts = new Map<number, number>();
  for (const e of melody) if (e.pitch !== null) counts.set(e.dur, (counts.get(e.dur) ?? 0) + 1);
  let best = 1;
  let bestN = -1;
  for (const [d, n] of counts) if (n > bestN || (n === bestN && d < best)) [best, bestN] = [d, n];
  return best;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));
const whole = (x: number) => near(x, Math.round(x));
/** A plain length in beats: whole beats, halves, quarters or eighths (dots included: 3/2, 7/4…). */
const plain = (x: number) => whole(x * 8);
/** Tuplets: n notes in the time of a power of two (⅓, ⅕, ⅐ … of a beat, or ⅔, ⅖ …). */
const TUPLETS = [3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15];
const tuplet = (x: number) => TUPLETS.some((n) => whole(x * n));
/** The typical length (geometric mean). */
const geoMean = (xs: number[]) => Math.exp(xs.reduce((a, x) => a + Math.log(x), 0) / xs.length);

/**
 * Do these lengths read well with a beat of `b`? Every note must be a plain
 * length or a tuplet note, and tuplet notes must come in runs that fill whole
 * beats (⅓ ⅓ ⅓, ⅕ × 5, ⅔ ⅔ ⅔ …), each group of equal notes.
 */
function readsWell(lengths: number[], b: number): { ok: boolean; tuplets: boolean } {
  let run = 0;
  let runNote = 0;
  let tuplets = false;
  for (const d of lengths) {
    const x = d / b;
    if (plain(x)) {
      if (!whole(run)) return { ok: false, tuplets };
      run = 0;
    } else if (tuplet(x)) {
      // A group is equal notes (⅓ ⅓ ⅓, not ⅔ ⅓): a new group may start once the last one is full.
      if (run > 0 && !near(x, runNote) && !whole(run)) return { ok: false, tuplets };
      if (whole(run)) run = 0;
      run += x;
      runNote = x;
      tuplets = true;
    } else return { ok: false, tuplets };
  }
  return { ok: whole(run), tuplets };
}

/**
 * The length to call one beat when writing out a melody whose beat isn't
 * known, such as one read from a name (a name keeps only the ratios between
 * lengths, so this is a choice of spelling, not of melody). Some ratios fit
 * two spellings (1 1 1 3 is three quarters and a dotted half, or a triplet
 * and a beat); this picks one.
 *
 * 1. If the tune has tuplets, take a beat that writes them as ⅓, ⅕, ⅐ … (or
 *    ⅔, ⅖ …) and everything else as plain lengths; of those, the one nearest
 *    the other notes.
 * 2. Otherwise, among beats that keep every length plain, take the one nearest
 *    the typical note, so dotted rhythms read as 3/2 1/2, not 3 1.
 * 3. If nothing fits, the most common length.
 */
export function beatLength(melody: Melody): number {
  const lengths = melody.map((e) => e.dur);
  const notes = melody.filter((e) => e.pitch !== null).map((e) => e.dur);
  if (!notes.length) return 1;
  const u = commonDuration(melody);
  const distinct = [...new Set(notes)];
  // Tuplets: some length is 1/n (or 2/n) of the beat. Of the beats that work,
  // take the one nearest the tune's other (plain) notes. Groups that span two
  // beats are fine for triplets (⅔ ⅔ ⅔) but rare otherwise (⅖ × 5): avoid those.
  const score = (b: number) => {
    const others = notes.filter((x) => plain(x / b));
    if (!others.length) return Infinity;
    const odd = notes.some((x) => !plain(x / b) && !whole((x / b) * 3) && !TUPLETS.some((n) => near((x / b) * n, 1)));
    return Math.abs(Math.log2(geoMean(others) / b)) + (odd ? 2 : 0);
  };
  let best = 0;
  for (const d of distinct)
    for (const n of TUPLETS)
      for (const b of [d * n, (d * n) / 2]) {
        const r = readsWell(lengths, b);
        if (!r.ok || !r.tuplets || score(b) === Infinity) continue;
        if (!best || score(b) < score(best) - 1e-9 || (Math.abs(score(b) - score(best)) < 1e-9 && b < best)) best = b;
      }
  if (best) return best;
  // Plain: power-of-two multiples of the most common length, nearest the typical note.
  const mid = geoMean(notes);
  const plainBeats = [0.25, 0.5, 1, 2, 4].map((k) => u * k).filter((b) => readsWell(lengths, b).ok && !readsWell(lengths, b).tuplets);
  if (!plainBeats.length) return u;
  return plainBeats.reduce((a, b) => (Math.abs(Math.log2(mid / b)) < Math.abs(Math.log2(mid / a)) - 1e-9 ? b : a));
}
