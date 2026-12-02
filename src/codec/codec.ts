/**
 * Melody <-> name codec.
 *
 * encode(melody) always produces the same name for the same melody (in any key,
 * at any tempo), and decode(name) gives that melody back. Different melodies
 * never share a name.
 *
 * decode() is deliberately lenient: any pronounceable string that follows the
 * syllable rules decodes to *some* melody, even if it is not the name the
 * encoder would produce (e.g. all durations doubled). Such strings are
 * "aliases"; DecodeResult.canonicalName tells you the real name.
 */

import {
  BASE_C,
  BASE_V,
  CODAS,
  MAX_STEP,
  MOD_DURATION,
  MOD_OCTAVE,
  MOD_REST,
  VOWELS,
  VOWEL_LETTERS,
  ALL_ONSETS,
  describeStep,
  onsetToStep,
  stepToOnset,
} from './tables';
import { canonicalize, normalizeCanonical, type Canonical, type CanonicalNote, type Melody } from './melody';

export type SyllableKind = 'main' | 'octave' | 'duration' | 'rest';

export interface Syllable {
  text: string;
  onset: string;
  vowel: string;
  coda: string;
  kind: SyllableKind;
  /** Index of the note this syllable belongs to. */
  note: number;
}

export interface NoteSpelling {
  note: CanonicalNote;
  syllables: Syllable[];
  text: string;
  /** Plain-English explanation, e.g. "up a fifth, 2 units, then a 1-unit rest". */
  meaning: string;
}

export class NameError extends Error {
  constructor(
    message: string,
    /** Character index in the cleaned (lower-case letters only) name. */
    public readonly position: number,
  ) {
    super(message);
    this.name = 'NameError';
  }
}

// ---------------------------------------------------------------------------
// Bijective base-B numerals (digits 1..B), so every count has exactly one spelling.

function toBijective(q: number, base: number): number[] {
  const digits: number[] = [];
  while (q > 0) {
    q -= 1;
    digits.unshift(q % base);
    q = Math.floor(q / base);
  }
  return digits; // each digit in 0..base-1 (meaning 1..base)
}

function fromBijective(digits: number[], base: number): number {
  let q = 0;
  for (const d of digits) {
    q = q * base + (d + 1);
    if (q > Number.MAX_SAFE_INTEGER / base) throw new Error('Number too large');
  }
  return q;
}

// ---------------------------------------------------------------------------
// Encoding

export function describeNote(n: CanonicalNote, index: number): string {
  const parts: string[] = [];
  parts.push(index === 0 ? 'first note' : describeStep(n.step));
  parts.push(`${n.dur} unit${n.dur === 1 ? '' : 's'} long`);
  if (n.rest > 0) parts.push(`then ${n.rest} unit${n.rest === 1 ? '' : 's'} of silence`);
  return parts.join(', ');
}

export function spellNote(n: CanonicalNote, index: number): NoteSpelling {
  if (!Number.isInteger(n.step) || !Number.isInteger(n.dur) || !Number.isInteger(n.rest) || n.dur < 1 || n.rest < 0) {
    throw new Error(`Invalid canonical note: ${JSON.stringify(n)}`);
  }
  // Pitch step -> onset (+ octave modifiers for leaps beyond an octave).
  let onset = '';
  let octaves = 0;
  if (index > 0) {
    const m = Math.abs(n.step);
    if (m === 0) onset = stepToOnset(0);
    else {
      const base = ((m - 1) % MAX_STEP) + 1;
      octaves = Math.floor((m - 1) / MAX_STEP);
      onset = stepToOnset(Math.sign(n.step) * base);
    }
  } else if (n.step !== 0) {
    // The first note's step is meaningless (transposition); ignore it.
  }
  // Duration -> vowel (+ duration modifiers).
  const dIdx = (n.dur - 1) % BASE_V;
  const dMore = Math.floor((n.dur - 1) / BASE_V);
  // Rest -> coda (+ rest modifiers).
  const rIdx = n.rest % BASE_C;
  const rMore = Math.floor(n.rest / BASE_C);

  const syl: Syllable[] = [{ text: '', onset, vowel: VOWELS[dIdx], coda: '', kind: 'main', note: index }];
  const addMods = (q: number, modOnset: string, kind: SyllableKind) => {
    for (const d of toBijective(q, BASE_V)) syl.push({ text: '', onset: modOnset, vowel: VOWELS[d], coda: '', kind, note: index });
  };
  addMods(octaves, MOD_OCTAVE, 'octave');
  addMods(dMore, MOD_DURATION, 'duration');
  addMods(rMore, MOD_REST, 'rest');
  // The silence after the note closes the note's last syllable.
  syl[syl.length - 1].coda = CODAS[rIdx];
  for (const s of syl) s.text = s.onset + s.vowel + s.coda;
  return { note: n, syllables: syl, text: syl.map((s) => s.text).join(''), meaning: describeNote(n, index) };
}

/**
 * Decide where to put spaces. Spaces carry no information (decode ignores
 * them); they just make long names readable. A word ends after a rest, after a
 * long note once the word has two notes, or after four notes.
 */
export function wordBreaks(c: Canonical): boolean[] {
  const counts = new Map<number, number>();
  for (const n of c) counts.set(n.dur, (counts.get(n.dur) ?? 0) + 1);
  let mode = c[0]?.dur ?? 1;
  for (const [d, k] of counts) if (k > (counts.get(mode) ?? 0) || (k === counts.get(mode) && d < mode)) mode = d;

  const breaks: boolean[] = [];
  let inWord = 0;
  c.forEach((n, i) => {
    inWord++;
    const last = i === c.length - 1;
    const brk = !last && (n.rest > 0 || (inWord >= 2 && n.dur >= 2 * mode) || inWord >= 4);
    breaks.push(brk);
    if (brk) inWord = 0;
  });
  return breaks;
}

function titleCase(w: string): string {
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export interface Encoded {
  name: string;
  canonical: Canonical;
  notes: NoteSpelling[];
  /** Words, each a list of note indices. */
  words: number[][];
}

export function encodeCanonical(canonical: Canonical): Encoded {
  const c = normalizeCanonical(canonical);
  const notes = c.map((n, i) => spellNote(n, i));
  const breaks = wordBreaks(c);
  const words: number[][] = [[]];
  notes.forEach((_, i) => {
    words[words.length - 1].push(i);
    if (breaks[i]) words.push([]);
  });
  const name = words.map((w) => titleCase(w.map((i) => notes[i].text).join(''))).join(' ');
  return { name, canonical: c, notes, words };
}

/** Name a melody. */
export function encode(melody: Melody): Encoded {
  return encodeCanonical(canonicalize(melody));
}

export function nameOf(melody: Melody): string {
  return encode(melody).name;
}

// ---------------------------------------------------------------------------
// Decoding

/** Lower-case and strip everything that is not a letter (spaces, hyphens, punctuation). */
export function cleanName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

const VOWEL_INDEX = new Map<string, number>(VOWELS.map((v, i) => [v, i]));
const CODA_INDEX = new Map<string, number>(CODAS.map((c, i) => [c, i]));
const ONSET_SET = new Set(ALL_ONSETS);

/** Split a cleaned name into syllables (onset, vowel, coda). */
export function syllabify(s: string): Omit<Syllable, 'kind' | 'note' | 'text'>[] {
  if (!s) throw new NameError('Type a name.', 0);
  // Alternate consonant / vowel runs.
  const runs: { text: string; vowel: boolean; pos: number }[] = [];
  for (let i = 0; i < s.length; ) {
    const v = VOWEL_LETTERS.has(s[i]);
    let j = i;
    while (j < s.length && VOWEL_LETTERS.has(s[j]) === v) j++;
    runs.push({ text: s.slice(i, j), vowel: v, pos: i });
    i = j;
  }
  if (!runs[0].vowel) {
    throw new NameError(`Names start with a vowel (the first note has no step to spell), but this starts with "${runs[0].text}".`, 0);
  }
  const out: { onset: string; vowel: string; coda: string }[] = [];
  let onset = '';
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    if (run.vowel) {
      if (!VOWEL_INDEX.has(run.text)) {
        throw new NameError(`"${run.text}" is not one of the vowels (${VOWELS.join(', ')}).`, run.pos);
      }
      out.push({ onset, vowel: run.text, coda: '' });
      onset = '';
      continue;
    }
    const isLast = r === runs.length - 1;
    if (isLast) {
      if (!CODA_INDEX.has(run.text)) {
        throw new NameError(`A name can't end in "${run.text}"; endings are ${CODAS.filter(Boolean).join(', ')}.`, run.pos);
      }
      out[out.length - 1].coda = run.text;
      continue;
    }
    // Split the cluster into coda (of the previous syllable) + onset (of the next).
    let found = false;
    for (let k = 0; k < run.text.length; k++) {
      const coda = run.text.slice(0, k);
      const ons = run.text.slice(k);
      if (CODA_INDEX.has(coda) && ONSET_SET.has(ons)) {
        out[out.length - 1].coda = coda;
        onset = ons;
        found = true;
        break; // tables are checked (in tests) so that at most one split exists
      }
    }
    if (!found) throw new NameError(`Can't read the consonants "${run.text}".`, run.pos);
  }
  return out;
}

export interface Decoded {
  /** The melody exactly as spelled (may be an alias, e.g. with doubled durations). */
  spelled: Canonical;
  /** The melody in canonical form. */
  canonical: Canonical;
  syllables: Syllable[];
  /** The name the encoder gives this melody. */
  canonicalName: string;
  /** True when the input already is the canonical name (ignoring case and spacing). */
  isCanonical: boolean;
}

export function decode(name: string): Decoded {
  const s = cleanName(name);
  const raw = syllabify(s);
  const syllables: Syllable[] = [];
  const spelled: Canonical = [];
  // Per note accumulators.
  let octDigits: number[] = [];
  let durDigits: number[] = [];
  let restDigits: number[] = [];
  let pos = 0;
  const finishNote = () => {
    const n = spelled[spelled.length - 1];
    if (!n) return;
    if (octDigits.length) {
      const extra = fromBijective(octDigits, BASE_V) * MAX_STEP;
      n.step += Math.sign(n.step) * extra;
    }
    n.dur += fromBijective(durDigits, BASE_V) * BASE_V;
    n.rest += fromBijective(restDigits, BASE_V) * BASE_C;
    octDigits = [];
    durDigits = [];
    restDigits = [];
  };

  raw.forEach((r, i) => {
    const text = r.onset + r.vowel + r.coda;
    const vIdx = VOWEL_INDEX.get(r.vowel)!;
    const cIdx = CODA_INDEX.get(r.coda)!;
    let kind: SyllableKind = 'main';
    const step = i === 0 ? 0 : onsetToStep(r.onset);
    if (step !== undefined) {
      finishNote();
      spelled.push({ step, dur: vIdx + 1, rest: cIdx });
    } else {
      const n = spelled[spelled.length - 1];
      if (r.onset === MOD_OCTAVE) {
        kind = 'octave';
        if (spelled.length === 1 || n.step === 0) {
          throw new NameError(
            `"${text}" adds an octave to a leap, but ${spelled.length === 1 ? 'the first note has no leap' : 'the note before it repeats its pitch'}.`,
            pos,
          );
        }
        octDigits.push(vIdx);
      } else if (r.onset === MOD_DURATION) {
        kind = 'duration';
        durDigits.push(vIdx);
      } else if (r.onset === MOD_REST) {
        kind = 'rest';
        restDigits.push(vIdx);
      } else {
        throw new NameError(`Unknown onset "${r.onset}".`, pos);
      }
      n.rest += cIdx;
    }
    syllables.push({ text, ...r, kind, note: spelled.length - 1 });
    pos += text.length;
  });
  finishNote();

  const enc = encodeCanonical(spelled);
  return {
    spelled,
    canonical: enc.canonical,
    syllables,
    canonicalName: enc.name,
    isCanonical: cleanName(enc.name) === s,
  };
}
