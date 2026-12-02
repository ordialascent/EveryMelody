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
 * Format a melody as text. Durations are divided by `beat` (default: the most
 * common note length, so that it reads as 1 beat).
 */
export function formatNotation(melody: Melody, beat?: number): string {
  const unit = beat ?? commonDuration(melody);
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
