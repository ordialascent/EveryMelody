/**
 * Word-level morphology: how one word spells a stretch of melody.
 *
 *   stem       syllables: onset = step from the previous note, vowel = length,
 *              coda = silence after. The first word of a name starts with a
 *              vowel; every other stem starts with the step from the note before.
 *   -za        every note of the stem except the last is sung twice
 *   -Cy        the last block again, starting C away from where it started
 *              (-ly same pitch, -dy up a whole tone, -dry down a whole tone...)
 *   vV         the phrase V back (vi = previous, va = 2 back, ve = 3 back...)
 *   vV-Ce      ... transposed by C          ul-vV  ... upside down
 *   ir-vV      ... backwards
 *   any coda   silence at that point
 *
 * What counts as "a phrase back" is decided by the syntax (syntax.ts).
 */

import {
  ANA_HEAD,
  BASE_C,
  BARE_ONSETS,
  BASE_V,
  CODAS,
  COPY_NUC,
  DOWN_ONSETS,
  MAX_STEP,
  MOD_DURATION,
  MOD_OCTAVE,
  MOD_REST,
  PRE_INV,
  PRE_RETRO,
  SAME_ONSET,
  TRANS_NUC,
  UP_ONSETS,
  VOWELS,
  ZZLE,
  describeStep,
  digitFor,
  vowelFor,
  onsetToStep,
  stepToOnset,
} from './tables';

// ---------------------------------------------------------------------------
// Types

/** A note with absolute pitch (first note of the melody = 0). */
export interface Note {
  pitch: number;
  dur: number;
  /** Silence after this note. */
  rest: number;
}

export interface Copy {
  /** Transposition of this block relative to the previous block's first note. */
  t: number;
  /** Silence after this block. */
  rest: number;
}

export interface StemPlan {
  kind: 'stem';
  /** Step from the previous word's last note; null for the first word. */
  junction: number | null;
  /** Steps (first ignored), durations and inner rests of the stem's notes. */
  notes: { step: number; dur: number; rest: number }[];
  zzle: boolean;
  /** Silence after the stem block. */
  endRest: number;
  copies: Copy[];
}

export interface AnaPlan {
  kind: 'ana';
  /** How many words back (1 = previous word). */
  dist: number;
  inv: boolean;
  retro: boolean;
  /** Transposition relative to the (transformed) referenced word. */
  t: number;
  endRest: number;
  copies: Copy[];
}

export type WordPlan = StemPlan | AnaPlan;

export type MorphKind = 'note' | 'zzle' | 'copy' | 'ana' | 'trans' | 'prefix' | 'and' | 'on';

export interface Morpheme {
  text: string;
  kind: MorphKind;
  /** Short label, e.g. "↑7 · 2" or "again". */
  label: string;
  /** Full explanation. */
  gloss: string;
  /** Indices (into the whole melody) of the notes this morpheme produces. */
  notes: number[];
}

export interface WordAnalysis {
  text: string;
  /** null for function words. */
  plan: WordPlan | null;
  morphemes: Morpheme[];
  /** [first, last+1) note indices of this word. */
  range: [number, number];
}

export class NameError extends Error {
  constructor(
    message: string,
    /** Index of the word the error is in. */
    public readonly word: number,
  ) {
    super(message);
    this.name = 'NameError';
  }
}

// ---------------------------------------------------------------------------
// Numbers: bijective base-B digits, so every count has exactly one spelling.

function toBijective(q: number, base: number): number[] {
  const digits: number[] = [];
  while (q > 0) {
    q -= 1;
    digits.unshift(q % base);
    q = Math.floor(q / base);
  }
  return digits;
}

function fromBijective(digits: number[], base: number): number {
  let q = 0;
  for (const d of digits) {
    q = q * base + (d + 1);
    if (q > 1e9) throw new Error('Number too large');
  }
  return q;
}

const mods = (q: number, letter: string) => toBijective(q, BASE_V).map((d) => letter + VOWELS[d]).join('');

/** Onset + octave modifiers for a step (any size). Octave mods go after the nucleus. */
function stepParts(step: number): { onset: string; oct: string } {
  if (step === 0) return { onset: SAME_ONSET, oct: '' };
  const m = Math.abs(step);
  const base = ((m - 1) % MAX_STEP) + 1;
  return { onset: stepToOnset(Math.sign(step) * base), oct: mods(Math.floor((m - 1) / MAX_STEP), MOD_OCTAVE) };
}

function spellDur(d: number, odd = false, prev = -1) {
  const v = vowelFor((d - 1) % BASE_V, odd, prev);
  return { vowel: VOWELS[v], v, more: mods(Math.floor((d - 1) / BASE_V), MOD_DURATION) };
}

export function spellRest(r: number): string {
  return mods(Math.floor(r / BASE_C), MOD_REST) + CODAS[r % BASE_C];
}

function spellIndex(n: number) {
  // 1-based index -> vowel + duration-style modifiers
  return spellDur(n);
}

/**
 * Which stem syllables are bare consonants (CV template, see BARE_ONSETS):
 * same length as the note before, no silence on either, the one before has a
 * vowel and no extension syllables, and neither first nor last in the stem.
 */
export function bareSyllables(p: StemPlan): boolean[] {
  const bare = p.notes.map(() => false);
  for (let i = 1; i < p.notes.length - 1; i++) {
    const n = p.notes[i];
    const prev = p.notes[i - 1];
    const prevStep = i === 1 ? p.junction : prev.step;
    bare[i] =
      !bare[i - 1] &&
      Math.abs(n.step) <= MAX_STEP &&
      (BARE_ONSETS as readonly string[]).includes(stepToOnset(n.step)) &&
      n.dur === prev.dur &&
      n.rest === 0 &&
      prev.rest === 0 &&
      prev.dur <= BASE_V &&
      (prevStep === null || Math.abs(prevStep) <= MAX_STEP);
  }
  return bare;
}

// ---------------------------------------------------------------------------
// Expansion: plans -> notes

function shift(block: Note[], t: number, lastRest: number): Note[] {
  return block.map((n, i) => ({ pitch: n.pitch + t, dur: n.dur, rest: i === block.length - 1 ? lastRest : n.rest }));
}

/** Transform an earlier word's notes for an anaphor (backwards, then upside down). */
export function transform(ref: Note[], inv: boolean, retro: boolean): Note[] {
  let out = ref.map((n) => ({ ...n }));
  if (retro) {
    const rests = ref.slice(0, -1).map((n) => n.rest).reverse();
    out = ref
      .slice()
      .reverse()
      .map((n, i) => ({ pitch: n.pitch, dur: n.dur, rest: rests[i] ?? 0 }));
  }
  if (inv) {
    const p0 = out[0].pitch;
    out = out.map((n) => ({ ...n, pitch: 2 * p0 - n.pitch }));
  }
  return out;
}

function expandStemBase(p: StemPlan, start: number): { block: Note[]; perSyllable: number[][] } {
  const block: Note[] = [];
  const perSyllable: number[][] = [];
  let pitch = start;
  p.notes.forEach((n, i) => {
    if (i > 0) pitch += n.step;
    const last = i === p.notes.length - 1;
    if (p.zzle && !last) {
      perSyllable.push([block.length, block.length + 1]);
      block.push({ pitch, dur: n.dur, rest: 0 }, { pitch, dur: n.dur, rest: n.rest });
    } else {
      perSyllable.push([block.length]);
      block.push({ pitch, dur: n.dur, rest: last ? p.endRest : n.rest });
    }
  });
  return { block, perSyllable };
}

/**
 * Expand one word. `refs` are the phrases an anaphor can point back to (last =
 * "vi"); `prev` is the note before this word (undefined at the very start).
 */
export function expandWord(p: WordPlan, refs: Note[][], prev: Note | undefined): { notes: Note[]; blocks: number[] } {
  let block: Note[];
  if (p.kind === 'stem') {
    const start = p.junction === null || !prev ? 0 : prev.pitch + p.junction;
    block = expandStemBase(p, start).block;
  } else {
    const ref = refs[refs.length - p.dist];
    if (!ref || p.dist < 1) throw new Error(`there is no phrase ${p.dist} back to point to`);
    block = shift(transform(ref, p.inv, p.retro), p.t, p.endRest);
  }
  const notes = [...block];
  const blocks = [block.length];
  for (const c of p.copies) {
    block = shift(block, c.t, c.rest);
    notes.push(...block);
    blocks.push(block.length);
  }
  return { notes, blocks };
}

// ---------------------------------------------------------------------------
// Spelling: plan -> word + morphemes

const arrow = (s: number) => (s === 0 ? '=' : (s > 0 ? '↑' : '↓') + Math.abs(s));
const units = (n: number) => `${n} unit${n === 1 ? '' : 's'}`;
const restGloss = (r: number) => (r > 0 ? `, then ${units(r)} of silence` : '');
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

/** Spell a word; morpheme note indices start at `offset`. */
export function spellWord(p: WordPlan, refs: Note[][], prev: Note | undefined, offset = 0): { text: string; morphemes: Morpheme[]; notes: Note[] } {
  const { notes, blocks } = expandWord(p, refs, prev);
  const base = blocks[0];
  const m: Morpheme[] = [];
  if (p.kind === 'stem') {
    const { perSyllable } = expandStemBase(p, 0);
    const bare = bareSyllables(p);
    let voiced = 0;
    let prevVowel = -1;
    p.notes.forEach((n, i) => {
      const last = i === p.notes.length - 1;
      const step = i === 0 ? p.junction : n.step;
      const sp = step === null ? { onset: '', oct: '' } : stepParts(step);
      const rest = last ? (p.zzle ? 0 : p.endRest) : n.rest;
      const what = step === null ? 'first note' : describeStep(step);
      let text: string;
      if (bare[i]) text = sp.onset;
      else {
        const d = spellDur(n.dur, voiced++ % 2 === 1, prevVowel);
        prevVowel = d.v;
        text = sp.onset + d.vowel + sp.oct + d.more + spellRest(rest);
      }
      m.push({
        text,
        kind: 'note',
        label: `${step === null ? '♪' : arrow(step)} ${n.dur}${rest ? ` ·${rest}` : ''}`,
        gloss: `${what}, ${bare[i] ? 'as long as the note before (no vowel)' : `${units(n.dur)} long`}${restGloss(rest)}${p.zzle && !last ? ` (sung twice: -${ZZLE})` : ''}`,
        notes: perSyllable[i].map((k) => k + offset),
      });
    });
    if (p.zzle) {
      m.push({
        text: ZZLE + spellRest(p.endRest),
        kind: 'zzle',
        label: '×2 each',
        gloss: `-${ZZLE}: every note before the last is sung twice${restGloss(p.endRest)}`,
        notes: range(offset, offset + base),
      });
    }
  } else {
    const all = range(offset, offset + base);
    if (p.inv) m.push({ text: PRE_INV, kind: 'prefix', label: 'upside down', gloss: `${PRE_INV}-: upside down (every step goes the other way)`, notes: all });
    if (p.retro) m.push({ text: PRE_RETRO, kind: 'prefix', label: 'backwards', gloss: `${PRE_RETRO}-: backwards`, notes: all });
    const idx = spellIndex(p.dist);
    const transposed = p.t !== 0;
    m.push({
      text: ANA_HEAD + idx.vowel + idx.more + (transposed ? '' : spellRest(p.endRest)),
      kind: 'ana',
      label: p.dist === 1 ? 'previous phrase' : `${p.dist} phrases back`,
      gloss: `the ${p.dist === 1 ? 'previous phrase' : `phrase ${p.dist} back`} again${transposed ? '' : restGloss(p.endRest)}`,
      notes: all,
    });
    if (transposed) {
      const sp = stepParts(p.t);
      m.push({
        text: sp.onset + TRANS_NUC + sp.oct + spellRest(p.endRest),
        kind: 'trans',
        label: arrow(p.t),
        gloss: `moved ${describeStep(p.t)}${restGloss(p.endRest)}`,
        notes: all,
      });
    }
  }
  let at = offset + base;
  p.copies.forEach((c, i) => {
    const sp = stepParts(c.t);
    const len = blocks[i + 1];
    m.push({
      text: sp.onset + COPY_NUC + sp.oct + spellRest(c.rest),
      kind: 'copy',
      label: c.t === 0 ? 'again' : `again ${arrow(c.t)}`,
      gloss: `the last ${len === 1 ? 'note' : `${len} notes`} again${c.t === 0 ? '' : `, ${describeStep(c.t)}`}${restGloss(c.rest)}`,
      notes: range(at, at + len),
    });
    at += len;
  });
  return { text: m.map((x) => x.text).join(''), morphemes: m, notes };
}

// ---------------------------------------------------------------------------
// Parsing: a backtracking parser that finds every reading of a word.

const STEP_ONSETS = [SAME_ONSET, ...UP_ONSETS, ...DOWN_ONSETS];

type R<T> = { v: T; end: number };
/** A parsed stem syllable. `plain`: a vowel, no extension syllables, no silence. */
type Syl = { step: number | null; dur: number; rest: number; plain: boolean; bare: boolean; vowel: number };

class Parser {
  far = 0;
  constructor(private s: string) {}

  private lit(i: number, t: string): number | null {
    if (this.s.startsWith(t, i)) {
      this.far = Math.max(this.far, i + t.length);
      return i + t.length;
    }
    return null;
  }

  onsets(i: number): R<number>[] {
    const out: R<number>[] = [];
    for (const o of STEP_ONSETS) {
      const e = this.lit(i, o);
      if (e !== null) out.push({ v: onsetToStep(o)!, end: e });
    }
    return out;
  }

  vowels(i: number): R<number>[] {
    const out: R<number>[] = [];
    VOWELS.forEach((v, idx) => {
      const e = this.lit(i, v);
      if (e !== null) out.push({ v: idx, end: e });
    });
    return out;
  }

  /** Zero or more modifier syllables (letter + vowel) -> bijective value. */
  mods(i: number, letter: string): R<number>[] {
    const out: R<number>[] = [{ v: 0, end: i }];
    const walk = (j: number, digits: number[]) => {
      const a = this.lit(j, letter);
      if (a === null) return;
      for (const v of this.vowels(a)) {
        const d = [...digits, v.v];
        out.push({ v: fromBijective(d, BASE_V), end: v.end });
        walk(v.end, d);
      }
    };
    walk(i, []);
    return out;
  }

  rest(i: number): R<number>[] {
    const out: R<number>[] = [];
    for (const m of this.mods(i, MOD_REST)) {
      CODAS.forEach((c, idx) => {
        const e = c ? this.lit(m.end, c) : m.end;
        if (e !== null) out.push({ v: m.v * BASE_C + idx, end: e });
      });
    }
    return out;
  }

  /** A bare consonant (CV template): one of the BARE_ONSETS with no vowel. */
  bare(i: number): R<number>[] {
    return this.onsets(i).filter((o) => (BARE_ONSETS as readonly string[]).includes(stepToOnset(o.v)));
  }

  /** onset? vowel octave-mods duration-mods rest */
  syllable(i: number, first: boolean, odd: boolean, prev: number): R<Syl>[] {
    const out: R<Syl>[] = [];
    const onsets: R<number | null>[] = first ? [{ v: null, end: i }] : this.onsets(i);
    for (const o of onsets)
      for (const v of this.vowels(o.end))
        for (const oct of this.mods(v.end, MOD_OCTAVE)) {
          if (oct.v > 0 && (o.v === null || o.v === 0)) continue;
          for (const d of this.mods(oct.end, MOD_DURATION))
            for (const r of this.rest(d.end)) {
              const step = o.v === null ? null : o.v + Math.sign(o.v) * oct.v * MAX_STEP;
              const plain = oct.v === 0 && d.v === 0 && r.v === 0;
              out.push({ v: { step, dur: digitFor(v.v, odd, prev) + 1 + d.v * BASE_V, rest: r.v, plain, bare: false, vowel: v.v }, end: r.end });
            }
        }
    return out;
  }

  /** onset nucleus octave-mods rest  (used by -Cy copies and -Ce transpositions) */
  stepAffix(i: number, nucleus: string): R<{ t: number; rest: number }>[] {
    const out: R<{ t: number; rest: number }>[] = [];
    for (const o of this.onsets(i)) {
      const n = this.lit(o.end, nucleus);
      if (n === null) continue;
      for (const oct of this.mods(n, MOD_OCTAVE)) {
        if (oct.v > 0 && o.v === 0) continue;
        for (const r of this.rest(oct.end)) out.push({ v: { t: o.v + Math.sign(o.v) * oct.v * MAX_STEP, rest: r.v }, end: r.end });
      }
    }
    return out;
  }

  copies(i: number): R<Copy[]>[] {
    const out: R<Copy[]>[] = [{ v: [], end: i }];
    for (const c of this.stepAffix(i, COPY_NUC)) for (const rest of this.copies(c.end)) out.push({ v: [{ t: c.v.t, rest: c.v.rest }, ...rest.v], end: rest.end });
    return out;
  }

  stemWord(firstWord: boolean): WordPlan[] {
    const out: WordPlan[] = [];
    const syls = (i: number, acc: Syl[], voiced: number, prevVowel: number) => {
      const prev = acc[acc.length - 1];
      // bare consonant: same length as a plain syllable before it; never last
      if (prev && prev.plain) for (const b of this.bare(i)) syls(b.end, [...acc, { step: b.v, dur: prev.dur, rest: 0, plain: false, bare: true, vowel: -1 }], voiced, prevVowel);
      for (const s of this.syllable(i, firstWord && acc.length === 0, voiced % 2 === 1, prevVowel)) {
        const notes = [...acc, s.v];
        const finish = (endRest: number, zzle: boolean, at: number) => {
          for (const c of this.copies(at)) {
            if (c.end !== this.s.length) continue;
            const ns = notes.map((n, k) => ({ step: k === 0 ? 0 : (n.step as number), dur: n.dur, rest: k === notes.length - 1 ? 0 : n.rest }));
            out.push({ kind: 'stem', junction: notes[0].step, notes: ns, zzle, endRest, copies: c.v });
          }
        };
        const lastRest = s.v.rest;
        finish(lastRest, false, s.end);
        const z = this.lit(s.end, ZZLE);
        if (z !== null) for (const r of this.rest(z)) finish(lastRest + r.v, true, r.end);
        syls(s.end, notes, voiced + 1, s.v.vowel);
      }
    };
    syls(0, [], 0, -1);
    return out;
  }

  anaWord(): WordPlan[] {
    const out: WordPlan[] = [];
    let i = 0;
    const inv = this.lit(i, PRE_INV) !== null;
    if (inv) i += PRE_INV.length;
    const retro = this.lit(i, PRE_RETRO) !== null;
    if (retro) i += PRE_RETRO.length;
    const h = this.lit(i, ANA_HEAD);
    if (h === null) return out;
    for (const v of this.vowels(h))
      for (const d of this.mods(v.end, MOD_DURATION)) {
        const dist = v.v + 1 + d.v * BASE_V;
        const bases: R<{ t: number; rest: number }>[] = [...this.rest(d.end).map((r) => ({ v: { t: 0, rest: r.v }, end: r.end })), ...this.stepAffix(d.end, TRANS_NUC)];
        for (const b of bases)
          for (const c of this.copies(b.end)) {
            if (c.end !== this.s.length) continue;
            out.push({ kind: 'ana', dist, inv, retro, t: b.v.t, endRest: b.v.rest, copies: c.v });
          }
      }
    return out;
  }
}


/** All readings of one content word. */
export function parseWord(word: string, firstWord: boolean): { plans: WordPlan[]; far: number } {
  const p = new Parser(word);
  const plans = [...p.stemWord(firstWord), ...(firstWord ? [] : p.anaWord())];
  return { plans, far: p.far };
}
