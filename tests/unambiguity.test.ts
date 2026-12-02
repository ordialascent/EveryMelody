/**
 * A proof, not a sample: no content word can be read in two ways.
 *
 * The word grammar (syllables, bare consonants, extension syllables, codas,
 * a doubling suffix, copies, anaphors) is regular, so it can be written as a finite
 * automaton in which every accepting path is one reading. A word is ambiguous
 * exactly when two different accepting paths spell the same letters. That is
 * decidable: walk two copies of the automaton in step over the same letters
 * (the "square" automaton), and look for a way to split up and still both
 * accept. No such way means no ambiguous word exists, of any length.
 *
 * Because the proof is only as good as the automaton, the automaton is also
 * checked against the real parser: on random words, both must find the same
 * number of readings.
 *
 * Values (which vowel means which length, ablaut, dissimilation) don't change
 * where the morphemes are, so they don't matter here: the parser turns each
 * split into exactly one value.
 *
 * The sentence level (function words, see FW_AND and FW_ON) is checked at the end: its
 * grammar is LL(1), so every sequence of words has at most one tree.
 */
import { describe, expect, it } from 'vitest';
import {
  ANA_HEAD,
  BARE_ONSETS,
  CODAS,
  COPY_NUC,
  DOWN_ONSETS,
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
  parseWord,
  parseSentence,
  FW_AND,
  FW_ON,
} from '../src/codec';

// ---------------------------------------------------------------------------
// A small NFA with epsilon edges

interface Edge {
  from: number;
  to: number;
  /** One letter, or '' for epsilon. */
  ch: string;
}

class NFA {
  n = 0;
  edges: Edge[] = [];
  out: Edge[][] = [];
  finals = new Set<number>();

  state(): number {
    this.out.push([]);
    return this.n++;
  }
  edge(from: number, ch: string, to: number) {
    const e = { from, to, ch };
    this.edges.push(e);
    this.out[from].push(e);
  }
  eps(from: number, to: number) {
    this.edge(from, '', to);
  }
  /** Spell a literal from `from`; returns the state after it (fresh states). */
  lit(from: number, s: string, to = -1): number {
    let at = from;
    for (let i = 0; i < s.length; i++) {
      const next = i === s.length - 1 && to >= 0 ? to : this.state();
      this.edge(at, s[i], next);
      at = next;
    }
    if (s.length === 0) {
      if (to < 0) return from;
      this.eps(from, to);
      return to;
    }
    return at;
  }
  /** One of several literals, each on its own path, joined at a new state. */
  oneOf(from: number, options: readonly string[]): number {
    const to = this.state();
    for (const o of options) this.lit(from, o, to);
    return to;
  }
  /** body*: zero or more repetitions (body must read at least one letter). */
  star(from: number, body: (s: number) => number): number {
    const loop = this.state();
    this.eps(from, loop);
    this.eps(body(loop), loop);
    return loop;
  }
  /** body+ */
  plus(from: number, body: (s: number) => number): number {
    return this.star(body(from), body);
  }
}

// ---------------------------------------------------------------------------
// The word grammar, mirroring Parser in src/codec/morphology.ts

const STEP_ONSETS = [SAME_ONSET, ...UP_ONSETS, ...DOWN_ONSETS];
const MOVE_ONSETS = STEP_ONSETS.filter((o) => o !== SAME_ONSET);

function buildWordNFA(firstWord: boolean): { nfa: NFA; start: number } {
  const a = new NFA();
  const start = a.state();

  const vowel = (s: number) => a.oneOf(s, VOWELS);
  const mod = (letter: string) => (s: number) => vowel(a.lit(s, letter));
  const mods = (s: number, letter: string) => a.star(s, mod(letter));
  const codaNonEmpty = (s: number) => a.oneOf(s, CODAS.filter((c) => c));
  const coda = (s: number) => a.oneOf(s, CODAS); // includes '' (epsilon)
  const rest = (s: number) => coda(mods(s, MOD_REST));

  /**
   * After the vowel of a syllable: octave mods (if allowed), duration mods,
   * rest. Two exits: `plain` (nothing at all) and `other` (something). Each
   * reading takes exactly one path: the first non-empty part decides.
   */
  const tail = (v: number, octAllowed: boolean) => {
    const plain = a.state();
    const other = a.state();
    a.eps(v, plain);
    if (octAllowed) a.eps(rest(mods(a.plus(v, mod(MOD_OCTAVE)), MOD_DURATION)), other);
    a.eps(rest(a.plus(v, mod(MOD_DURATION))), other);
    a.eps(coda(a.plus(v, mod(MOD_REST))), other);
    a.eps(codaNonEmpty(v), other);
    return { plain, other };
  };

  /** A full syllable; returns its plain / other exits. */
  const syllable = (s: number, first: boolean) => {
    const plain = a.state();
    const other = a.state();
    const add = (v: number, oct: boolean) => {
      const t = tail(v, oct);
      a.eps(t.plain, plain);
      a.eps(t.other, other);
    };
    if (first) add(vowel(s), false);
    else {
      add(vowel(a.lit(s, SAME_ONSET)), false);
      add(vowel(a.oneOf(s, MOVE_ONSETS)), true);
    }
    return { plain, other };
  };

  /** onset nucleus octave-mods rest (copies, transpositions) */
  const stepAffix = (s: number, nucleus: string) => {
    const end = a.state();
    a.eps(rest(a.lit(a.lit(s, SAME_ONSET), nucleus)), end);
    a.eps(rest(mods(a.lit(a.oneOf(s, MOVE_ONSETS), nucleus), MOD_OCTAVE)), end);
    return end;
  };
  const copies = (s: number) => a.star(s, (x) => stepAffix(x, COPY_NUC));

  // Stem: syllables, with bare consonants only after a plain syllable and
  // always followed by a full syllable.
  {
    const afterPlain = a.state();
    const afterOther = a.state();
    const first = syllable(start, firstWord);
    a.eps(first.plain, afterPlain);
    a.eps(first.other, afterOther);
    const afterBare = a.oneOf(afterPlain, BARE_ONSETS);
    for (const from of [afterPlain, afterOther, afterBare]) {
      const s = syllable(from, false);
      a.eps(s.plain, afterPlain);
      a.eps(s.other, afterOther);
    }
    const stemEnd = a.state();
    a.eps(afterPlain, stemEnd);
    a.eps(afterOther, stemEnd);
    const preCopies = a.state();
    a.eps(stemEnd, preCopies);
    a.eps(rest(a.lit(stemEnd, ZZLE)), preCopies);
    a.finals.add(copies(preCopies));
  }

  // Anaphor: un? re? h vowel duration-mods (rest | onset e octave-mods rest) copies
  if (!firstWord) {
    const beforeRe = a.state();
    a.eps(start, beforeRe);
    a.lit(start, PRE_INV, beforeRe);
    const beforeH = a.state();
    a.eps(beforeRe, beforeH);
    a.lit(beforeRe, PRE_RETRO, beforeH);
    const idx = mods(vowel(a.lit(beforeH, ANA_HEAD)), MOD_DURATION);
    const base = a.state();
    a.eps(rest(idx), base);
    a.eps(stepAffix(idx, TRANS_NUC), base);
    a.finals.add(copies(base));
  }
  return { nfa: a, start };
}

// ---------------------------------------------------------------------------
// Epsilon removal that keeps count of paths, so no ambiguity can hide in it

interface Letter {
  from: number;
  to: number;
  ch: string;
  id: number;
}

function removeEpsilons(a: NFA): { letters: Letter[][]; accept: Map<number, number>; epsAmbiguous: string | null } {
  // number of distinct epsilon paths from p to q (epsilon edges form a DAG here)
  const closure: Map<number, number>[] = [];
  let epsAmbiguous: string | null = null;
  const visiting = new Set<number>();
  const close = (p: number): Map<number, number> => {
    if (closure[p]) return closure[p];
    if (visiting.has(p)) throw new Error(`epsilon cycle at ${p}`);
    visiting.add(p);
    const m = new Map<number, number>([[p, 1]]);
    for (const e of a.out[p])
      if (e.ch === '')
        for (const [q, c] of close(e.to)) {
          m.set(q, (m.get(q) ?? 0) + c);
        }
    visiting.delete(p);
    for (const [q, c] of m) if (c > 1 && !epsAmbiguous) epsAmbiguous = `state ${q} is reached from ${p} by ${c} silent paths`;
    closure[p] = m;
    return m;
  };
  const letters: Letter[][] = [];
  const accept = new Map<number, number>();
  let id = 0;
  for (let p = 0; p < a.n; p++) {
    letters.push([]);
    for (const [q, c] of close(p)) {
      for (const e of a.out[q]) if (e.ch !== '') for (let k = 0; k < c; k++) letters[p].push({ from: p, to: e.to, ch: e.ch, id: id++ });
      if (a.finals.has(q)) accept.set(p, (accept.get(p) ?? 0) + c);
    }
  }
  return { letters, accept, epsAmbiguous };
}

/** Number of accepting paths spelling `w`. */
function countPaths(letters: Letter[][], accept: Map<number, number>, start: number, w: string): number {
  let cur = new Map<number, number>([[start, 1]]);
  for (const ch of w) {
    const next = new Map<number, number>();
    for (const [p, c] of cur) for (const e of letters[p]) if (e.ch === ch) next.set(e.to, (next.get(e.to) ?? 0) + c);
    cur = next;
  }
  let total = 0;
  for (const [p, c] of cur) total += c * (accept.get(p) ?? 0);
  return total;
}

/**
 * Is there a string with two accepting paths? Search the square automaton
 * for a pair of paths over the same letters that differ somewhere and both
 * accept. Returns a witness, or null.
 */
function findAmbiguity(letters: Letter[][], accept: Map<number, number>, start: number): string | null {
  for (const [p, c] of accept) if (p === start && c > 1) return '';
  type Node = { p: number; q: number; split: boolean };
  const key = (n: Node) => `${n.p},${n.q},${n.split ? 1 : 0}`;
  const seen = new Map<string, { prev: string | null; ch: string }>();
  const first: Node = { p: start, q: start, split: false };
  seen.set(key(first), { prev: null, ch: '' });
  const queue: Node[] = [first];
  const witness = (k: string) => {
    let s = '';
    for (let at: string | null = k; at; at = seen.get(at)!.prev) s = seen.get(at)!.ch + s;
    return s;
  };
  while (queue.length) {
    const n = queue.shift()!;
    const k = key(n);
    if (n.split && accept.has(n.p) && accept.has(n.q)) return witness(k);
    if (!n.split && n.p === n.q && (accept.get(n.p) ?? 0) > 1) return witness(k);
    for (const e of letters[n.p])
      for (const f of letters[n.q]) {
        if (e.ch !== f.ch) continue;
        const m: Node = { p: e.to, q: f.to, split: n.split || e.id !== f.id };
        // once split, (p, q) and (q, p) are the same question
        if (m.split && m.p > m.q) [m.p, m.q] = [m.q, m.p];
        const mk = key(m);
        if (seen.has(mk)) continue;
        seen.set(mk, { prev: k, ch: e.ch });
        queue.push(m);
      }
  }
  return null;
}

/** A random word the automaton accepts (a random walk to a final state). */
function randomAccepted(letters: Letter[][], accept: Map<number, number>, start: number, r: () => number): string | null {
  let p = start;
  let w = '';
  for (let k = 0; k < 40; k++) {
    if (accept.has(p) && r() < 0.25) return w;
    const out = letters[p];
    if (!out.length) return accept.has(p) ? w : null;
    const e = out[Math.floor(r() * out.length)];
    w += e.ch;
    p = e.to;
  }
  return accept.has(p) ? w : null;
}

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

describe('unambiguity proof', () => {
  for (const firstWord of [true, false]) {
    const label = firstWord ? 'first words' : 'later words';
    const { nfa, start } = buildWordNFA(firstWord);
    const { letters, accept, epsAmbiguous } = removeEpsilons(nfa);

    it(`${label}: the automaton reads every word one way at most (any length)`, () => {
      expect(epsAmbiguous).toBeNull();
      expect(findAmbiguity(letters, accept, start)).toBeNull();
    });

    it(`${label}: the automaton agrees with the parser`, () => {
      const r = rng(firstWord ? 5 : 6);
      let tried = 0;
      for (let t = 0; t < 3000; t++) {
        const w = randomAccepted(letters, accept, start, r);
        if (w === null) continue;
        tried++;
        expect(parseWord(w, firstWord).plans.length, w).toBe(countPaths(letters, accept, start, w));
      }
      expect(tried).toBeGreaterThan(1000);
      // and strings that are not words: both say no
      const alphabet = 'abdefghiklmnoprstuvwxyz';
      for (let t = 0; t < 3000; t++) {
        const w = Array.from({ length: 1 + Math.floor(r() * 8) }, () => alphabet[Math.floor(r() * alphabet.length)]).join('');
        expect(parseWord(w, firstWord).plans.length, w).toBe(countPaths(letters, accept, start, w));
      }
    });
  }

  it('the proof would catch an ambiguous grammar', () => {
    // sanity check of the checker itself: a coda "nd" next to coda "n" + a
    // bare "d" (the clash the rules for bare consonants prevent)
    const a = new NFA();
    const s = a.state();
    const v = a.oneOf(s, ['i']);
    const end = a.state();
    a.lit(v, 'nd', end); // coda nd
    a.lit(a.lit(v, 'n'), 'd', end); // coda n, then bare d
    a.finals.add(end);
    const { letters, accept } = removeEpsilons(a);
    expect(findAmbiguity(letters, accept, s)).toBe('ind');
  });

  it('sentences: one tree per sequence of words (LL(1) grammar, checked exhaustively up to 9 words)', () => {
    // Name := Constituent+ ; Constituent := Clause (FW_AND Clause)* ; Clause := C (FW_ON C)?
    // Count trees by brute force for every sequence of C / and / on.
    const count = (t: string[]): number => {
      // trees of Name over t: split into constituents; each constituent into clauses
      const clause = (x: string[]) => (x.length === 1 && x[0] === 'C' ? 1 : x.length === 3 && x[0] === 'C' && x[1] === FW_ON && x[2] === 'C' ? 1 : 0);
      const constituent = (x: string[]): number => {
        let n = clause(x);
        for (let i = 1; i < x.length - 1; i++) if (x[i] === FW_AND) n += clause(x.slice(0, i)) * constituent(x.slice(i + 1));
        return n;
      };
      const name = (x: string[]): number => {
        if (!x.length) return 0;
        let n = constituent(x);
        for (let i = 1; i < x.length; i++) n += constituent(x.slice(0, i)) * name(x.slice(i));
        return n;
      };
      return name(t);
    };
    const syms = ['C', FW_AND, FW_ON];
    let valid = 0;
    for (let len = 1; len <= 9; len++)
      for (let k = 0; k < 3 ** len; k++) {
        const t = Array.from({ length: len }, (_, i) => syms[Math.floor(k / 3 ** i) % 3]);
        if (t[0] !== 'C') continue; // a first word is always content ("Il" is i + l)
        const n = count(t);
        expect(n, t.join(' ')).toBeLessThanOrEqual(1);
        // and the real parser accepts exactly these
        const words = t.map((x, i) => (x === 'C' ? (i === 0 ? 'idi' : ANA_HEAD + 'i') : x));
        if (n === 1) {
          valid++;
          expect(() => parseSentence(words), words.join(' ')).not.toThrow();
        } else expect(() => parseSentence(words), words.join(' ')).toThrow();
      }
    expect(valid).toBeGreaterThan(100);
  });
});
