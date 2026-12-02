/**
 * Sentence-level syntax: how words combine into a name.
 *
 *   Name        := Constituent+
 *   Constituent := Clause ("il" Clause)*         coordination: one group
 *   Clause      := Content ("om" Content)?       variation: X, with ending Y
 *
 * Content words are stems or anaphors (morphology.ts). Function words are
 * lower-case and vowel-initial. Only the first word of a name may start with a
 * vowel (apart from the "ul-" and "ir-" prefixes), so a function word can never be read as
 * a content word, and vice versa.
 *
 *   X on Y      phrase X with its last |Y| notes replaced by Y ("same line,
 *               new ending").
 *   X and Y     X then Y, as ONE constituent: later anaphors count it as one
 *               phrase, so "Ha" can bring back a whole section. Inside the
 *               group, members are visible on their own ("X il Vi" = X twice).
 *
 * "Phrases back" (vi, va, ve...) counts the constituents before the current
 * one, plus the earlier members of the current group.
 *
 * The encoder works phrase by phrase (phrases end at silences and long notes):
 * a phrase that repeats or varies earlier phrases is named by reference;
 * new material is laid out by dynamic programming over word breaks.
 */

import {
  NameError,
  expandWord,
  parseWord,
  spellWord,
  transform,
  type AnaPlan,
  type Copy,
  type Morpheme,
  type Note,
  type StemPlan,
  type WordAnalysis,
  type WordPlan,
} from './morphology';
import { canonicalize, normalizeCanonical, type Canonical, type Melody } from './melody';
import { ANA_HEAD, PRE_INV, PRE_RETRO } from './tables';

export const FW_AND = 'il';
export const FW_ON = 'om';
export const FUNCTION_WORDS = [FW_AND, FW_ON] as const;

export interface Clause {
  word: WordPlan;
  /** "om" + tail: replaces the last |tail| notes of `word`. */
  tail?: WordPlan;
}
export type Constituent = Clause[];
export type Sentence = Constituent[];

// ---------------------------------------------------------------------------
// Expansion and spelling

const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

interface Spelled {
  notes: Note[];
  tokens: WordAnalysis[];
}

/** Expand and spell a sentence in one walk. Throws NameError (with the token index) on nonsense. */
export function spellSentence(s: Sentence): Spelled {
  const visible: Note[][] = [];
  const all: Note[] = [];
  const tokens: WordAnalysis[] = [];
  const fail = (e: unknown): never => {
    if (e instanceof NameError) throw e;
    throw new NameError(`Word ${tokens.length + 1}: ${(e as Error).message}.`, tokens.length);
  };
  for (const con of s) {
    const members: Note[][] = [];
    con.forEach((cl, k) => {
      if (k > 0) {
        tokens.push({
          text: FW_AND,
          plan: null,
          morphemes: [{ text: FW_AND, kind: 'and', label: 'group', gloss: `${FW_AND}: joins phrases into one group, so a later ${ANA_HEAD}i/${ANA_HEAD}a/${ANA_HEAD}e… can bring back the whole group`, notes: [] }],
          range: [all.length, all.length],
        });
      }
      const refs = [...visible, ...members];
      const offset = all.length;
      const prev = all[all.length - 1];
      let base;
      try {
        base = spellWord(cl.word, refs, prev, offset);
      } catch (e) {
        fail(e);
      }
      base = base!;
      let notes = base.notes;
      const baseTok: WordAnalysis = { text: base.text, plan: cl.word, morphemes: base.morphemes, range: [offset, offset + notes.length] };
      tokens.push(baseTok);
      if (cl.tail) {
        let probe;
        try {
          probe = expandWord(cl.tail, refs, notes[0]);
        } catch (e) {
          fail(e);
        }
        const k = probe!.notes.length;
        if (k >= notes.length) {
          throw new NameError(`“${FW_ON}” replaces the last ${k} notes, but the phrase before it only has ${notes.length}.`, tokens.length);
        }
        const kept = notes.slice(0, notes.length - k);
        const cut = offset + kept.length;
        baseTok.range = [offset, cut];
        for (const m of baseTok.morphemes) m.notes = m.notes.filter((n) => n < cut);
        tokens.push({
          text: FW_ON,
          plan: null,
          morphemes: [{ text: FW_ON, kind: 'on', label: `new ending`, gloss: `${FW_ON}: …but its last ${k} note${k === 1 ? '' : 's'} replaced by the next word`, notes: range(cut, cut + k) }],
          range: [cut, cut],
        });
        let tail;
        try {
          tail = spellWord(cl.tail, refs, kept[kept.length - 1], cut);
        } catch (e) {
          fail(e);
        }
        tokens.push({ text: tail!.text, plan: cl.tail, morphemes: tail!.morphemes, range: [cut, cut + k] });
        notes = [...kept, ...tail!.notes];
      }
      members.push(notes);
      all.push(...notes);
    });
    visible.push(members.flat());
  }
  return { notes: all, tokens };
}

function titleCase(w: string): string {
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export function sentenceText(tokens: WordAnalysis[]): string {
  return tokens.map((t) => (t.plan ? titleCase(t.text) : t.text)).join(' ');
}

// ---------------------------------------------------------------------------
// Encoder

const MAX_BLOCK = 24;
/** Longest plain stem considered, in notes. */
const MAX_WORD_NOTES = 12;
/** Words longer than this many letters read badly... */
const LONG_WORD = 16;
/** ...and pay this much per extra letter. */
const LONG_PENALTY = 1;
/** A word break inside a phrase costs this many letters... */
const HARD_BREAK = 5;
/** ...or this many after a note longer than the next (a natural sub-phrase point). */
const SOFT_BREAK = 2;
/** A one-note word in the middle of a phrase. */
const FRAGMENT = 3;
/** Longest run of phrases one group may join. */
const MAX_GROUP = 12;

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

/** Length of the longest common prefix of shapes, counting a note only if its silence matches too. */
function sharedPrefix(a: Note[], notes: Note[], i: number): number {
  const a0 = a[0].pitch;
  const b0 = notes[i].pitch;
  let k = 0;
  while (k < a.length && i + k < notes.length) {
    const x = a[k];
    const y = notes[i + k];
    if (x.pitch - a0 !== y.pitch - b0 || x.dur !== y.dur || x.rest !== y.rest) break;
    k++;
  }
  return k;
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

function modeDuration(notes: Note[]): number {
  const counts = new Map<number, number>();
  for (const n of notes) counts.set(n.dur, (counts.get(n.dur) ?? 0) + 1);
  let mode = notes[0].dur;
  for (const [d, k] of counts) if (k > counts.get(mode)! || (k === counts.get(mode) && d < mode)) mode = d;
  return mode;
}

/** Encoder's working structure: anaphors point at units by identity, not distance. */
interface EClause {
  word: WordPlan;
  tail?: WordPlan;
  notes: Note[];
  /** The unit this clause was created as (stays its identity inside a group). */
  origin: EUnit;
}
interface EUnit {
  clauses: EClause[];
}

type Emit =
  | { kind: 'clause'; word: WordPlan; tail?: WordPlan; target?: EUnit }
  | { kind: 'group'; from: number; to: number; word: AnaPlan; tail?: StemPlan };

interface Candidate {
  emit: Emit;
  len: number;
  cost: number;
}

class Encoder {
  top: EUnit[] = [];
  targets = new Map<AnaPlan, EUnit>();
  /** The top-level unit each anaphor lives in. */
  owners = new Map<AnaPlan, EUnit>();
  mode: number;

  constructor(private notes: Note[]) {
    this.mode = modeDuration(notes);
  }

  unitNotes(u: EUnit): Note[] {
    return u.clauses.flatMap((c) => c.notes);
  }

  refs(): Note[][] {
    return this.top.map((u) => this.unitNotes(u));
  }

  phraseEnd(k: number): boolean {
    const n = this.notes;
    return k === n.length - 1 || n[k].rest > 0 || n[k].dur >= 2 * this.mode;
  }

  /** Turn the working structure into a sentence, resolving targets to distances. */
  resolve(top: EUnit[], targets: Map<AnaPlan, EUnit>): Sentence {
    const visible: EUnit[] = [];
    const fix = (p: WordPlan | undefined, keys: EUnit[]): WordPlan | undefined => {
      if (!p || p.kind !== 'ana' || !targets.has(p)) return p;
      const idx = keys.lastIndexOf(targets.get(p)!);
      if (idx < 0) throw new Error('unreachable target');
      return { ...p, dist: keys.length - idx };
    };
    return top.map((u) => {
      const inner: EUnit[] = [];
      const con = u.clauses.map((c) => {
        const keys = [...visible, ...inner];
        const out: Clause = { word: fix(c.word, keys)! };
        if (c.tail) out.tail = fix(c.tail, keys);
        inner.push(c.origin);
        return out;
      });
      visible.push(u);
      return con;
    });
  }

  wordCost(p: WordPlan, i: number): number {
    return spellWord(p, this.refs(), this.notes[i - 1]).text.length + 1;
  }

  literalCost(i: number, len: number): number {
    return this.wordCost(stemPlanFor(this.notes, i, len, false), i);
  }

  candidates(i: number): Candidate[] {
    const notes = this.notes;
    const out: Candidate[] = [];
    const refs = this.refs();
    const withCopies = (plan: WordPlan, baseLen: number, target?: EUnit) => {
      const copies = followingCopies(notes, i, baseLen);
      for (let c = 0; c <= copies.length; c++) {
        const p = { ...plan, copies: copies.slice(0, c) } as WordPlan;
        if (p.kind === 'stem' && !p.zzle && c === 0) continue; // plain literal: not structure
        out.push({ emit: { kind: 'clause', word: p, target }, len: baseLen * (c + 1), cost: this.wordCost(p, i) });
      }
    };
    // Stems with structure. A stem never runs across the end of a phrase:
    // joining phrases is the syntax's job, so words stay word-sized.
    for (let b = 1; b <= Math.min(MAX_BLOCK, notes.length - i); b++) {
      if (b > 1 && this.phraseEnd(i + b - 2)) break;
      withCopies(stemPlanFor(notes, i, b, false), b);
      if (canZzle(notes.slice(i, i + b))) withCopies(stemPlanFor(notes, i, b, true), b);
    }
    // Anaphors and variations of earlier phrases.
    this.top.forEach((unit, ui) => {
      const ref = refs[ui];
      const dist = this.top.length - ui;
      for (const inv of [false, true])
        for (const retro of [false, true]) {
          const tr = transform(ref, inv, retro);
          const L = tr.length;
          const t = notes[i].pitch - tr[0].pitch;
          const ana: AnaPlan = { kind: 'ana', dist, inv, retro, t, endRest: 0, copies: [] };
          if (i + L <= notes.length && sameShape(tr, notes.slice(i, i + L))) {
            withCopies({ ...ana, endRest: notes[i + L - 1].rest }, L, unit);
          }
          // "X on Y": shared beginning, new ending of the same length.
          const shared = Math.min(sharedPrefix(tr, notes, i), L - 1);
          for (let P = shared; P >= 2; P--) {
            const k = L - P;
            if (i + P + k > notes.length) continue;
            for (const zz of [false, true]) {
              if (zz && !canZzle(notes.slice(i + P, i + P + k))) continue;
              const tail = stemPlanFor(notes, i + P, k, zz);
              const cost = this.wordCost(ana, i) + (FW_ON.length + 1) + spellWord(tail, refs, notes[i + P - 1]).text.length + 1;
              out.push({ emit: { kind: 'clause', word: ana, tail, target: unit }, len: P + k, cost });
            }
          }
        }
    });
    // A whole run of earlier phrases again (or with a new ending): group them
    // with "and", then point back once. Groups inside the run are flattened.
    const groupable = this.groupability();
    for (let a = 0; a < this.top.length - 1; a++) {
      let span: Note[] = refs[a];
      for (let b = a + 1; b < this.top.length && b - a < MAX_GROUP; b++) {
        if (span.length >= notes.length - i) break;
        span = [...span, ...refs[b]];
        if (!groupable(a, b)) continue;
        const L = span.length;
        const t = notes[i].pitch - span[0].pitch;
        if (i + L <= notes.length && sameShape(span, notes.slice(i, i + L))) {
          const word: AnaPlan = { kind: 'ana', dist: 0, inv: false, retro: false, t, endRest: notes[i + L - 1].rest, copies: [] };
          out.push({ emit: { kind: 'group', from: a, to: b, word }, len: L, cost: this.groupCost(a, b, word, i, refs) });
        }
        // With a new ending: only worth it if the shared part covers more than the first phrase.
        const P = Math.min(sharedPrefix(span, notes, i), L - 1);
        const k = L - P;
        if (P > refs[a].length && i + P + k <= notes.length) {
          for (const zz of [false, true]) {
            if (zz && !canZzle(notes.slice(i + P, i + P + k))) continue;
            const word: AnaPlan = { kind: 'ana', dist: 0, inv: false, retro: false, t, endRest: 0, copies: [] };
            const tail = stemPlanFor(notes, i + P, k, zz);
            out.push({ emit: { kind: 'group', from: a, to: b, word, tail }, len: P + k, cost: this.groupCost(a, b, word, i, refs, tail, P) });
          }
        }
      }
    }
    return out;
  }

/**
   * Which runs of units can become one group without orphaning a reference:
   * nothing may point at a group inside the run (it would be flattened away),
   * and nothing after the run may point at a single unit inside it.
   */
  groupability(): (a: number, b: number) => boolean {
    const index = new Map(this.top.map((u, k) => [u, k]));
    const lastRef = new Map<EUnit, number>();
    for (const [plan, target] of this.targets) {
      const from = index.get(this.owners.get(plan)!) ?? Infinity;
      lastRef.set(target, Math.max(lastRef.get(target) ?? -1, from));
    }
    return (a, b) => {
      for (let k = a; k <= b; k++) {
        const u = this.top[k];
        const last = lastRef.get(u);
        if (last === undefined) continue;
        if (u.clauses.length > 1 || last > b) return false;
      }
      return true;
    };
  }

  /** Letters a group candidate adds: the "il"s that join the run, plus the new clause. */
  groupCost(a: number, b: number, word: AnaPlan, i: number, refs: Note[][], tail?: StemPlan, P = 0): number {
    const group = refs.slice(a, b + 1).flat();
    const after = [...refs.slice(0, a), group, ...refs.slice(b + 1)];
    const w = { ...word, dist: after.length - a };
    let cost = (b - a) * (FW_AND.length + 1) + spellWord(w, after, this.notes[i - 1]).text.length + 1;
    if (tail) cost += FW_ON.length + 1 + spellWord(tail, after, this.notes[i + P - 1]).text.length + 1;
    return cost;
  }

  simulateGroup(a: number, b: number, word: AnaPlan, i: number, L: number, tail?: StemPlan) {
    const group: EUnit = { clauses: this.top.slice(a, b + 1).flatMap((u) => u.clauses) };
    const top = [...this.top.slice(0, a), group, ...this.top.slice(b + 1)];
    const targets = new Map(this.targets);
    const unit: EUnit = { clauses: [] };
    unit.clauses.push({ word, tail, notes: this.notes.slice(i, i + L), origin: unit });
    targets.set(word, group);
    top.push(unit);
    return { top, targets, unit };
  }

  emit(e: Emit, i: number, len: number) {
    const notes = this.notes.slice(i, i + len);
    if (e.kind === 'group') {
      const sim = this.simulateGroup(e.from, e.to, e.word, i, len, e.tail);
      this.top = sim.top;
      this.targets = sim.targets;
      this.owners.set(e.word, sim.unit);
      return;
    }
    const unit: EUnit = { clauses: [] };
    unit.clauses.push({ word: e.word, tail: e.tail, notes, origin: unit });
    if (e.target && e.word.kind === 'ana') {
      this.targets.set(e.word, e.target);
      this.owners.set(e.word, unit);
    }
    this.top.push(unit);
  }

  /** Index just past the phrase that starts at (or contains) `pos`. */
  phraseStop(pos: number): number {
    let k = pos;
    while (!this.phraseEnd(k)) k++;
    return k + 1;
  }

  /** Letters a word "really" costs to read: very long words are penalised. */
  readCost(letters: number): number {
    return letters + Math.max(0, letters - 1 - LONG_WORD) * LONG_PENALTY;
  }

  /** Cost of a word break inside a phrase, after note k: cheaper at natural sub-phrase points. */
  breakCost(k: number): number {
    const n = this.notes;
    return n[k].dur > n[k + 1].dur ? SOFT_BREAK : HARD_BREAK;
  }

  /**
   * Lay out new material starting at `pos` as words, optimally: fewest letters,
   * counting breaks inside a phrase, over-long words and stray one-note words
   * as extra cost. Options at each note: a plain stem of any length within its
   * phrase, or any structured word (doubling, copies, references to phrases
   * already named) that ends inside its phrase or exactly at a later phrase end.
   * Returns where the committed words end (at or after the phrase end).
   */
  layoutPhrase(pos: number, stop: number): number {
    type Option = { len: number; cost: number; emit: Emit };
    const n = this.notes.length;
    // Look ahead as far as any structured word starting in this phrase reaches.
    const cands = new Map<number, Candidate[]>();
    let horizon = stop;
    for (let j = pos; j < stop; j++) {
      const cs = this.candidates(j).filter((c) => {
        if (c.emit.kind !== 'clause') return false;
        const end = j + c.len;
        return end <= this.phraseStop(j) || this.phraseEnd(end - 1);
      });
      cands.set(j, cs);
      for (const c of cs) horizon = Math.max(horizon, j + c.len);
    }
    const options: Option[][] = [];
    for (let j = pos; j < horizon; j++) {
      const opts: Option[] = [];
      const pstop = this.phraseStop(j);
      for (let len = 1; len <= Math.min(pstop - j, MAX_WORD_NOTES); len++) {
        const word = stemPlanFor(this.notes, j, len, false);
        const fragment = len === 1 && pstop - j > 1 ? FRAGMENT : 0;
        opts.push({ len, cost: this.readCost(this.wordCost(word, j)) + fragment, emit: { kind: 'clause', word } });
      }
      for (const c of j < stop ? cands.get(j)! : []) opts.push({ len: c.len, cost: this.readCost(c.cost), emit: c.emit });
      options[j - pos] = opts;
    }
    const best = new Array<number>(horizon - pos + 1).fill(Infinity);
    const choice: Option[] = [];
    best[horizon - pos] = 0;
    for (let j = horizon - 1; j >= pos; j--) {
      for (const o of options[j - pos]) {
        const end = j + o.len;
        if (end > horizon) continue;
        const brk = end < n && !this.phraseEnd(end - 1) ? this.breakCost(end - 1) : 0;
        const total = o.cost + brk + best[end - pos];
        // Ties: prefer fewer, longer words.
        if (total < best[j - pos] || (total === best[j - pos] && o.len > choice[j - pos].len)) {
          best[j - pos] = total;
          choice[j - pos] = o;
        }
      }
    }
    // Commit this phrase's words (the last may run past its end); later phrases
    // are laid out afresh, so they can point back at what was just named.
    let j = pos;
    while (j < stop) {
      const o = choice[j - pos];
      this.emit(o.emit, j, o.len);
      j += o.len;
    }
    return j;
  }

  run(): Sentence {
    const notes = this.notes;
    let pos = 0;
    while (pos < notes.length) {
      const stop = this.phraseStop(pos);
      // The whole phrase (or more) as a repeat, variation or group of earlier phrases?
      let whole: (Candidate & { saving: number }) | null = null;
      for (const c of this.candidates(pos)) {
        if (pos + c.len < stop) continue;
        const saving = this.literalCost(pos, c.len) - c.cost;
        if (saving > 0 && (!whole || saving > whole.saving || (saving === whole.saving && c.len > whole.len))) whole = { ...c, saving };
      }
      if (whole) {
        this.emit(whole.emit, pos, whole.len);
        pos += whole.len;
        continue;
      }
      // New material: lay the phrase out as well-shaped words.
      pos = this.layoutPhrase(pos, stop);
    }
    return this.resolve(this.top, this.targets);
  }
}

/** Choose a sentence for a melody (notes with absolute pitches; last rest 0). */
export function planSentence(notes: Note[]): Sentence {
  return new Encoder(notes).run();
}

// ---------------------------------------------------------------------------
// Canonical melodies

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

export interface Encoded {
  name: string;
  canonical: Canonical;
  sentence: Sentence;
  /** Every word of the name, content and function words, with morphemes. */
  words: WordAnalysis[];
}

export function encodeCanonical(canonical: Canonical): Encoded {
  const c = normalizeCanonical(canonical);
  const sentence = planSentence(canonicalToNotes(c));
  const { notes, tokens } = spellSentence(sentence);
  // Safety net: the spelling must expand back to exactly this melody.
  if (JSON.stringify(notesToCanonical(notes)) !== JSON.stringify(c)) throw new Error('Internal error: encoding did not round-trip.');
  return { name: sentenceText(tokens), canonical: c, sentence, words: tokens };
}

/** Name a melody. */
export function encode(melody: Melody): Encoded {
  return encodeCanonical(canonicalize(melody));
}

export function nameOf(melody: Melody): string {
  return encode(melody).name;
}

// ---------------------------------------------------------------------------
// Decoder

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

const isFunctionWord = (w: string, index: number) => index > 0 && (FUNCTION_WORDS as readonly string[]).includes(w);

function readContent(w: string | undefined, wi: number, after?: string): WordPlan {
  if (w === undefined) throw new NameError(`A name can't end with “${after}”: it needs a phrase after it.`, wi);
  if (isFunctionWord(w, wi)) throw new NameError(`“${w}” can't follow “${after}”: a phrase must come between them.`, wi);
  const { plans, far } = parseWord(w, wi === 0);
  if (plans.length === 1) return plans[0];
  if (plans.length > 1) throw new Error(`Internal error: “${w}” can be read ${plans.length} ways.`);
  if (wi === 0 && !/^[aeiou]/.test(w)) throw new NameError(`A name starts with a vowel (the first note has no step to spell), but “${w}” doesn't.`, wi);
  if (wi > 0 && /^[aeiou]/.test(w) && !w.startsWith(PRE_INV) && !w.startsWith(PRE_RETRO)) {
    throw new NameError(`Only the first word starts with a vowel. “${w}” isn't a function word (${FUNCTION_WORDS.join(', ')}) and would need a step, or ${PRE_INV}-/${PRE_RETRO}-/${ANA_HEAD}- to point back.`, wi);
  }
  const ok = w.slice(0, far);
  throw new NameError(`Can't read “${w}”${ok && far < w.length ? ` past “${ok}”` : ''}.`, wi);
}

/** Parse words into a sentence (syntax only; no expansion). */
export function parseSentence(words: string[]): Sentence {
  const s: Sentence = [];
  let i = 0;
  while (i < words.length) {
    if (isFunctionWord(words[i], i)) throw new NameError(`“${words[i]}” needs a phrase before it.`, i);
    const con: Constituent = [];
    for (;;) {
      const clause: Clause = { word: readContent(words[i], i) };
      i++;
      if (words[i] === FW_ON && i > 0) {
        clause.tail = readContent(words[i + 1], i + 1, FW_ON);
        i += 2;
      }
      con.push(clause);
      if (words[i] === FW_AND && i > 0) {
        readContent(words[i + 1], i + 1, FW_AND); // validate early for a clear message
        i++;
        continue;
      }
      break;
    }
    s.push(con);
  }
  return s;
}

export interface Decoded {
  /** The melody exactly as spelled. */
  spelled: Canonical;
  /** The melody in canonical form. */
  canonical: Canonical;
  sentence: Sentence;
  /** Word-by-word analysis of the input as typed. */
  words: WordAnalysis[];
  /** The name the encoder gives this melody. */
  canonicalName: string;
  isCanonical: boolean;
}

export function decode(name: string): Decoded {
  const ws = nameWords(name);
  if (ws.length === 0) throw new NameError('Type a name.', 0);
  const sentence = parseSentence(ws);
  const { notes, tokens } = spellSentence(sentence);
  const spelled = notesToCanonical(notes);
  const enc = encodeCanonical(spelled);
  return {
    spelled,
    canonical: enc.canonical,
    sentence,
    words: tokens.map((t, i) => ({ ...t, text: ws[i] })),
    canonicalName: enc.name,
    isCanonical: cleanName(enc.name) === ws.join(' '),
  };
}

export type { Morpheme };
