# EveryMelody

**Every melody has a name.** Play, type, hum or upload a tune and get its name, an English-sounding phrase like *Elododrutobroo Hi on Fodroo* (Happy Birthday). Type a name and hear its melody.

The mapping is **deterministic and reversible**: the same melody always gets the same name, a name gives back exactly one melody, and no two melodies share a name. It works for every melody, of any length, with no dictionary and no database.

Names are **not** one syllable per note. They are built with **morphology** (affixes and back-references inside words) and **syntax** (function words relating phrases) that describe the melody's *structure*. A name grows with how much new material a melody has, not with how many notes it has:

| Melody | Notes | Name |
| --- | --: | --- |
| Twinkle, Twinkle (whole song) | 42 | Ifodidrezzle and Dribrodridrezzle Fidrobridrezzlely Ha |
| Frère Jacques (whole round) | 32 | Adedaprely Pabedoly Lidodridrobraprely Latretoly |
| Frère Jacques (first line) | 14 | Idodiproly Pibodaly |
| Mary Had a Little Lamb | 13 | Idrodridodilola Drilola Digola |
| Ode to Joy (two lines) | 30 | Alebadeladrebradre and Draledadeledrolo Hi on Dredrolo |
| Happy Birthday | 12 | Elododrutobroo Hi on Fodroo |

## How it works

### 1. Reduce the melody to its essence

A melody is a list of notes, each with a pitch and a length. The canonical form keeps only:

- the **step** from each note to the next, in semitones, so a melody has the same name in every key;
- the **lengths as whole-number ratios** (divided by their greatest common divisor), so it has the same name at every tempo;
- the **silence** after each note. Silence before the first note and after the last is dropped.

### 2. Stems: new material

Material that hasn't appeared before becomes a **stem**, one syllable per note:

| Part of the syllable | Encodes | Alphabet |
| --- | --- | --- |
| consonants before the vowel | step from the previous note | `l` = same pitch; `b d g p t k f th sh st sp sc` = up 1–12 semitones; add `r` for down (`br` = down a semitone, `fr` = down a fifth) |
| vowel | length (units) | `i a e o u ai ea oo` = 1–8 in the 1st, 3rd, 5th… syllable of a word; `o e i u a ea ai oo` in the 2nd, 4th, 6th… (see *ablaut* below) |
| consonants after the vowel | silence (units) | none, `n m l x nd ng mp nt` = 0–8 |

The first word starts with a vowel because the first note has no step. Every later stem starts with the step from the previous word's last note.

**Ablaut.** Melodies are full of notes of the same length, and one vowel per length made names like *Ididibidididiba* that are hard to say. So stem syllables alternate between two vowel series: odd syllables of a word use the first, even syllables the second, and equal lengths come out as natural vowel changes, as in *flip-flop* or *sing-song*: 1 unit is *i–o*, 2 units *a–e*, 3 units *e–i*, 4 *o–u*, 5 *u–a*. The C major scale is *Idodibodidodibe*. On a corpus of tunes, neighbouring syllables share a vowel about 2% of the time, down from 62%. Both series are permutations of the same eight vowels, so reading stays unambiguous: the syllable's position says which series to use.

### 3. Morphology: structure

| Morpheme | Meaning | Example |
| --- | --- | --- |
| `-zzle` | frequentative: every note but the last is sung twice | *Ifodidrezzle* = C C G G A A G |
| `-ly` | the last block again | *Idodiproly* = (C D E C) twice |
| `-dy`, `-fry`, … (step + `y`) | the last block again, moved by that step | *Idodidy* = C D E, then D E F♯ |
| `hi`, `ha`, `he`, `ho`, … | anaphor: the phrase 1, 2, 3, 4… back | *Ipogitobran Driprogran **Ha*** |
| `h…-de`, `h…-fre`, … | …transposed by that step | *Ipogitobran Driprogran **Hade*** |
| `un-` | …upside down (inverted) | *Ipogan **Unhife*** |
| `re-` | …backwards (retrograde) | *Ipofyn **Rehi*** |

Affixes stack: *Fidrobridrezzlely* is a stem, with each note doubled, then the whole thing again. Bigger numbers (leaps beyond an octave, lengths above 8, silences above 8, references more than 8 words back) add extension syllables starting with `v`, `w` and `j`, so there are no limits. Codas (`n`, `m`, …) after any morpheme mean silence at that point.

### 4. Syntax: sentences

```
Name        := Constituent+
Constituent := Clause ("and" Clause)*      coordination
Clause      := Content ("on" Content)?     variation
```

| Construction | Meaning | Example |
| --- | --- | --- |
| `X on Y` | phrase X, with its last \|Y\| notes replaced by Y ("same line, new ending") | Happy Birthday: *Elododrutobroo **Hi on Fodroo*** |
| `X and Y` | X then Y as **one constituent**: a later anaphor brings the whole group back | Twinkle: *Ifodidrezzle **and** Dribrodridrezzle Fidrobridrezzlely **Ha*** |

"Phrases back" (`hi`, `ha`, …) counts the constituents before the current one, plus the earlier members of the current group. In the Twinkle example, *Ha* is two constituents back, which is the whole *Ifodidrezzle and Dribrodridrezzle* group.

Groups are made **retroactively**. When a later phrase repeats or varies a whole run of earlier words, the encoder joins that run with `and` so it can be pointed at as one phrase. Ode to Joy's first line is two words, and its second line is that line with a new ending:

> *Alebadeladrebradre **and** Draledadeledrolo **Hi on** Dredrolo*

A group is only formed if no other word still needs to point at one of its members on its own.

Function words are lower-case and vowel-initial. Only the first word of a name can start with a vowel (other than the `un-` prefix), so function words and content words can never be confused. A stem never runs across a phrase ending (a silence or long note), because joining phrases is syntax's job, not a word's.

### 5. Reversibility

- **Decoding** first parses the sentence (function words), then reads each content word with a backtracking parser that finds *every* way to read it. The sounds are chosen so that there is always exactly one. The test suite checks this on thousands of randomly built words, including stacks of affixes, prefixes and extensions.
- **Encoding** is deterministic and works phrase by phrase (phrases end at silences and long notes):
  1. If the whole phrase is a repeat, transposition, inversion or retrograde of earlier phrases, or one of them with a new ending, it is named that way (`Hi`, `Hade`, `Unhi…`, `Hi on …`), with earlier words grouped by `and` if needed.
  2. Otherwise the phrase is new material, laid out by **dynamic programming**: the cheapest sequence of words, counting letters, a cost for each word break inside the phrase (lower after a note longer than the next, a natural sub-phrase point), and penalties for very long words and stray one-note words. Words may use any morphology (`-zzle`, copies, references to phrases already named), and a word may run into the next phrase if it ends exactly at a phrase end (*Pibidaly*).
  3. The result is checked: it must expand back to exactly the input.
- **Aliases.** Other valid spellings decode fine and point to the canonical name. *Ilofilodilodra* spells out what *Ifodidrezzle* says with an affix, and *Ade* is *Ido* with doubled lengths.

Spaces separate words and matter. Case, accents and punctuation don't: hyphens work as spaces.

A note on limits: no reversible code can make *every* melody's name short (there are more long melodies than short names). Morphology makes **structured** melodies (repetition, sequences, doubled notes, inversions, returns) short. Random note sequences still need roughly one syllable per note.

### Ideas for later

- **More syntax**: variations that change the *start* of a phrase, endings of a different length, nested groups.
- **Metre-aware phrasing**: use beats and bar lines (when known) to choose word breaks.
- **Diatonic sequences**: copies that move within a scale rather than by exact semitones.
- **Rhythm templates**: a suffix for a whole word's rhythm instead of one vowel per note.
- **A real-word phrase view** of the same canonical melody.

## Input methods

- **Piano**: click the on-screen keyboard or use the computer keyboard (`A`–`K` and `W E T Y U`; `Z`/`X` change octave; `1`–`8` set the length; `Space` adds a rest).
- **Notation**: `C4 D4 E4:2 r G4:1/2 F#4:1.5 Bb3`. Each note is a pitch plus an optional length in beats.
- **Sing / hum**: microphone → YIN pitch tracking → note segmentation → rhythm quantisation. Everything runs in the browser.
- **Audio file**: the same pipeline, for any format the browser can decode.
- **MIDI file**: takes the top line (highest note) across all non-drum tracks.
- **Name**: type or paste a name, or open a link such as `…/#Ilofilo-Dilodra`.

## Development

```sh
npm install
npm run dev      # local dev server
npm test         # round trips, uniqueness, grammar fuzzing (one reading per word), audio/MIDI tests
npm run build    # static site in dist/
```

The codec in `src/codec/` (`morphology.ts` for words, `syntax.ts` for sentences and the encoder) is pure TypeScript with no dependencies and can be used on its own:

```ts
import { encode, decode, realize } from './src/codec';
import { parseNotation } from './src/notation';

encode(parseNotation('C4 C4 G4 G4 A4 A4 G4:2')).name; // "Ifodidrezzle"
decode('Ifodidrezzle').words[0].morphemes;            // stems + "zzle", each with a gloss and its notes
realize(decode('Ifodidrezzle').canonical, 60);        // back to MIDI pitches + durations
```

Pushes to `main` run the tests and deploy to GitHub Pages through GitHub Actions (`.github/workflows/deploy.yml`).

**Stability:** the tables in `src/codec/tables.ts` define every name. Changing them renames every melody, so they are versioned (`VERSION = 4`: ablaut; 3 added syntax; 2 was morphology only; 1 was one syllable per note).
