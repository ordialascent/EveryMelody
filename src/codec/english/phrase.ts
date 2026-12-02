/**
 * Name <-> English phrase. Reversible: fromEnglish(toEnglish(name)) === name.
 *
 *   name   --(arithmetic coding, frozen letter model)-->  a short run of bits
 *   bits   --(word lists, 4–9 bits per word)----------->  "The quiet fox slept beneath the lantern."
 *
 * 1. Arithmetic coding. Each letter of the name (plus an end mark '$') gets a
 *    share of [0, 1) in proportion to how likely the model finds it after the
 *    two letters before it. The name becomes a nested interval; likely names
 *    get wide intervals. We pick the shortest binary fraction m / 2^k inside
 *    the interval: those k bits are the whole name. Everything is exact
 *    (BigInt), so decoding retraces the same steps.
 * 2. Phrase. The bits are read in fixed-size fields and each field picks a word
 *    from a list: "the ADJ NOUN VERB PREP the NOUN" carries 8+9+7+4+9 = 37 bits,
 *    and the last clause may stop after the verb (24 bits). Missing bits at the
 *    end are zeros, which don't change the fraction.
 *
 * Reading a phrase back only looks at the list words, in order; "the", "and",
 * capitals and punctuation are ignored.
 */
import { ALPHABET, ORDER } from './alphabet';
import { COUNTS } from './model';
import { ADJECTIVES, NOUNS, PREPOSITIONS, VERBS } from './words';

/** Bump when the model or word lists change: older phrases then read differently. */
export const PHRASE_VERSION = 1;

const END = '$';
const MAX_LETTERS = 4000;

// ---------------------------------------------------------------------------
// Letter model

interface Dist {
  /** freq[i]: weight of ALPHABET[i]; cum[i]: sum of the weights before it. */
  freq: bigint[];
  cum: bigint[];
  total: bigint;
}

const dists = new Map<string, Dist>();

function dist(ctx: string): Dist {
  let d = dists.get(ctx);
  if (d) return d;
  const raw = COUNTS[ctx]?.split('.') ?? [];
  if (raw.length && raw.length !== ALPHABET.length) throw new Error(`Bad model entry for "${ctx}".`);
  // +1 so every letter stays possible after every context.
  const freq = ALPHABET.split('').map((_, i) => BigInt(raw[i] ? parseInt(raw[i], 36) : 0) * 4n + 1n);
  const cum: bigint[] = [];
  let total = 0n;
  for (const f of freq) {
    cum.push(total);
    total += f;
  }
  d = { freq, cum, total };
  dists.set(ctx, d);
  return d;
}

const contextAt = (s: string, i: number) => s.slice(i - ORDER, i);

// ---------------------------------------------------------------------------
// Words and bits

/** One field of the phrase: which list, and how many bits a word from it carries. */
interface Slot {
  list: readonly string[];
  bits: number;
}
const slot = (list: readonly string[]): Slot => ({ list, bits: Math.log2(list.length) });
const ADJ = slot(ADJECTIVES);
const NOUN = slot(NOUNS);
const VERB = slot(VERBS);
const PREP = slot(PREPOSITIONS);
const HEAD = [ADJ, NOUN, VERB];
const TAIL = [PREP, NOUN];
const bitsOf = (slots: Slot[]) => slots.reduce((a, s) => a + s.bits, 0);
const HEAD_BITS = bitsOf(HEAD);
const CLAUSE_BITS = HEAD_BITS + bitsOf(TAIL);

const wordIndex = new Map<string, { slot: Slot; index: number }>();
for (const s of [ADJ, NOUN, VERB, PREP]) {
  if (!Number.isInteger(s.bits)) throw new Error('Word lists must have a power-of-two length.');
  s.list.forEach((w, index) => {
    if (wordIndex.has(w)) throw new Error(`"${w}" is in two word lists.`);
    wordIndex.set(w, { slot: s, index });
  });
}

export class PhraseError extends Error {}

// ---------------------------------------------------------------------------
// Name -> phrase

function nameText(name: string): string {
  const t = name.toLowerCase().trim().replace(/\s+/g, ' ');
  for (const ch of t) if (ch === END || !ALPHABET.includes(ch)) throw new PhraseError(`Can't spell "${ch}" in a phrase.`);
  return t;
}

/** The shortest bit string whose binary fraction lands inside the name's interval. */
export function nameToBits(name: string): string {
  const s = END.repeat(ORDER) + nameText(name) + END;
  // Interval [low / den, (low + width) / den).
  let low = 0n;
  let width = 1n;
  let den = 1n;
  for (let i = ORDER; i < s.length; i++) {
    const d = dist(contextAt(s, i));
    const k = ALPHABET.indexOf(s[i]);
    low = low * d.total + d.cum[k] * width;
    width *= d.freq[k];
    den *= d.total;
  }
  // Smallest k with m = ceil(low * 2^k / den) and m / 2^k < (low + width) / den.
  for (let k = 0; ; k++) {
    const scaled = low << BigInt(k);
    const m = (scaled + den - 1n) / den;
    if (m * den < (low + width) << BigInt(k)) return k === 0 ? '' : m.toString(2).padStart(k, '0');
  }
}

/** Read letters off the fraction 0.bits until the end mark. */
export function bitsToName(bits: string): string {
  let num = bits ? BigInt('0b' + bits) : 0n;
  let den = 1n << BigInt(bits.length);
  let s = END.repeat(ORDER);
  for (let n = 0; n < MAX_LETTERS; n++) {
    const d = dist(contextAt(s, s.length));
    // Find the letter whose share holds num / den: cum <= num * total / den < cum + freq.
    const t = num * d.total;
    let k = 0;
    while (k + 1 < ALPHABET.length && d.cum[k + 1] * den <= t) k++;
    num = t - d.cum[k] * den;
    den *= d.freq[k];
    const ch = ALPHABET[k];
    if (ch === END) return s.slice(ORDER);
    s += ch;
  }
  throw new PhraseError('That phrase is too long to be a name.');
}

function capitalize(w: string): string {
  return w[0].toUpperCase() + w.slice(1);
}

/** Spell a name as English sentences. */
export function toEnglish(name: string): string {
  const bits = nameToBits(name);
  const clauses: string[] = [];
  let pos = 0;
  const take = (s: Slot) => {
    const chunk = bits.slice(pos, pos + s.bits).padEnd(s.bits, '0');
    pos += s.bits;
    return s.list[parseInt(chunk, 2)];
  };
  do {
    const left = bits.length - pos;
    const [a, n, v] = HEAD.map(take);
    let c = `the ${a} ${n} ${v}`;
    if (left > HEAD_BITS) {
      const [p, o] = TAIL.map(take);
      c += ` ${p} the ${o}`;
    }
    clauses.push(c);
  } while (pos < bits.length);
  const text = clauses.length > 1 ? clauses.slice(0, -1).join(', ') + ', and ' + clauses[clauses.length - 1] : clauses[0];
  return capitalize(text) + '.';
}

/** Does this look like a phrase rather than a name? (Any list word gives it away.) */
export function looksLikeEnglish(text: string): boolean {
  return phraseWords(text).some((w) => wordIndex.has(w));
}

function phraseWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/** Read a phrase back into the name it spells. */
export function fromEnglish(phrase: string): string {
  let bits = '';
  const words = phraseWords(phrase).filter((w) => w !== 'the' && w !== 'and');
  if (!words.length) throw new PhraseError('Type a phrase.');
  for (const w of words) {
    const hit = wordIndex.get(w);
    if (!hit) throw new PhraseError(`"${w}" isn't in the phrase word lists.`);
    bits += hit.index.toString(2).padStart(hit.slot.bits, '0');
  }
  const name = bitsToName(bits.replace(/0+$/, ''));
  if (!name.trim()) throw new PhraseError('That phrase spells an empty name.');
  return name;
}

export const PHRASE_FORMAT = { HEAD_BITS, CLAUSE_BITS };
