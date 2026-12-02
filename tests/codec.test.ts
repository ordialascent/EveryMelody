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
  parseWord,
  realize,
  spellPlans,
  type Canonical,
  type Melody,
  type WordPlan,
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
type Rand = () => number;
const int = (r: Rand, n: number) => Math.floor(r() * n);

function randomStep(r: Rand, big = 0.08) {
  const x = r() < big ? Math.round((r() - 0.5) * 120) : int(r, 25) - 12;
  return x === 0 ? 0 : x; // no -0
}
function randomDur(r: Rand) {
  return r() < 0.08 ? 1 + int(r, 200) : 1 + int(r, 8);
}
function randomRest(r: Rand) {
  const x = r();
  return x < 0.7 ? 0 : x < 0.95 ? 1 + int(r, 8) : int(r, 300);
}

/** Random melody: unstructured notes. */
function randomCanonical(r: Rand, maxLen = 12): Canonical {
  const len = 1 + int(r, maxLen);
  return Array.from({ length: len }, (_, i) => ({
    step: i === 0 ? 0 : randomStep(r),
    dur: randomDur(r),
    rest: i === len - 1 ? 0 : randomRest(r),
  }));
}

/** Random melody with musical structure: repeats, sequences, doubled notes, inversions. */
function structuredCanonical(r: Rand): Canonical {
  const out: Canonical = [];
  const motifs: Canonical[] = [];
  const parts = 1 + int(r, 5);
  for (let p = 0; p < parts; p++) {
    let m: Canonical;
    const kind = r();
    if (motifs.length && kind < 0.35) {
      m = motifs[int(r, motifs.length)].map((n) => ({ ...n }));
      if (r() < 0.3) m = m.map((n, i) => ({ ...n, step: i === 0 ? 0 : -n.step }));
    } else {
      m = randomCanonical(r, 5);
      if (r() < 0.3) m = m.flatMap((n, i) => (i < m.length - 1 ? [{ ...n, rest: 0 }, { step: 0, dur: n.dur, rest: n.rest }] : [n]));
      motifs.push(m);
    }
    const reps = r() < 0.4 ? 1 + int(r, 3) : 0;
    const t = int(r, 9) - 4;
    for (let k = 0; k <= reps; k++) {
      m.forEach((n, i) => out.push({ ...n, step: i === 0 ? (out.length ? (k > 0 ? t - m.slice(1).reduce((a, x) => a + x.step, 0) : randomStep(r, 0)) : 0) : n.step }));
      out[out.length - 1].rest = r() < 0.5 ? 0 : 1 + int(r, 3);
    }
  }
  out[out.length - 1].rest = 0;
  return out;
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
    for (const o of ALL_ONSETS) expect(o).toMatch(/^[^aeiouy]+$/);
    for (const c of CODAS) expect(c).toMatch(/^[^aeiouy]*$/);
    for (const v of VOWELS) expect(v).toMatch(/^[aeiou]+$/);
  });
});

/** Random word plans (not necessarily what the encoder would choose). */
function randomPlans(r: Rand): WordPlan[] {
  const n = 1 + int(r, 5);
  const plans: WordPlan[] = [];
  const copies = () => Array.from({ length: r() < 0.5 ? 0 : 1 + int(r, 3) }, () => ({ t: randomStep(r), rest: randomRest(r) }));
  for (let wi = 0; wi < n; wi++) {
    if (wi > 0 && r() < 0.4) {
      plans.push({ kind: 'ana', dist: 1 + int(r, wi), inv: r() < 0.3, retro: r() < 0.3, t: r() < 0.5 ? 0 : randomStep(r), endRest: randomRest(r), copies: copies() });
    } else {
      const len = 1 + int(r, 5);
      plans.push({
        kind: 'stem',
        junction: wi === 0 ? null : randomStep(r),
        notes: Array.from({ length: len }, (_, k) => ({ step: k === 0 ? 0 : randomStep(r), dur: randomDur(r), rest: k === len - 1 ? 0 : randomRest(r) })),
        zzle: len > 1 && r() < 0.3,
        endRest: randomRest(r),
        copies: copies(),
      });
    }
  }
  return plans;
}

describe('grammar', () => {
  it('every spelled word has exactly one reading, and it is the plan it came from', () => {
    const r = rng(11);
    for (let t = 0; t < 3000; t++) {
      const plans = randomPlans(r);
      const { words } = spellPlans(plans);
      words.forEach((w, wi) => {
        const { plans: readings } = parseWord(w.text, wi === 0);
        expect(readings.length, `"${w.text}"`).toBe(1);
        expect(readings[0], `"${w.text}"`).toEqual(plans[wi]);
      });
    }
  });
});

describe('round trip', () => {
  it('decode(encode(m)) == canonical(m) for random melodies', () => {
    const r = rng(42);
    for (let t = 0; t < 1500; t++) {
      const c = randomCanonical(r);
      const enc = encodeCanonical(c);
      const dec = decode(enc.name);
      expect(dec.isCanonical, enc.name).toBe(true);
      expect(canonicalEquals(dec.canonical, enc.canonical), enc.name).toBe(true);
    }
  });

  it('decode(encode(m)) == canonical(m) for structured melodies', () => {
    const r = rng(5);
    for (let t = 0; t < 1500; t++) {
      const c = structuredCanonical(r);
      const enc = encodeCanonical(c);
      const dec = decode(enc.name);
      expect(dec.isCanonical, enc.name).toBe(true);
      expect(canonicalEquals(dec.canonical, enc.canonical), enc.name).toBe(true);
    }
  });

  it('different melodies get different names', () => {
    const r = rng(7);
    const seen = new Map<string, string>();
    for (let t = 0; t < 3000; t++) {
      const c = encodeCanonical(t % 2 ? randomCanonical(r, 6) : structuredCanonical(r));
      const key = JSON.stringify(c.canonical);
      const name = c.name.toLowerCase();
      if (seen.has(name)) expect(seen.get(name)).toBe(key);
      seen.set(name, key);
    }
  });

  it('structure makes names shorter than one syllable per note', () => {
    const r = rng(9);
    let notes = 0;
    let letters = 0;
    for (let t = 0; t < 500; t++) {
      const c = structuredCanonical(r);
      notes += c.length;
      letters += encodeCanonical(c).name.replace(/ /g, '').length;
    }
    expect(letters / notes).toBeLessThan(2.4);
  });

  it('is transposition and tempo invariant', () => {
    const m = parseNotation('C4 D4 E4:2 r G4');
    const n = parseNotation('F#5:3 G#5:3 A#5:6 r:3 C#6:3');
    expect(encode(m).name).toBe(encode(n).name);
  });

  it('realize -> canonicalize is the identity on canonical melodies', () => {
    const r = rng(3);
    for (let t = 0; t < 300; t++) {
      const c = encodeCanonical(structuredCanonical(r)).canonical;
      expect(canonicalEquals(canonicalize(realize(c, 60)), c)).toBe(true);
    }
  });

  it('names all examples, and they decode back', () => {
    for (const ex of EXAMPLES) {
      const m = parseNotation(ex.notation);
      const name = encode(m).name;
      const back = realize(decode(name).canonical, m.find((e) => e.pitch !== null)!.pitch!);
      expect(encode(back).name).toBe(name);
      expect(formatNotation(back)).toBe(formatNotation(canonicalMelody(m)));
    }
  });
});

function canonicalMelody(m: Melody): Melody {
  const first = m.find((e) => e.pitch !== null)!.pitch!;
  return realize(canonicalize(m), first);
}

describe('morphology', () => {
  const name = (s: string) => encode(parseNotation(s)).name;

  it('spells plain material as syllables', () => {
    expect(name('C4')).toBe('I');
    expect(name('C4 G4:2')).toBe('Ifa');
    expect(name('G4 C4:2')).toBe('Ifra');
    expect(name('C4 D4:9')).toBe('Idiwi'); // w- extends a length
    expect(name('C4 G5')).toBe('Ifivi'); // v- extends a leap by octaves
  });

  it('-zzle: every note but the last twice', () => {
    expect(name('C4 C4 G4 G4 A4 A4 G4:2')).toBe('Ifididrazzle');
  });

  it('-Cy: the block again, moved by C', () => {
    expect(name('C4 D4 E4 C4 C4 D4 E4 C4')).toBe('Ididiprily'); // again
    expect(name('C4 D4 E4 D4 E4 F#4 E4 F#4 G#4')).toBe('Idididydy'); // up a tone, twice
  });

  it('hV: words that point back, with un- and re-', () => {
    // a long phrase, something else, then the long phrase again
    expect(name('C4 E4 G4 E4 D4 F4:2 r C4 r C4 E4 G4 E4 D4 F4:2')).toMatch(/ Ha$/);
    expect(name('C4 E4 G4:2 r G4 Eb4 C4:2')).toBe('Ipigan Unhife'); // upside down, up a fifth
    expect(name('C4 E4 G4 B4 r B4 G4 E4 C4')).toBe('Ipifyn Rehi'); // C E, again up a fifth; then all of it backwards
  });

  it('accepts case, accents and punctuation; words are separated by anything else', () => {
    const a = decode('Ifididrazzle Dribridridrazzle');
    expect(decode('ifididrazzle-DRIBRIDRIDRAZZLE').canonicalName).toBe(a.canonicalName);
    expect(decode('  ifididrazzle,  dribridridrazzle ').isCanonical).toBe(true);
  });

  it('treats other valid spellings as aliases', () => {
    const d = decode('Ilifilidilidra'); // spelled out instead of -zzle
    expect(d.isCanonical).toBe(false);
    expect(d.canonicalName).toBe('Ifididrazzle');
    expect(decode('Ada').canonicalName).toBe('Idi'); // doubled lengths
    expect(decode('Idin').canonicalName).toBe('Idi'); // trailing silence
  });

  it('rejects unreadable names', () => {
    expect(() => decode('Bob')).toThrow(/vowel/);
    expect(() => decode('Aqa')).toThrow(/read/);
    expect(() => decode('Avi')).toThrow(/read/);
    expect(() => decode('I Ho')).toThrow(/back/);
    expect(() => decode('')).toThrow();
  });
});
