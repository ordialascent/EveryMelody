import { describe, expect, it } from 'vitest';
import { decode, encode, encodeCanonical, fromEnglish, looksLikeEnglish, nameToBits, PhraseError, toEnglish } from '../src/codec';
import { ADJECTIVES, NOUNS, PREPOSITIONS, VERBS } from '../src/codec/english/words';
import { ALPHABET } from '../src/codec/english/alphabet';
import { COUNTS } from '../src/codec/english/model';
import { parseNotation } from '../src/notation';
import { EXAMPLES } from '../src/examples';
import type { Canonical } from '../src/codec';

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

describe('English phrases', () => {
  it('word lists have power-of-two sizes and share no words', () => {
    expect([ADJECTIVES.length, NOUNS.length, VERBS.length, PREPOSITIONS.length]).toEqual([256, 512, 128, 16]);
    const all = [...ADJECTIVES, ...NOUNS, ...VERBS, ...PREPOSITIONS];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain('the');
    expect(all).not.toContain('and');
    for (const w of all) expect(w).toMatch(/^[a-z]+$/);
  });

  it('model entries cover the whole alphabet', () => {
    for (const v of Object.values(COUNTS)) expect(v.split('.')).toHaveLength(ALPHABET.length);
  });

  it('gives a fixed phrase for a known name', () => {
    expect(toEnglish('Iddobdiddoba')).toBe('The knotted lamb perched above the hazelnut, and the eager fox slept.');
  });

  it('round-trips every example', () => {
    for (const e of EXAMPLES) {
      const name = encode(parseNotation(e.notation)).name;
      const phrase = toEnglish(name);
      expect(phrase).toMatch(/^The [a-z ,]+\.$/);
      expect(fromEnglish(phrase)).toBe(name.toLowerCase());
    }
  });

  it('round-trips random melodies: melody -> name -> phrase -> name -> melody', () => {
    const r = rng(11);
    for (let i = 0; i < 300; i++) {
      const len = 1 + Math.floor(r() * 30);
      const c: Canonical = Array.from({ length: len }, (_, j) => ({
        step: j === 0 ? 0 : Math.floor(r() * 25) - 12,
        dur: 1 + Math.floor(r() * (r() < 0.1 ? 60 : 4)),
        rest: j === len - 1 || r() < 0.8 ? 0 : 1 + Math.floor(r() * 4),
      }));
      const enc = encodeCanonical(c);
      const phrase = toEnglish(enc.name);
      const name = fromEnglish(phrase);
      expect(name).toBe(enc.name.toLowerCase());
      expect(decode(name).canonical).toEqual(enc.canonical);
    }
  });

  it('uses about as many bits as the name carries (no slack beyond a bit)', () => {
    // The chosen fraction is the shortest one: dropping its last bit leaves the interval.
    const bits = nameToBits('Ifdoraza il Rimorireza Firomirezaly Va');
    expect(bits.endsWith('1')).toBe(true);
  });

  it('reads phrases loosely: case, punctuation, "the" and "and" do not matter', () => {
    const p = toEnglish('Iddosily Pibdely');
    const loose = p.toUpperCase().replace(/[,.]/g, ' ; ').replace(/\bTHE\b/g, '');
    expect(fromEnglish(loose)).toBe('iddosily pibdely');
  });

  it('tells phrases from names, and reports unknown words', () => {
    expect(looksLikeEnglish('The quiet fox slept.')).toBe(true);
    expect(looksLikeEnglish('Ifdoraza il Rimorireza')).toBe(false);
    expect(() => fromEnglish('the quiet zebu slept')).toThrow(PhraseError);
    expect(() => fromEnglish('the and')).toThrow(PhraseError);
  });
});
