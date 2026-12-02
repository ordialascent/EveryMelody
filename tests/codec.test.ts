import { describe, expect, it } from 'vitest';
import {
  ALL_ONSETS,
  CODAS,
  VOWELS,
  canonicalEquals,
  canonicalize,
  decode,
  encode,
  encodeCanonical,
  realize,
  syllabify,
  type Canonical,
  type Melody,
} from '../src/codec';
import { parseNotation, formatNotation } from '../src/notation';
import { EXAMPLES } from '../src/examples';

// Deterministic PRNG so failures are reproducible.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function randomCanonical(r: () => number, maxLen = 12): Canonical {
  const len = 1 + Math.floor(r() * maxLen);
  const pick = (weights: [number, number][]) => {
    // weights: [value, weight] mixing common small values and rare huge ones
    const total = weights.reduce((a, [, w]) => a + w, 0);
    let x = r() * total;
    for (const [v, w] of weights) if ((x -= w) < 0) return v;
    return weights[0][0];
  };
  const c: Canonical = [];
  for (let i = 0; i < len; i++) {
    const big = r() < 0.1;
    const step = i === 0 ? 0 : Math.round((r() - 0.5) * (big ? 200 : 26));
    const dur = 1 + (big ? Math.floor(r() * 600) : Math.floor(r() * 8));
    const rest = i === len - 1 ? 0 : pick([[0, 6], [1 + Math.floor(r() * 8), 3], [Math.floor(r() * 500), 1]]);
    c.push({ step, dur, rest });
  }
  return c;
}

describe('alphabet', () => {
  it('every coda + onset cluster splits exactly one way', () => {
    for (const k of CODAS)
      for (const o of ALL_ONSETS) {
        const s = k + o;
        let splits = 0;
        for (let i = 0; i < s.length; i++) if ((CODAS as readonly string[]).includes(s.slice(0, i)) && ALL_ONSETS.includes(s.slice(i))) splits++;
        expect(splits, `cluster "${s}"`).toBe(1);
      }
  });

  it('onsets contain no vowel letters and vowels contain no consonants', () => {
    for (const o of ALL_ONSETS) expect(o).toMatch(/^[^aeiou]+$/);
    for (const c of CODAS) expect(c).toMatch(/^[^aeiou]*$/);
    for (const v of VOWELS) expect(v).toMatch(/^[aeiou]+$/);
  });
});

describe('round trip', () => {
  it('decode(encode(m)) == canonical(m) for many random melodies', () => {
    const r = rng(42);
    for (let t = 0; t < 3000; t++) {
      const c = randomCanonical(r);
      const enc = encodeCanonical(c);
      const dec = decode(enc.name);
      expect(dec.isCanonical, enc.name).toBe(true);
      expect(canonicalEquals(dec.canonical, enc.canonical), enc.name).toBe(true);
    }
  });

  it('different melodies get different names', () => {
    const r = rng(7);
    const seen = new Map<string, string>();
    for (let t = 0; t < 5000; t++) {
      const c = encodeCanonical(randomCanonical(r, 6));
      const key = JSON.stringify(c.canonical);
      const name = c.name.toLowerCase().replace(/\s/g, '');
      if (seen.has(name)) expect(seen.get(name)).toBe(key);
      seen.set(name, key);
    }
  });

  it('is transposition and tempo invariant', () => {
    const m = parseNotation('C4 D4 E4:2 r G4');
    const n = parseNotation('F#5:3 G#5:3 A#5:6 r:3 C#6:3');
    expect(encode(m).name).toBe(encode(n).name);
  });

  it('realize -> canonicalize is the identity on canonical melodies', () => {
    const r = rng(3);
    for (let t = 0; t < 500; t++) {
      const c = encodeCanonical(randomCanonical(r)).canonical;
      expect(canonicalEquals(canonicalize(realize(c, 60)), c)).toBe(true);
    }
  });

  it('names all examples, and they decode back', () => {
    for (const ex of EXAMPLES) {
      const m = parseNotation(ex.notation);
      const name = encode(m).name;
      const back = realize(decode(name).canonical, m.find((e) => e.pitch !== null)!.pitch!);
      expect(encode(back).name).toBe(name);
      // The decoded melody is the original in the original key, up to a tempo factor.
      expect(formatNotation(back)).toBe(formatNotation(canonicalMelody(m)));
    }
  });
});

function canonicalMelody(m: Melody): Melody {
  const first = m.find((e) => e.pitch !== null)!.pitch!;
  return realize(canonicalize(m), first);
}

describe('specific names', () => {
  it('spells the alphabet the documented way', () => {
    expect(encode(parseNotation('C4')).name).toBe('I');
    expect(encode(parseNotation('C4 C4 C4')).name).toBe('Ilili');
    expect(encode(parseNotation('C4 G4:2')).name).toBe('Ifa');
    expect(encode(parseNotation('G4 C4:2')).name).toBe('Ifra');
    expect(encode(parseNotation('C4 r D4')).name).toBe('In Di');
    // a 9-unit note needs a duration modifier syllable
    expect(encode(parseNotation('C4 D4:9')).name).toBe('Idiwi');
    // a leap of 19 semitones = fifth + octave modifier
    expect(encode(parseNotation('C4 G5')).name).toBe('Ifivi');
  });

  it('accepts spacing, case, hyphens and accents', () => {
    const a = decode('In Di');
    expect(decode('in-di').canonicalName).toBe(a.canonicalName);
    expect(decode('  INDI ').isCanonical).toBe(true);
  });

  it('treats non-canonical spellings as aliases', () => {
    // all durations doubled -> same melody as "Idi"... spelled "Ada"
    const d = decode('Ada');
    expect(d.isCanonical).toBe(false);
    expect(d.canonicalName).toBe('Idi');
    // a trailing rest is dropped
    expect(decode('Idin').canonicalName).toBe('Idi');
  });

  it('rejects unreadable names with a position', () => {
    expect(() => decode('Bob')).toThrow(/start with a vowel/);
    expect(() => decode('Aqa')).toThrow(/consonants/);
    expect(() => decode('Aie')).toThrow(/vowels/);
    expect(() => decode('Avi')).toThrow(/octave/);
    expect(() => decode('')).toThrow();
  });

  it('syllabifies', () => {
    expect(syllabify('ifrangdidra').map((s) => s.onset + '|' + s.vowel + '|' + s.coda)).toEqual([
      '|i|',
      'fr|a|ng',
      'd|i|',
      'dr|a|',
    ]);
  });
});
