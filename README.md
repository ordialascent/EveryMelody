# EveryMelody

**Every melody has a name.** Play, type, hum or upload a tune and get its name, a phrase in an invented, English-sounding language, like *Elodairutmoo Vi om Foroo* (Happy Birthday). Type a name and hear its melody.

The mapping is **deterministic and reversible**: the same melody always gets the same name, a name gives back exactly one melody, and no two melodies share a name. It works for every melody, of any length, with no dictionary and no database.

Names are **not** one syllable per note. They are built with **morphology** (affixes and back-references inside words) and **syntax** (function words relating phrases) that describe the melody's *structure*. A name grows with how much new material a melody has, not with how many notes it has:

| Melody | Notes | Name |
| --- | --: | --- |
| Twinkle, Twinkle (whole song) | 42 | Ifdoraza il Rimorireza Firomirezaly Va |
| Frère Jacques (whole round) | 32 | Addesaly Pabduly Lidrorimesaly Lashetoly |
| Frère Jacques (first line) | 14 | Iddosily Pibdely |
| Mary Had a Little Lamb | 13 | Iroriddolile Rilola Digle |
| Ode to Joy (two lines) | 30 | Alebdaleramera il Raleddalirailu Vi om Rerolai |
| Happy Birthday | 12 | Elodairutmoo Vi om Foroo |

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
| consonants before the vowel | step from the previous note | `l` = same pitch; up 1–12 semitones is a **stop**: `b d g p t k f th st sp sc ch`; down 1–12 is a **continuant**: `m r n s sh sl sm sn sw shr str scr` (`b` = up a semitone, `m` = down a semitone, `d` up a tone, `r` down a tone) |
| vowel | length (units) | `i a e o u ai ea oo` = 1–8 in the 1st, 3rd, 5th… syllable of a word; `o e i u a ea ai oo` in the 2nd, 4th, 6th… (see *Sound rules* below) |
| consonants after the vowel | silence (units) | none, `n m l x nd ng mp nt` = 0–8 |

The first word starts with a vowel because the first note has no step. Every later stem starts with the step from the previous word's last note.

### Sound rules

Four rules keep names sayable. None of them adds or loses information, and a name still has exactly one reading (see *Reversibility*).

- **Stops up, continuants down.** A step up is a stop consonant (a closure and a burst, like the tension of a rising line); a step down is a nasal, liquid or fricative (smooth, like the release of a falling one). The commonest steps get the simplest sounds, and *l m n r s*, the consonants people rate most beautiful in English words (Crystal 1995), now make up about two thirds of all consonants. Version 6 marked every step down with an added *r* (*Dribrodridreza*); now it is *Rimorireza*.
- **Ablaut.** Melodies are full of notes of the same length, and one vowel per length made names like *Ididibidididiba*. So stem syllables alternate between two vowel series, like *flip-flop* or *zig-zag*: 1 unit is *i–o*, 2 units *a–e*, 3 units *e–i*, 4 *o–u*, 5 *u–a*.
- **Dissimilation.** The two series still collide sometimes (a 1-unit *o* after a 4-unit *o*). So a stem vowel never repeats the vowel just before it: where it would, it becomes *ai*, and a note that would be *ai* takes the repeated vowel instead. In each context that is still a one-to-one table of lengths and vowels. *Aledairo* (C:2 C:2 D:3 C) has *dai* where the plain rule would give *de* after *le*.
- **CV templates (bare consonants).** In Arabic, a word is a root of consonants poured into a template of consonant and vowel slots (*k-t-b* into CuCCiC: *kuttib*), and some slots have no vowel. Here, a consonant with no vowel after it is a note **as long as the note before**. The major scale is *Iddobdiddoba*: I-d-do-b-di-d-do-ba. It is allowed only where it is easy to say and to read: for the one-letter steps up (`b d g p t k f`, which close the syllable before like *ad-mit*, *ab-domen*, and are never codas); after a syllable with a vowel, no silence and no extension syllables; never twice in a row; never first or last in a stem. The encoder uses it wherever it is allowed, and ablaut counts only syllables with vowels.

On a corpus of tunes, neighbouring syllables share a vowel 0.3% of the time (62% with one vowel per length, 2% with ablaut alone), and names are about 6% shorter.

### 3. Morphology: structure

| Morpheme | Meaning | Example |
| --- | --- | --- |
| `-za` | frequentative: every note but the last is sung twice | *Ifdoraza* = C C G G A A G |
| `-ly` | the last block again | *Iddosily* = (C D E C) twice |
| `-dy`, `-ry`, `-smy`, … (step + `y`) | the last block again, moved by that step | *Iddody* = C D E, then D E F♯ |
| `vi`, `va`, `ve`, `vo`, … | anaphor: the phrase 1, 2, 3, 4… back | *Ipgotman Risonan **Va*** |
| `v…-de`, `v…-re`, … | …transposed by that step | *Ipgotman Risonan **Vade*** |
| `ul-` | …upside down (inverted) | *Iddogan **Ulvife*** |
| `ir-` | …backwards (retrograde) | *Ipofyn **Irvi*** |

Affixes stack: *Firomirezaly* is a stem, with each note doubled, then the whole thing again. Bigger numbers (leaps beyond an octave, lengths above 8, silences above 8, references more than 8 words back) add extension syllables starting with `v`, `w` and `j`, so there are no limits. Codas (`n`, `m`, …) after any morpheme mean silence at that point.

### 4. Syntax: sentences

```
Name        := Constituent+
Constituent := Clause ("il" Clause)*       coordination
Clause      := Content ("om" Content)?     variation
```

| Construction | Meaning | Example |
| --- | --- | --- |
| `X om Y` | phrase X, with its last \|Y\| notes replaced by Y ("same line, new ending") | Happy Birthday: *Elodairutmoo **Vi om Foroo*** |
| `X il Y` | X then Y as **one constituent**: a later anaphor brings the whole group back | Twinkle: *Ifdoraza **il** Rimorireza Firomirezaly **Va*** |

"Phrases back" (`vi`, `va`, …) counts the constituents before the current one, plus the earlier members of the current group. In the Twinkle example, *Va* is two constituents back, which is the whole *Ifdoraza il Rimorireza* group.

Groups are made **retroactively**. When a later phrase repeats or varies a whole run of earlier words, the encoder joins that run with `il` so it can be pointed at as one phrase. Ode to Joy's first line is two words, and its second line is that line with a new ending:

> *Alebdaleramera **il** Raleddalirailu **Vi om** Rerolai*

A group is only formed if no other word still needs to point at one of its members on its own.

Function words are lower-case and vowel-initial. Only the first word of a name can start with a vowel (other than the `ul-` and `ir-` prefixes), so function words and content words can never be confused.

The small fixed pieces (`il`, `om`, `vi`, `ul-`, `ir-`, `-za`) are made of the language's own sounds rather than borrowed English (*and*, *on*, *hi*, *un-*, *re-*, *-zzle* until version 6). The function words are a vowel plus one of the codas, the shape of a reduced syllable.

A stem never runs across a phrase ending (a silence or long note), because joining phrases is syntax's job, not a word's.

### 5. Reversibility

- **Decoding** first parses the sentence (function words), then reads each content word with a backtracking parser that finds *every* way to read it. The sounds are chosen so that there is always exactly one.
- **This is proved, not just tested.** The word grammar is regular, so `tests/unambiguity.test.ts` builds it as a finite automaton in which each accepting path is one reading, and searches the product of the automaton with itself for two different paths over the same letters. There are none, so **no word of any length has two readings**. The automaton is checked against the real parser on thousands of random strings (same number of readings), and the checker is checked too: let `l` be a bare consonant and it finds *illi* (coda *l* or bare *l*?). The sentence grammar is LL(1); the test also enumerates every sequence of up to 9 words. Thousands of random words and sentences round-trip as well.
- **Encoding** is deterministic and works phrase by phrase (phrases end at silences and long notes):
  1. If the whole phrase is a repeat, transposition, inversion or retrograde of earlier phrases, or one of them with a new ending, it is named that way (`Vi`, `Vade`, `Ulvi…`, `Vi om …`), with earlier words grouped by `il` if needed.
  2. Otherwise the phrase is new material, laid out by **dynamic programming**: the cheapest sequence of words, counting letters, a cost for each word break inside the phrase (lower after a note longer than the next, a natural sub-phrase point), and penalties for very long words and stray one-note words. Words may use any morphology (`-za`, copies, references to phrases already named), and a word may run into the next phrase if it ends exactly at a phrase end (*Pibdely*).
  3. The result is checked: it must expand back to exactly the input.
- **Aliases.** Other valid spellings decode fine and point to the canonical name. *Iloflidlora* spells out what *Ifdoraza* says with an affix, *Idodibodidodibe* writes the vowels that *Iddobdiddoba* leaves out, and *Ade* is *Ido* with doubled lengths.

Spaces separate words and matter. Case, accents and punctuation don't: hyphens work as spaces.

A note on limits: no reversible code can make *every* melody's name short (there are more long melodies than short names). Morphology makes **structured** melodies (repetition, sequences, doubled notes, inversions, returns) short. Random note sequences still need roughly one syllable per note.

### 6. English phrases

Above the name, the same melody is spelled as a phrase of real English words. Type in either box and the other follows. *Frère Jacques* is *Iddosily Pibdely*, or:

> The knotted walrus burrowed beyond the coconut, and the nimble hedgehog slept.

The phrase spells the **name**, so it is exactly as reversible:

1. **Name → bits.** Arithmetic coding with a frozen letter model (each letter is predicted from the two before it; `src/codec/english/model.ts`, generated by `scripts/build-english-model.ts`). Likely names get few bits, and the shortest binary fraction inside the name's interval is kept. Exact BigInt arithmetic, so decoding retraces it step by step.
2. **Bits → words.** Clauses of the form *the ADJ NOUN VERB PREP the NOUN* take 8 + 9 + 7 + 4 + 9 = 37 bits from four fixed, disjoint lists (256 adjectives, 512 nouns, 128 verbs, 16 prepositions). The last clause may stop after the verb. Missing bits are zeros.

Reading a phrase back only looks at the list words in order. *The*, *and*, case and punctuation are ignored. A phrase is about 2.4 bits per letter of the name, so typically a sentence or two. Links still carry the name.

### 7. Formal grammar

The same rules written only as a grammar: rewrite rules in Chomsky's notation for structure, and rules in the notation of *The Sound Pattern of English* (`A → B / C __ D`) for sounds.

**Syntax**

```
S    → Con₀ Con*                  a name
Con₀ → Cl₀ (il Cl)*               the first word is W₀
Con  → Cl (il Cl)*                X il Y  = one group that can return as a whole
Cl₀  → W₀ (om W)?
Cl   → W (om W)?                  X om Y  = phrase X with a new ending Y
```

**Morphology**

```
W₀   → Stem₀ Copy*                the first word: a stem, nothing to point back to
W    → Stem Copy*
W    → Ana Copy*

Stem₀ → σ₀ σ* (za Rest)?          -za: every note before the last is sung twice
Stem  → σ⁺ (za Rest)?

σ₀   → N Dur Rest                 the first note has no step, so no onset
σ    → On N Oct Dur Rest          a full syllable: step, length, silence
σ    → B                          a bare consonant (licensing rules below)

Ana  → (ul)? (ir)? v N Dur Rest            Vi, Va… = an earlier phrase again
Ana  → (ul)? (ir)? v N Dur On e Oct Rest   … moved by a step (-Ce)
Copy → On y Oct Rest                       -ly, -dy… = the last block again (moved)

Oct  → (v N)*                     extra octaves (only if On ≠ l)
Dur  → (w N)*                     extra multiples of 8 units of length
Rest → (j N)* Coda                silence: multiples of 9, then the coda
```

*ul-* turns the phrase upside down and *ir-* plays it backwards. In an `Ana` word, the vowel and its *w*-syllables say how many phrases back.

**Lexicon**

```
On   → l                                        step 0
     | b d g p t k f th st sp sc ch             steps +1 … +12
     | m r n s sh sl sm sn sw shr str scr       steps −1 … −12
B    → b d g p t k f                            steps +1 … +7, no vowel
N    → i a e o u ai ea oo                       digits 0 … 7
Coda → ∅ n m l x nd ng mp nt                    0 … 8
```

How the pieces become numbers:

- **Length** = digit of the main vowel + 1 + 8·k, where k is read from the *w*-syllables in bijective base 8.
- The *v*- and *j*-syllables are read the same way, counting extra octaves and multiples of 9 units of silence.
- Bijective base 8 has no zero digit, so every number has exactly one spelling.

**Sound rules**

These apply in order inside each stem. In them, σ̇ is a syllable with a vowel and σ̇ᵢ is the *i*-th such syllable.

1. *Ablaut*: vowels alternate like *flip-flop*.
   ```
   N → ablaut(N) / σ̇ᵢ[ __ ],  i odd

   ablaut:  i→o  a→e  e→i  o→u  u→a  ai→ea  ea→ai  oo→oo
   ```
2. *Dissimilation*: never the same vowel twice in a row. X is anything between the two vowels, and α ≠ ai.
   ```
   [N α]  → ai    / [N α] X __
   ai     → [N α] / [N α] X __
   ```
3. *CV template*: a bare consonant.
   ```
   σ → B / σ̇[plain] __ σ
   ```
   - It applies only when the bare note is as long as the note before, with no silence before or after it.
   - σ̇[plain] is a syllable with a vowel, no *v*, *w* or *j* syllables, and an empty coda.
   - So a bare consonant is never first, never last, and never follows another bare one.
   - The encoder applies the rule greedily from left to right. Spellings that skip it still decode, as aliases.
4. *Initial vowels*: only W₀ starts with a vowel.
   - Function words (*il*, *om*) also start with one, but they never come first.
   - Every other word starts with an onset, or with *ul-*, *ir-* or *v*.
   - So a function word can never be mistaken for a content word.

**Where it sits in the Chomsky hierarchy**

- **Regular (Type 3).** The context the sound rules need is finite: whether the syllable is odd, the previous vowel, and whether the previous syllable is plain. A finite-state automaton can carry all of it.
- **Unambiguous.** `tests/unambiguity.test.ts` builds exactly this automaton and proves that no string has two readings.
- **What `Ana` refers to is meaning, not syntax.** The phrase that *vi* points back to is resolved after parsing.

**English phrase layer** (a separate code over the name)

```
P   → Cl (, Cl)* , and Cl'  |  Cl'
Cl  → the A Nn V Pr the Nn
Cl' → Cl  |  the A Nn V

|A| = 256   |Nn| = 512   |V| = 128   |Pr| = 16
```

Each word carries log₂ of its list's size in bits.

### Ideas for later

- **More syntax**: variations that change the *start* of a phrase, endings of a different length, nested groups.
- **Metre-aware phrasing**: use beats and bar lines (when known) to choose word breaks.
- **Diatonic sequences**: copies that move within a scale rather than by exact semitones.
- **Richer templates**: more rhythm patterns as consonant–vowel templates (dotted rhythms, long–short pairs).

## Input methods

- **Piano**: click the on-screen keyboard or use the computer keyboard (`A`–`K` and `W E T Y U`; `Z`/`X` change octave; `1`–`9` and `0` set the length, including ⅓ and ⅔ for triplets; `Space` adds a rest).
- **Notation**: `C4 D4 E4:2 r G4:1/2 F#4:1.5 Bb3`. Each note is a pitch plus an optional length in beats.
- **Sing / hum**: microphone → YIN pitch tracking → note segmentation → rhythm quantisation. Everything runs in the browser.
- **Audio file**: the same pipeline, for any format the browser can decode.
- **MIDI file**: takes the top line (highest note) across all non-drum tracks.
- **Name or phrase**: type or paste a name or an English phrase, or open a link such as `…/#Elodairutmoo-Vi-om-Foroo`.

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

encode(parseNotation('C4 C4 G4 G4 A4 A4 G4:2')).name; // "Ifdoraza"
decode('Ifdoraza').words[0].morphemes;               // stems + "za", each with a gloss and its notes
realize(decode('Ifdoraza').canonical, 60);           // back to MIDI pitches + durations
```

Pushes to `main` run the tests and deploy to GitHub Pages through GitHub Actions (`.github/workflows/deploy.yml`).

**Stability:** the tables in `src/codec/tables.ts` define every name. Changing them renames every melody, so they are versioned (`VERSION = 7`: stops for steps up, continuants for steps down; 6 invented function words and affixes; 5 CV templates and dissimilation; 4 added ablaut; 3 syntax; 2 was morphology only; 1 was one syllable per note).
