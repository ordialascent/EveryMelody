/**
 * Melody <-> name codec, version 2: morphology.
 *
 * A name is a sequence of words. Each word spells one stretch of the melody,
 * either as new material (a *stem*) or by pointing back at an earlier word (an
 * *anaphor*). Affixes then describe structure instead of spelling notes again:
 *
 *   stem       syllables: onset = step from the previous note, vowel = length,
 *              coda = silence after. The first word starts with a vowel; later
 *              stems start with the step from the previous word's last note.
 *   -zzle      every note of the stem except the last is sung twice
 *   -Cy        the last block again, starting C away from where it started
 *              (-ly same pitch, -dy up a whole tone, -dry down a whole tone...)
 *   hV         the word V back (hi = previous word, ha = 2 back, he = 3 back...)
 *   hV-Ce      ... transposed by C          un-hV  ... upside down
 *   re-hV      ... backwards
 *   any coda   silence at that point
 *
 * encode() picks one spelling deterministically; decode() reads any valid
 * spelling. Spellings the encoder would not produce (e.g. "Ifili" where "Ifly"
 * is shorter) are *aliases*: they decode fine and report the canonical name.
 */

import {
  ANA_HEAD,
  BASE_C,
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
  onsetToStep,
  stepToOnset,
} from './tables';
import { canonicalize, normalizeCanonical, type Canonical, type Melody } from './melody';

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

export type MorphKind = 'note' | 'zzle' | 'copy' | 'ana' | 'trans' | 'prefix';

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
  plan: WordPlan;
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

function spellDur(d: number) {
  return { vowel: VOWELS[(d - 1) % BASE_V], more: mods(Math.floor((d - 1) / BASE_V), MOD_DURATION) };
}

export function spellRest(r: number): string {
  return mods(Math.floor(r / BASE_C), MOD_REST) + CODAS[r % BASE_C];
}

function spellIndex(n: number) {
  // 1-based index -> vowel + duration-style modifiers
  return spellDur(n);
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

interface Expanded {
  notes: Note[];
  /** Notes per word. */
  words: Note[][];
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

function expandWord(p: WordPlan, ctx: Expanded, wi: number): { notes: Note[]; base: number; blocks: number[] } {
  const prev = ctx.notes[ctx.notes.length - 1];
  let block: Note[];
  if (p.kind === 'stem') {
    const start = p.junction === null || !prev ? 0 : prev.pitch + p.junction;
    block = expandStemBase(p, start).block;
  } else {
    const ref = ctx.words[wi - p.dist];
    if (!ref || p.dist < 1) throw new NameError(`There is no word ${p.dist} back to refer to.`, wi);
    const tr = transform(ref, p.inv, p.retro);
    block = shift(tr, p.t, p.endRest);
  }
  const notes = [...block];
  const blocks = [block.length];
  for (const c of p.copies) {
    block = shift(block, c.t, c.rest);
    notes.push(...block);
    blocks.push(block.length);
  }
  return { notes, base: blocks[0], blocks };
}

export function expandPlans(plans: WordPlan[]): Expanded {
  const ctx: Expanded = { notes: [], words: [] };
  plans.forEach((p, wi) => {
    const { notes } = expandWord(p, ctx, wi);
    ctx.words.push(notes);
    ctx.notes.push(...notes);
  });
  return ctx;
}

// ---------------------------------------------------------------------------
// Spelling: plan -> word + morphemes

const arrow = (s: number) => (s === 0 ? '=' : (s > 0 ? '↑' : '↓') + Math.abs(s));
const units = (n: number) => `${n} unit${n === 1 ? '' : 's'}`;
const restGloss = (r: number) => (r > 0 ? `, then ${units(r)} of silence` : '');
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

function spellWord(p: WordPlan, wi: number, ctx: Expanded): { text: string; morphemes: Morpheme[] } {
  const offset = ctx.notes.length;
  const { notes, base, blocks } = expandWord(p, ctx, wi);
  const m: Morpheme[] = [];
  if (p.kind === 'stem') {
    const { perSyllable } = expandStemBase(p, 0);
    p.notes.forEach((n, i) => {
      const last = i === p.notes.length - 1;
      const step = i === 0 ? p.junction : n.step;
      const sp = step === null ? { onset: '', oct: '' } : stepParts(step);
      const d = spellDur(n.dur);
      const rest = last ? (p.zzle ? 0 : p.endRest) : n.rest;
      const what = step === null ? 'first note' : describeStep(step);
      m.push({
        text: sp.onset + d.vowel + sp.oct + d.more + spellRest(rest),
        kind: 'note',
        label: `${step === null ? '♪' : arrow(step)} ${n.dur}${rest ? ` ·${rest}` : ''}`,
        gloss: `${what}, ${units(n.dur)} long${restGloss(rest)}${p.zzle && !last ? ' (sung twice: -zzle)' : ''}`,
        notes: perSyllable[i].map((k) => k + offset),
      });
    });
    if (p.zzle) {
      m.push({
        text: ZZLE + spellRest(p.endRest),
        kind: 'zzle',
        label: '×2 each',
        gloss: `-zzle: every note before the last is sung twice${restGloss(p.endRest)}`,
        notes: range(offset, offset + base),
      });
    }
  } else {
    const all = range(offset, offset + base);
    if (p.inv) m.push({ text: PRE_INV, kind: 'prefix', label: 'upside down', gloss: 'un-: upside down (every step goes the other way)', notes: all });
    if (p.retro) m.push({ text: PRE_RETRO, kind: 'prefix', label: 'backwards', gloss: 're-: backwards', notes: all });
    const idx = spellIndex(p.dist);
    const transposed = p.t !== 0;
    m.push({
      text: ANA_HEAD + idx.vowel + idx.more + (transposed ? '' : spellRest(p.endRest)),
      kind: 'ana',
      label: p.dist === 1 ? 'previous word' : `${p.dist} words back`,
      gloss: `the word ${p.dist === 1 ? 'before' : `${p.dist} words back`} (“${'word ' + (wi - p.dist + 1)}”) again${transposed ? '' : restGloss(p.endRest)}`,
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
  void notes;
  return { text: m.map((x) => x.text).join(''), morphemes: m };
}

function titleCase(w: string): string {
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export interface Encoded {
  name: string;
  canonical: Canonical;
  words: WordAnalysis[];
}

/** Spell plans as a name, with a full analysis. */
export function spellPlans(plans: WordPlan[]): { name: string; words: WordAnalysis[]; notes: Note[] } {
  const ctx: Expanded = { notes: [], words: [] };
  const words: WordAnalysis[] = [];
  plans.forEach((p, wi) => {
    const { text, morphemes } = spellWord(p, wi, ctx);
    const { notes } = expandWord(p, ctx, wi);
    words.push({ text, plan: p, morphemes, range: [ctx.notes.length, ctx.notes.length + notes.length] });
    ctx.words.push(notes);
    ctx.notes.push(...notes);
  });
  return { name: words.map((w) => titleCase(w.text)).join(' '), words, notes: ctx.notes };
}

// ---------------------------------------------------------------------------
// Encoder: find structure, deterministically.

const MAX_BLOCK = 24;
const MAX_LITERAL = 8;

/** Same shape: relative pitches, lengths, and inner silences (the final silence is free). */
function sameShape(a: Note[], b: Note[]): boolean {
  if (a.length !== b.length) return false;
  const a0 = a[0].pitch;
  const b0 = b[0].pitch;
  for (let i = 0; i < a.length; i++) {
    if (a[i].pitch - a0 !== b[i].pitch - b0 || a[i].dur !== b[i].dur) return false;
    if (i < a.length - 1 && a[i].rest !== b[i].rest) return false;
  }
  return true;
}

function canZzle(block: Note[]): boolean {
  if (block.length < 3 || block.length % 2 === 0) return false;
  for (let k = 0; k < block.length - 1; k += 2) {
    const a = block[k];
    const b = block[k + 1];
    if (a.pitch !== b.pitch || a.dur !== b.dur || a.rest !== 0) return false;
  }
  return true;
}

function stemPlanFor(notes: Note[], i: number, len: number, zzle: boolean): StemPlan {
  const block = notes.slice(i, i + len);
  const base = zzle ? block.filter((_, k) => k % 2 === 0) : block;
  const restOf = (k: number) => (zzle ? block[Math.min(2 * k + 1, block.length - 1)].rest : block[k].rest);
  return {
    kind: 'stem',
    junction: i === 0 ? null : notes[i].pitch - notes[i - 1].pitch,
    notes: base.map((n, k) => ({ step: k === 0 ? 0 : n.pitch - base[k - 1].pitch, dur: n.dur, rest: k === base.length - 1 ? 0 : restOf(k) })),
    zzle,
    endRest: block[block.length - 1].rest,
    copies: [],
  };
}

/** Copies of the block notes[i, i+b) that follow it. */
function followingCopies(notes: Note[], i: number, b: number): Copy[] {
  const copies: Copy[] = [];
  let j = i + b;
  while (j + b <= notes.length && sameShape(notes.slice(j - b, j), notes.slice(j, j + b))) {
    copies.push({ t: notes[j].pitch - notes[j - b].pitch, rest: notes[j + b - 1].rest });
    j += b;
  }
  return copies;
}

interface Candidate {
  plan: WordPlan;
  len: number;
  cost: number;
}

function planCost(p: WordPlan, wi: number, ctx: Expanded): number {
  return spellWord(p, wi, ctx).text.length + 1; // +1 for the space
}

function literalCost(notes: Note[], i: number, len: number, wi: number, ctx: Expanded): number {
  return planCost(stemPlanFor(notes, i, len, false), wi, ctx);
}

function candidatesAt(notes: Note[], i: number, wi: number, ctx: Expanded): Candidate[] {
  const out: Candidate[] = [];
  const withCopies = (plan: WordPlan, baseLen: number) => {
    const copies = followingCopies(notes, i, baseLen);
    for (let c = 0; c <= copies.length; c++) {
      const p = { ...plan, copies: copies.slice(0, c) } as WordPlan;
      if (p.kind === 'stem' && !p.zzle && c === 0) continue; // plain literal: not structured
      const len = baseLen * (c + 1);
      if (c > 0) {
        // the base block's end silence is the gap before the first copy
        p.endRest = notes[i + baseLen - 1].rest;
      }
      out.push({ plan: p, len, cost: planCost(p, wi, ctx) });
    }
  };
  for (let b = 1; b <= Math.min(MAX_BLOCK, notes.length - i); b++) {
    withCopies(stemPlanFor(notes, i, b, false), b);
    if (canZzle(notes.slice(i, i + b))) withCopies(stemPlanFor(notes, i, b, true), b);
  }
  ctx.words.forEach((ref, ri) => {
    const dist = wi - ri;
    for (const inv of [false, true]) {
      for (const retro of [false, true]) {
        const tr = transform(ref, inv, retro);
        const L = tr.length;
        if (i + L > notes.length || !sameShape(tr, notes.slice(i, i + L))) continue;
        const plan: AnaPlan = { kind: 'ana', dist, inv, retro, t: notes[i].pitch - tr[0].pitch, endRest: notes[i + L - 1].rest, copies: [] };
        withCopies(plan, L);
      }
    }
  });
  return out;
}

/** Does a phrase end after note k? (a silence, a long note, or the end) */
function phraseEnd(notes: Note[], k: number, mode: number): boolean {
  return k === notes.length - 1 || notes[k].rest > 0 || notes[k].dur >= 2 * mode;
}

/** Words that end where phrases end read better; worth a few letters. */
const PHRASE_BONUS = 3;

function bestCandidate(notes: Note[], i: number, wi: number, ctx: Expanded, mode: number): (Candidate & { saving: number }) | null {
  let best: (Candidate & { saving: number }) | null = null;
  for (const c of candidatesAt(notes, i, wi, ctx)) {
    const raw = literalCost(notes, i, c.len, wi, ctx) - c.cost;
    if (raw <= 0) continue;
    const saving = raw + (phraseEnd(notes, i + c.len - 1, mode) ? PHRASE_BONUS : 0);
    if (!best || saving > best.saving || (saving === best.saving && c.len > best.len)) best = { ...c, saving };
  }
  return best;
}

function modeDuration(notes: Note[]): number {
  const counts = new Map<number, number>();
  for (const n of notes) counts.set(n.dur, (counts.get(n.dur) ?? 0) + 1);
  let mode = notes[0].dur;
  for (const [d, k] of counts) if (k > counts.get(mode)! || (k === counts.get(mode) && d < mode)) mode = d;
  return mode;
}

/** Choose words for a melody (notes with absolute pitches; last rest 0). */
export function planMelody(notes: Note[]): WordPlan[] {
  const plans: WordPlan[] = [];
  const ctx: Expanded = { notes: [], words: [] };
  const mode = modeDuration(notes);
  const emit = (p: WordPlan) => {
    const { notes: ns } = expandWord(p, ctx, plans.length);
    plans.push(p);
    ctx.words.push(ns);
    ctx.notes.push(...ns);
  };
  let pos = 0;
  while (pos < notes.length) {
    const best = bestCandidate(notes, pos, plans.length, ctx, mode);
    if (best) {
      emit(best.plan);
      pos += best.len;
      continue;
    }
    // Literal stem: runs to a phrase boundary, a length cap, or where structure begins.
    let end = pos + 1;
    while (end < notes.length && end - pos < MAX_LITERAL) {
      const k = end - 1;
      if (k > pos && phraseEnd(notes, k, mode)) break;
      if (notes[k].rest > 0) break;
      if (bestCandidate(notes, end, plans.length + 1, ctx, mode)) break;
      end++;
    }
    emit(stemPlanFor(notes, pos, end - pos, false));
    pos = end;
  }
  return plans;
}

function canonicalToNotes(c: Canonical): Note[] {
  let pitch = 0;
  return c.map((n, i) => {
    if (i > 0) pitch += n.step;
    return { pitch, dur: n.dur, rest: n.rest };
  });
}

function notesToCanonical(notes: Note[]): Canonical {
  return notes.map((n, i) => ({ step: i === 0 ? 0 : n.pitch - notes[i - 1].pitch, dur: n.dur, rest: n.rest }));
}

export function encodeCanonical(canonical: Canonical): Encoded {
  const c = normalizeCanonical(canonical);
  const plans = planMelody(canonicalToNotes(c));
  const { name, words, notes } = spellPlans(plans);
  // Safety net: the spelling must expand back to exactly this melody.
  const back = notesToCanonical(notes);
  if (JSON.stringify(back) !== JSON.stringify(c)) throw new Error('Internal error: encoding did not round-trip.');
  return { name, canonical: c, words };
}

/** Name a melody. */
export function encode(melody: Melody): Encoded {
  return encodeCanonical(canonicalize(melody));
}

export function nameOf(melody: Melody): string {
  return encode(melody).name;
}

// ---------------------------------------------------------------------------
// Decoder: a backtracking parser that finds every reading of a word.

/** Split a name into lower-case words (any non-letter separates words). */
export function nameWords(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

export function cleanName(name: string): string {
  return nameWords(name).join(' ');
}

const STEP_ONSETS = [SAME_ONSET, ...UP_ONSETS, ...DOWN_ONSETS];

type R<T> = { v: T; end: number };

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

  /** onset? vowel octave-mods duration-mods rest */
  syllable(i: number, first: boolean): R<{ step: number | null; dur: number; rest: number }>[] {
    const out: R<{ step: number | null; dur: number; rest: number }>[] = [];
    const onsets: R<number | null>[] = first ? [{ v: null, end: i }] : this.onsets(i);
    for (const o of onsets)
      for (const v of this.vowels(o.end))
        for (const oct of this.mods(v.end, MOD_OCTAVE)) {
          if (oct.v > 0 && (o.v === null || o.v === 0)) continue;
          for (const d of this.mods(oct.end, MOD_DURATION))
            for (const r of this.rest(d.end)) {
              const step = o.v === null ? null : o.v + Math.sign(o.v) * oct.v * MAX_STEP;
              out.push({ v: { step, dur: v.v + 1 + d.v * BASE_V, rest: r.v }, end: r.end });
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
    const syls = (i: number, acc: { step: number | null; dur: number; rest: number }[]) => {
      for (const s of this.syllable(i, firstWord && acc.length === 0)) {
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
        syls(s.end, notes);
      }
    };
    syls(0, []);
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

/** All readings of one word. */
export function parseWord(word: string, firstWord: boolean): { plans: WordPlan[]; far: number } {
  const p = new Parser(word);
  const plans = [...p.stemWord(firstWord), ...(firstWord ? [] : p.anaWord())];
  return { plans, far: p.far };
}

export interface Decoded {
  /** The melody exactly as spelled. */
  spelled: Canonical;
  /** The melody in canonical form. */
  canonical: Canonical;
  /** Word-by-word analysis of the input as typed. */
  words: WordAnalysis[];
  /** The name the encoder gives this melody. */
  canonicalName: string;
  isCanonical: boolean;
}

export function decode(name: string): Decoded {
  const ws = nameWords(name);
  if (ws.length === 0) throw new NameError('Type a name.', 0);
  const plans = ws.map((w, wi) => {
    const { plans, far } = parseWord(w, wi === 0);
    if (plans.length === 1) return plans[0];
    if (plans.length > 1) throw new Error(`Internal error: "${w}" can be read ${plans.length} ways.`);
    if (wi === 0 && !/^[aeiou]/.test(w)) throw new NameError(`A name starts with a vowel (the first note has no step to spell), but “${w}” doesn't.`, wi);
    if (wi > 0 && /^[aeiou]/.test(w) && !w.startsWith(PRE_INV)) throw new NameError(`Only the first word starts with a vowel; “${w}” would need a step (or “un-”/“re-”/“h” for a word that refers back).`, wi);
    const ok = w.slice(0, far);
    throw new NameError(`Can't read “${w}”${ok && far < w.length ? ` past “${ok}”` : ''}.`, wi);
  });
  let spelledNotes: Note[];
  let words: WordAnalysis[];
  try {
    const s = spellPlans(plans);
    spelledNotes = s.notes;
    words = s.words.map((w, i) => ({ ...w, text: ws[i] }));
  } catch (e) {
    if (e instanceof NameError) throw e;
    throw new NameError((e as Error).message, 0);
  }
  const spelled = notesToCanonical(spelledNotes);
  const enc = encodeCanonical(spelled);
  return {
    spelled,
    canonical: enc.canonical,
    words,
    canonicalName: enc.name,
    isCanonical: cleanName(enc.name) === ws.join(' '),
  };
}
