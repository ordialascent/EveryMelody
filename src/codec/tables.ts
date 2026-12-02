/**
 * The EveryMelody alphabet.
 *
 * A name is a string of syllables. Every note of a melody becomes one *main*
 * syllable (onset + vowel + optional coda), sometimes followed by *modifier*
 * syllables that extend the range of a value (huge leaps, very long notes,
 * very long rests).
 *
 *   onset  (consonants before the vowel)  -> the pitch step from the previous note
 *   vowel                                 -> how long the note lasts
 *   coda   (consonants after the vowel)   -> how long the silence after it lasts
 *
 * The first note has no previous note, so its syllable has no onset: every
 * name starts with a vowel.
 *
 * These tables are the whole "dictionary". Changing them changes every name,
 * so treat them as frozen once names are in the wild (see VERSION).
 */

export const VERSION = 7;

/** Vowels, shortest to longest. Index i encodes a duration digit i (duration = i + 1 units). */
export const VOWELS = ['i', 'a', 'e', 'o', 'u', 'ai', 'ea', 'oo'] as const;

/**
 * Ablaut. Inside a stem, syllables alternate between two vowel series, like
 * zigzag, chit-chat, flip-flop: the 1st, 3rd, 5th... syllables use VOWELS as
 * above; the 2nd, 4th, 6th... use this reordering (ODD_VOWEL[d] = index into
 * VOWELS for duration digit d). So notes of equal length don't repeat a vowel:
 * the common lengths alternate i-o (1 unit, as in flip-flop), a-e (2), e-i (3),
 * o-u (4), u-a (5). Chosen by measuring a corpus of tunes: neighbouring
 * syllables share a vowel ~2% of the time, against ~62% without ablaut.
 */
export const ODD_VOWEL = [3, 2, 0, 4, 1, 6, 5, 7] as const;

/**
 * Dissimilation. A stem vowel never repeats the vowel of the syllable before
 * it (a rule of the OCP family, which keeps identical neighbours apart in many
 * languages): where the vowel above would be the same as the previous one, the
 * note takes PARTNER instead, and a note whose vowel would be PARTNER takes
 * the previous vowel. That swaps two vowels, so each context is still a
 * one-to-one table between lengths and vowels.
 */
export const PARTNER = 5; // "ai"

/** Vowel index for a duration digit at a syllable position, after vowel `prev` (-1: none). */
export function vowelFor(digit: number, odd: boolean, prev = -1): number {
  const v = odd ? ODD_VOWEL[digit] : digit;
  if (prev < 0 || prev === PARTNER) return v;
  return v === prev ? PARTNER : v === PARTNER ? prev : v;
}

/** Duration digit for a vowel index at a syllable position, after vowel `prev` (-1: none). */
export function digitFor(vowel: number, odd: boolean, prev = -1): number {
  const v = prev < 0 || prev === PARTNER ? vowel : vowel === PARTNER ? prev : vowel === prev ? PARTNER : vowel;
  return odd ? (ODD_VOWEL as readonly number[]).indexOf(v) : v;
}

/**
 * Onsets for steps of 1..12 semitones (index 0 = 1 semitone).
 *
 * Up is a stop: a closure and a burst, like the tension of a rising line.
 * Down is a continuant (nasal, liquid, fricative): smooth, like the release
 * of a falling one. The commonest steps get the simplest consonants, and the
 * sonorants l m n r s are the sounds people rate most beautiful in English
 * words (Crystal 1995), so names flow instead of clattering through dr/br.
 * b = up a semitone, m = down a semitone, d = up a tone, r = down a tone ...
 */
export const UP_ONSETS = ['b', 'd', 'g', 'p', 't', 'k', 'f', 'th', 'st', 'sp', 'sc', 'ch'] as const;
export const DOWN_ONSETS: readonly string[] = ['m', 'r', 'n', 's', 'sh', 'sl', 'sm', 'sn', 'sw', 'shr', 'str', 'scr'];

/**
 * CV template: a syllable may be a bare consonant with no vowel, meaning "the
 * same length as the note before" (Iddoba = I-d-do-ba: the d is as long as the
 * I). Like the CC slot of an Arabic template (k-u-tt-i-b), the vowelless slot
 * is part of the word's rhythm pattern. To keep names pronounceable and
 * readable in one way only, it is allowed only:
 *   - for these one-letter onsets (up 1-7 semitones): they close the syllable
 *     before as a plain consonant (ab-do-men, ad-mit) and can't be read as a
 *     coda or as the start of another onset;
 *   - after a syllable with a vowel, no extension syllables and no silence;
 *   - inside a stem, never as its first or last syllable;
 *   - for a note with no silence after it.
 * The encoder uses it wherever these rules allow it, left to right.
 * Ablaut counts only syllables with vowels.
 */
export const BARE_ONSETS = ['b', 'd', 'g', 'p', 't', 'k', 'f'] as const;

/** Onset for a repeated pitch (a step of 0). */
export const SAME_ONSET = 'l';

/**
 * Codas for the rest that follows a note, in units (index = rest length).
 * Index 0 (no coda) means the next note follows immediately.
 */
export const CODAS = ['', 'n', 'm', 'l', 'x', 'nd', 'ng', 'mp', 'nt'] as const;

/**
 * Modifier syllables. Each is a fixed onset + a vowel used as a digit
 * (bijective base VOWELS.length, most significant first). They follow the main
 * syllable of the note they modify, in this order.
 */
export const MOD_OCTAVE = 'v'; // adds octaves to the leap of the main onset
export const MOD_DURATION = 'w'; // adds multiples of VOWELS.length to the duration
export const MOD_REST = 'j'; // adds multiples of CODAS.length to the rest

export const MOD_ONSETS = [MOD_OCTAVE, MOD_DURATION, MOD_REST] as const;

export const BASE_V = VOWELS.length;
export const BASE_C = CODAS.length;
export const MAX_STEP = UP_ONSETS.length; // 12: an octave

/** Every onset that may start a non-initial syllable. */
export const ALL_ONSETS: readonly string[] = [SAME_ONSET, ...UP_ONSETS, ...DOWN_ONSETS, ...MOD_ONSETS];

export const VOWEL_LETTERS = new Set(['a', 'e', 'i', 'o', 'u']);

/** Interval (semitones, -12..12) for a main onset, or undefined if it is not one. */
export function onsetToStep(onset: string): number | undefined {
  if (onset === SAME_ONSET) return 0;
  const up = (UP_ONSETS as readonly string[]).indexOf(onset);
  if (up >= 0) return up + 1;
  const down = DOWN_ONSETS.indexOf(onset);
  if (down >= 0) return -(down + 1);
  return undefined;
}

/** Main onset for a step in -12..12. */
export function stepToOnset(step: number): string {
  if (step === 0) return SAME_ONSET;
  if (step > 0) return UP_ONSETS[step - 1];
  return DOWN_ONSETS[-step - 1];
}

/** Human description of an interval, for the breakdown UI. */
export function describeStep(step: number): string {
  if (step === 0) return 'same pitch';
  const names: Record<number, string> = {
    1: 'a semitone',
    2: 'a whole tone',
    3: 'a minor third',
    4: 'a major third',
    5: 'a fourth',
    6: 'a tritone',
    7: 'a fifth',
    8: 'a minor sixth',
    9: 'a major sixth',
    10: 'a minor seventh',
    11: 'a major seventh',
    12: 'an octave',
  };
  const m = Math.abs(step);
  const dir = step > 0 ? 'up' : 'down';
  if (m <= 12) return `${dir} ${names[m]}`;
  const oct = Math.floor(m / 12);
  const rem = m % 12;
  const octs = oct === 1 ? 'an octave' : `${oct} octaves`;
  return rem === 0 ? `${dir} ${octs}` : `${dir} ${octs} + ${names[rem]}`;
}

/*
 * Morphology (version 2). Words are built from a stem or a back-reference,
 * plus affixes that describe musical structure:
 *
 *   ZZLE      "-za"     frequentative: every note but the last is sung twice
 *   COPY_NUC  "-Cy"     the last block again, moved by the step spelled by C ("-ly" = same pitch, "-dy" = up a tone)
 *   ANA_HEAD  "v"+V     anaphor: the word V words back (vi = previous word, va = 2 back, ve = 3 back...)
 *   TRANS_NUC "-Ce"     on an anaphor: transposed by the step spelled by C
 *   PRE_INV   "ul-"     on an anaphor: upside down (every step reversed)
 *   PRE_RETRO "ir-"     on an anaphor: backwards
 */
export const ZZLE = 'za';
export const COPY_NUC = 'y';
export const TRANS_NUC = 'e';
export const ANA_HEAD = 'v';
export const PRE_INV = 'ul';
export const PRE_RETRO = 'ir';
