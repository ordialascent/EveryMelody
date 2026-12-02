import { describe, expect, it } from 'vitest';
import {
  ALL_ONSETS,
  CODAS,
  VOWELS,
  vowelFor,
  canonicalEquals,
  canonicalize,
  decode,
  encode,
  encodeCanonical,
  parseWord,
  realize,
  spellSentence,
  parseSentence,
  nameWords,
  NameError,
  type Canonical,
  type Melody,
  type WordPlan,
  type Sentence,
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

function randomWord(r: Rand, first: boolean, refsAvailable: number): WordPlan {
  const copies = () => Array.from({ length: r() < 0.5 ? 0 : 1 + int(r, 3) }, () => ({ t: randomStep(r), rest: randomRest(r) }));
  if (!first && refsAvailable > 0 && r() < 0.4) {
    return { kind: 'ana', dist: 1 + int(r, refsAvailable), inv: r() < 0.3, retro: r() < 0.3, t: r() < 0.5 ? 0 : randomStep(r), endRest: randomRest(r), copies: copies() };
  }
  const len = 1 + int(r, 7);
  return {
    kind: 'stem',
    junction: first ? null : randomStep(r),
    notes: Array.from({ length: len }, (_, k) => ({ step: k === 0 ? 0 : randomStep(r), dur: randomDur(r), rest: k === len - 1 ? 0 : randomRest(r) })).map((n, k, a) =>
      // often a small step up at the same length, so bare consonants (CV templates) get exercised
      k > 0 && r() < 0.4 ? { step: 1 + int(r, 7), dur: a[k - 1].dur, rest: k === len - 1 ? 0 : r() < 0.7 ? 0 : n.rest } : n,
    ),
    zzle: len > 1 && r() < 0.3,
    endRest: randomRest(r),
    copies: copies(),
  };
}

/** Random sentences (not necessarily what the encoder would choose), all valid. */
function randomSentence(r: Rand): Sentence {
  for (;;) {
    const s: Sentence = [];
    const n = 1 + int(r, 4);
    for (let c = 0; c < n; c++) {
      const con = [];
      const members = r() < 0.3 ? 2 + int(r, 2) : 1;
      for (let m = 0; m < members; m++) {
        const first = c === 0 && m === 0;
        const clause: { word: WordPlan; tail?: WordPlan } = { word: randomWord(r, first, c + m) };
        if (!first && r() < 0.25) clause.tail = { ...randomWord(r, false, 0), copies: [] };
        con.push(clause);
      }
      s.push(con);
    }
    try {
      spellSentence(s);
      return s;
    } catch (e) {
      if (!(e instanceof NameError)) throw e; // e.g. an ending longer than its phrase: try again
    }
  }
}

describe('grammar', () => {
  it('every spelled content word has exactly one reading, and it is the plan it came from', () => {
    const r = rng(11);
    for (let t = 0; t < 2000; t++) {
      const s = randomSentence(r);
      const { tokens } = spellSentence(s);
      let first = true;
      for (const tok of tokens) {
        if (!tok.plan) continue;
        const { plans } = parseWord(tok.text, first);
        first = false;
        expect(plans.length, `"${tok.text}"`).toBe(1);
        expect(plans[0], `"${tok.text}"`).toEqual(tok.plan);
      }
    }
  });

  it('a spelled sentence parses back to the same syntax tree', () => {
    const r = rng(12);
    for (let t = 0; t < 2000; t++) {
      const s = randomSentence(r);
      const text = spellSentence(s).tokens.map((x) => x.text).join(' ');
      expect(parseSentence(nameWords(text)), text).toEqual(s);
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

  it('structure makes names much shorter than spelling every note', () => {
    const r = rng(9);
    let structured = 0;
    let literal = 0;
    for (let t = 0; t < 500; t++) {
      const c = encodeCanonical(structuredCanonical(r)).canonical;
      structured += encodeCanonical(c).name.replace(/ /g, '').length;
      // the same melody as one plain stem: one syllable per note
      const stem: WordPlan = { kind: 'stem', junction: null, notes: c.map((n, i) => ({ ...n, rest: i === c.length - 1 ? 0 : n.rest })), zzle: false, endRest: 0, copies: [] };
      literal += spellSentence([[{ word: stem }]]).tokens[0].text.length;
    }
    expect(structured / literal).toBeLessThan(0.8);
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
    expect(name('C4 G4:2')).toBe('Ife');
    expect(name('G4 C4:2')).toBe('Ifre');
    expect(name('C4 D4:9')).toBe('Idowi'); // w- extends a length
    expect(name('C4 G5')).toBe('Ifovi'); // v- extends a leap by octaves
  });

  it('CV templates: a bare consonant is a note as long as the one before', () => {
    expect(name('C4 D4 E4')).toBe('Iddo'); // I-d-do: the d is as long as the I
    expect(name('C4 G4 A4')).toBe('Ifdo');
    expect(name('C4 D4 E4:2')).toBe('Idde');
    expect(name('C4 D4 E4 F4 G4 A4 B4 C5:2')).toBe('Iddobdiddoba'); // never two in a row
    // not for steps down or repeated notes: "Ibrdri", "Illi" can't be said or read
    expect(name('C4 B3 A3')).toBe('Ibrodri');
    expect(name('C4 C4 C4')).toBe('Iloli');
    // spelled with all its vowels it is an alias
    expect(decode('Idodi').canonicalName).toBe('Iddo');
  });

  it('dissimilation: a stem vowel never repeats the vowel before it', () => {
    expect(VOWELS[vowelFor(3, false)]).toBe('o'); // 4 units
    expect(VOWELS[vowelFor(0, true)]).toBe('o'); // 1 unit, 2nd syllable...
    expect(VOWELS[vowelFor(0, true, 3)]).toBe('ai'); // ...after an o: ai instead
    expect(VOWELS[vowelFor(5, true, 3)]).toBe('ea'); // 7 units after an o: unaffected
    const r = rng(31);
    for (let t = 0; t < 300; t++) {
      const c = randomCanonical(r, 16).map((n) => ({ ...n, dur: 1 + (n.dur % 5) }));
      for (const w of encodeCanonical(c).words) {
        const vowels = w.morphemes.filter((m) => m.kind === 'note').map((m) => m.text.match(/[aeiou]+/)?.[0]).filter((v) => v);
        for (let i = 1; i < vowels.length; i++) expect(vowels[i], w.text).not.toBe(vowels[i - 1]);
      }
    }
  });

  it('-zzle: every note but the last twice', () => {
    expect(name('C4 C4 G4 G4 A4 A4 G4:2')).toBe('Ifdodrazzle');
  });

  it('-Cy: the block again, moved by C', () => {
    expect(name('C4 D4 E4 C4 C4 D4 E4 C4')).toBe('Iddoprily'); // again
    expect(name('C4 D4 E4 D4 E4 F#4 E4 F#4 G#4')).toBe('Iddodydy'); // up a tone, twice
  });

  it('hV: words that point back, with un- and re-', () => {
    // a long phrase, something else, then the long phrase again
    expect(name('C4 E4 G4 E4 D4 F4:2 r C4 r C4 E4 G4 E4 D4 F4:2')).toMatch(/ Ha$/);
    expect(name('C4 E4 G4:2 r G4 Eb4 C4:2')).toBe('Ipgen Unhife'); // upside down, up a fifth
    expect(name('C4 E4 G4 B4 r B4 G4 E4 C4')).toBe('Ipofyn Rehi'); // C E, again up a fifth; then all of it backwards
  });

  it('syntax: "on" gives a phrase a new ending', () => {
    expect(name('G4:3/4 G4:1/4 A4 G4 C5 B4:2 G4:3/4 G4:1/4 A4 G4 D5 C5:2')).toBe('Elodaidrutbroo Hi on Fodroo');
  });

  it('syntax: "on" can vary a whole run of earlier words, grouping them with "and"', () => {
    const ode =
      'E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4:3/2 D4:1/2 D4:2 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4:3/2 C4:1/2 C4:2';
    expect(name(ode)).toBe('Alebdaledrabredra and Draleddalidrailu Hi on Dredrolai');
  });

  it('lays new material out in phrase-sized words', () => {
    // a scale is one phrase: one word, not fragments
    expect(name('C4 D4 E4 F4 G4 A4 B4 C5:2')).toBe('Iddobdiddoba');
    // words still repeat across a phrase end when that's the structure
    expect(name('C4 D4 E4 C4 C4 D4 E4 C4 E4 F4 G4:2 E4 F4 G4:2')).toBe('Iddoprily Pibdely');
    // Mary had a little lamb: three phrases, three words
    expect(name('E4 D4 C4 D4 E4 E4 E4:2 D4 D4 D4:2 E4 G4 G4:2')).toBe('Idrodriddolile Drilola Digle');
  });

  it('encodes long melodies quickly', () => {
    const r = rng(21);
    const c = structuredCanonical(r);
    while (c.length < 400) c.push(...structuredCanonical(r).map((n, i) => (i === 0 ? { ...n, step: 1 } : n)));
    const t = performance.now();
    const enc = encodeCanonical(c);
    expect(performance.now() - t).toBeLessThan(5000);
    expect(decode(enc.name).isCanonical).toBe(true);
  });

  it('syntax: "and" groups phrases so one word can bring them all back', () => {
    const twinkle =
      'C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2 G4 G4 F4 F4 E4 E4 D4:2 G4 G4 F4 F4 E4 E4 D4:2 C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2';
    expect(name(twinkle)).toBe('Ifdodrazzle and Dribrodridrezzle Fidrobridrezzlely Ha');
    // inside a group, members are visible on their own
    expect(decode('Ipoga and Hi').canonicalName).toBe(decode('Ipoga Hi').canonicalName);
  });

  it('syntax errors are explained', () => {
    expect(() => decode('Ipiga and')).toThrow(/needs a phrase/);
    expect(() => decode('Ipiga on')).toThrow(/needs a phrase/);
    expect(() => decode('Ipiga and on Hi')).toThrow(/can't follow/);
    expect(() => decode('Ipiga Hi on Fidrabo')).toThrow(/replaces the last 3/);
    expect(() => decode('Ipiga or Hi')).toThrow(/function word/);
  });

  it('accepts case, accents and punctuation; words are separated by anything else', () => {
    const a = decode('Ifdodrazzle Dribrodridrezzle');
    expect(decode('ifdodrazzle-DRIBRODRIDREZZLE').canonicalName).toBe(a.canonicalName);
    expect(decode('  ifdodrazzle,  dribrodridrezzle ').isCanonical).toBe(true);
  });

  it('treats other valid spellings as aliases', () => {
    const d = decode('Ilofilo Dilodra'); // spelled out instead of -zzle
    expect(d.isCanonical).toBe(false);
    expect(d.canonicalName).toBe('Ifdodrazzle');
    expect(decode('Ade').canonicalName).toBe('Ido'); // doubled lengths
    expect(decode('Idodibodidodibe').canonicalName).toBe('Iddobdiddoba'); // vowels the template leaves out
    expect(decode('Idon').canonicalName).toBe('Ido'); // trailing silence
  });

  it('rejects unreadable names', () => {
    expect(() => decode('Bob')).toThrow(/vowel/);
    expect(() => decode('Aqa')).toThrow(/read/);
    expect(() => decode('Avi')).toThrow(/read/);
    expect(() => decode('I Ho')).toThrow(/no phrase 4 back/);
    expect(() => decode('')).toThrow();
  });
});
