/**
 * Melody model and canonical form.
 *
 * A melody is a list of events: notes (a pitch) and rests (no pitch), each with
 * a duration. Pitch is a MIDI note number (60 = middle C, 69 = A440); durations
 * are in any unit you like (beats, seconds-at-a-tempo, ticks...).
 *
 * The *canonical form* keeps only what makes a melody that melody:
 *  - the pitch STEPS between consecutive notes (so it is the same melody in any key),
 *  - the RATIOS of durations (so it is the same melody at any tempo),
 *  - the rests between notes (leading/trailing silence is dropped).
 */

export interface MelodyEvent {
  /** MIDI note number, or null for a rest. */
  pitch: number | null;
  /** Duration, > 0, in any consistent unit. */
  dur: number;
}

export type Melody = MelodyEvent[];

export interface CanonicalNote {
  /** Semitones from the previous note (0 for the first note). */
  step: number;
  /** Length of the note in units (integer >= 1). */
  dur: number;
  /** Silence after the note in units (integer >= 0). 0 for the last note. */
  rest: number;
}

export type Canonical = CanonicalNote[];

export function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Best rational approximation p/q of x with q <= maxDen (continued fractions). */
export function toFraction(x: number, maxDen = 96): [number, number] {
  if (!isFinite(x) || x <= 0) throw new Error(`Invalid duration: ${x}`);
  let [h0, h1, k0, k1] = [0, 1, 1, 0];
  let v = x;
  for (let i = 0; i < 64; i++) {
    const a = Math.floor(v);
    const h2 = a * h1 + h0;
    const k2 = a * k1 + k0;
    if (k2 > maxDen) break;
    [h0, h1, k0, k1] = [h1, h2, k1, k2];
    const frac = v - a;
    if (frac < 1e-9) break;
    v = 1 / frac;
  }
  if (h1 === 0) return [1, maxDen]; // tiny value: clamp to the finest grid
  return [h1, k1];
}

/** Scale positive (possibly fractional) values to the smallest integers with the same ratios. */
export function toIntegerRatios(values: number[]): number[] {
  if (values.length === 0) return [];
  const fracs = values.map((v) => toFraction(v));
  let lcm = 1;
  for (const [, q] of fracs) lcm = (lcm / gcd(lcm, q)) * q;
  const ints = fracs.map(([p, q]) => (p * lcm) / q);
  const g = ints.reduce((acc, n) => gcd(acc, n), 0) || 1;
  return ints.map((n) => Math.round(n / g));
}

/** Reduce a melody to canonical form. Throws if it contains no notes. */
export function canonicalize(melody: Melody): Canonical {
  // Merge consecutive rests, drop leading/trailing rests.
  const events: MelodyEvent[] = [];
  for (const e of melody) {
    if (!(e.dur > 0)) continue;
    const last = events[events.length - 1];
    if (e.pitch === null && last && last.pitch === null) last.dur += e.dur;
    else events.push({ pitch: e.pitch === null ? null : Math.round(e.pitch), dur: e.dur });
  }
  while (events.length && events[0].pitch === null) events.shift();
  while (events.length && events[events.length - 1].pitch === null) events.pop();
  if (events.length === 0) throw new Error('A melody needs at least one note.');

  const ints = toIntegerRatios(events.map((e) => e.dur));
  const out: Canonical = [];
  let prev: number | null = null;
  events.forEach((e, i) => {
    if (e.pitch === null) {
      out[out.length - 1].rest += ints[i];
      return;
    }
    out.push({ step: prev === null ? 0 : e.pitch - prev, dur: ints[i], rest: 0 });
    prev = e.pitch;
  });
  return out;
}

/** Make a canonical melody's durations have gcd 1 (used to normalise decoded aliases). */
export function normalizeCanonical(c: Canonical): Canonical {
  const g = c.reduce((acc, n) => gcd(gcd(acc, n.dur), n.rest), 0) || 1;
  const out = c.map((n) => ({ step: n.step, dur: n.dur / g, rest: n.rest / g }));
  if (out.length) {
    out[0].step = 0;
    out[out.length - 1].rest = 0;
  }
  return out;
}

/** Turn a canonical melody back into concrete events, starting at `startPitch`. */
export function realize(c: Canonical, startPitch = 60): Melody {
  const out: Melody = [];
  let pitch = startPitch;
  c.forEach((n, i) => {
    pitch = i === 0 ? startPitch : pitch + n.step;
    out.push({ pitch, dur: n.dur });
    if (n.rest > 0) out.push({ pitch: null, dur: n.rest });
  });
  return out;
}

export function canonicalEquals(a: Canonical, b: Canonical): boolean {
  return (
    a.length === b.length &&
    a.every((n, i) => n.step === b[i].step && n.dur === b[i].dur && n.rest === b[i].rest)
  );
}
