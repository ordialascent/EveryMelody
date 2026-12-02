# EveryMelody

**Every melody has a name.** Play, type, hum or upload a tune and get its name, an English-sounding word or phrase like *Ilifili Dilidra Drilibrili Drilidra*. Type a name and hear its melody.

The mapping is **deterministic and reversible**: the same melody always gets the same name, a name gives back exactly one melody, and no two melodies share a name. It works for every melody, of any length, with no dictionary and no database: the name *is* the melody, spelled differently.

| Melody | Name |
| --- | --- |
| Twinkle, Twinkle, Little Star | Ilifili Dilidra Drilibrili Drilidra |
| Ode to Joy | Alabada Ladrabradra Draladada Ledrilo |
| Happy Birthday | Elidodro Tobroo Prelidodro Fodroo |
| Frère Jacques | Ididipri Lididipri Pibida Gribida |
| Major scale | Ididibi Dididiba |

## How it works

### 1. Reduce the melody to its essence

A melody is a list of notes, each with a pitch and a length. The canonical form keeps only:

- the **step** from each note to the next, in semitones, so a melody has the same name in every key;
- the **lengths as whole-number ratios** (divided by their greatest common divisor), so it has the same name at every tempo;
- the **silence** after each note. Silence before the first note and after the last is dropped.

Time signatures, key and tempo are not part of a melody's identity.

### 2. Spell every note as one syllable

| Part of the syllable | Encodes | Alphabet |
| --- | --- | --- |
| consonants before the vowel | step from the previous note | `l` = same pitch; `b d g p t k f th sh st sp sc` = up 1–12 semitones; add `r` for down (`br` = down a semitone, `fr` = down a fifth) |
| vowel | length (units) | `i a e o u ai ea oo` = 1–8 |
| consonants after the vowel | silence after it (units) | none, `n m l x nd ng mp nt` = 0–8 |

The first note has no previous note, so **every name starts with a vowel**.

Bigger values add **extension syllables** after the note's syllable. Their vowel is a digit in bijective base 8: `v…` adds octaves to a leap, `w…` adds multiples of 8 to a length, and `y…` adds multiples of 9 to a silence. That puts no limit on leaps, lengths or melody size.

Spaces and capital letters are decoration. A word ends after a silence, after a long note, or after four notes. Decoding ignores case, spaces, hyphens and punctuation.

### 3. Why it reverses

Every syllable after the first starts with a consonant, so vowel groups mark the syllables. The alphabet is chosen so that **every consonant cluster between two vowels splits into "ending + next start" in exactly one way**. The test suite checks this for every pair. Reading a name back is therefore unambiguous.

Some strings parse but are not what the encoder would produce. *Ada* is the same melody as *Idi* with every length doubled, and a name ending in a consonant has a trailing silence. These are **aliases**: they decode to a melody, and the app shows the melody's real name.

### Why made-up words rather than real English phrases?

A dictionary-phrase encoding (melody → big integer → sequence of real words) is possible, but it breaks the useful properties above:

- names stop being readable: you can't see that `f` means "up a fifth";
- a one-note change rewrites the whole phrase;
- the name depends on a frozen word list.

English-like morphology keeps names pronounceable, makes them grow note by note, and lets you learn to read them. A phrase mode could be added later as a second view of the same canonical melody.

## Input methods

- **Piano**: click the on-screen keyboard or use the computer keyboard (`A`–`K` and `W E T Y U`; `Z`/`X` change octave; `1`–`8` set the length; `Space` adds a rest).
- **Notation**: `C4 D4 E4:2 r G4:1/2 F#4:1.5 Bb3`. Each note is a pitch plus an optional length in beats.
- **Sing / hum**: microphone → YIN pitch tracking → note segmentation → rhythm quantisation. Everything runs in the browser.
- **Audio file**: the same pipeline, for any format the browser can decode.
- **MIDI file**: takes the top line (highest note) across all non-drum tracks.
- **Name**: type or paste a name, or open a link such as `…/#Ilifili-Dilidra`.

## Development

```sh
npm install
npm run dev      # local dev server
npm test         # codec round-trip tests, alphabet ambiguity checks, audio/MIDI tests
npm run build    # static site in dist/
```

The codec in `src/codec/` is pure TypeScript with no dependencies and can be used on its own:

```ts
import { encode, decode, realize } from './src/codec';
import { parseNotation } from './src/notation';

encode(parseNotation('C4 E4 G4:2')).name; // "Ipiga"
realize(decode('Ipiga').canonical, 60);   // [{pitch: 60, dur: 1}, {pitch: 64, dur: 1}, {pitch: 67, dur: 2}]
```

Pushes to `main` run the tests and deploy to GitHub Pages through GitHub Actions (`.github/workflows/deploy.yml`).

**Stability:** the tables in `src/codec/tables.ts` define every name. Changing them renames every melody, so they are versioned (`VERSION = 1`).
