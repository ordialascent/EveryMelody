import './style.css';
import {
  CODAS,
  DOWN_ONSETS,
  MOD_DURATION,
  MOD_OCTAVE,
  MOD_REST,
  SAME_ONSET,
  UP_ONSETS,
  VERSION,
  VOWELS,
  vowelFor,
  BARE_ONSETS,
  PARTNER,
  NameError,
  decode,
  describeStep,
  encode,
  encodeCanonical,
  realize,
  type Canonical,
  type Encoded,
  type Melody,
  ZZLE,
  ANA_HEAD,
  PRE_INV,
  PRE_RETRO,
  FW_AND,
  FW_ON,
  PhraseError,
  fromEnglish,
  looksLikeEnglish,
  toEnglish,
} from './codec';
import { commonDuration, formatNotation, midiToName, parseNotation } from './notation';
import { EXAMPLES } from './examples';
import { PianoRoll } from './ui/pianoRoll';
import { buildPiano } from './ui/piano';
import { Player, audioContext, blip } from './audio/synth';
import { decodeAudioFile, transcribe, yin } from './audio/transcribe';
import { midiToMelody } from './audio/midi';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

const nameInput = $<HTMLTextAreaElement>('#name');

/** Grow the name box to fit long names (they wrap instead of scrolling). */
function fitName() {
  nameInput.style.height = 'auto';
  nameInput.style.height = `${nameInput.scrollHeight}px`;
}
const statusEl = $('#status');
const altEl = $('#alt');

// ---------------------------------------------------------------------------
// View: the name itself, or the same name spelled as an English phrase

type View = 'name' | 'phrase';
const VIEW_KEY = 'everymelody.view';
let view: View = 'name';
try {
  if (localStorage.getItem(VIEW_KEY) === 'phrase') view = 'phrase';
} catch {
  /* storage unavailable: start with names */
}

/** How a (canonical) name is shown in the current view. */
function display(name: string): string {
  return view === 'phrase' ? toEnglish(name) : name;
}

/** Read the box: a phrase or a name, whichever it is. */
function readInput(text: string) {
  const phraseFirst = view === 'phrase' ? !nameLike(text) : looksLikeEnglish(text);
  if (!phraseFirst) return { decoded: decode(text), phrase: false };
  try {
    return { decoded: decode(fromEnglish(text)), phrase: true };
  } catch (e) {
    // Not a phrase after all? Maybe it's a name.
    if (e instanceof PhraseError && !looksLikeEnglish(text)) return { decoded: decode(text), phrase: false };
    throw e;
  }
}
const nameLike = (text: string) => {
  if (looksLikeEnglish(text)) return false;
  try {
    decode(text);
    return true;
  } catch {
    return false;
  }
};

function setView(v: View) {
  view = v;
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* ignore */
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('#view button')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  nameInput.classList.toggle('phrase', v === 'phrase');
  nameInput.setAttribute('autocapitalize', v === 'phrase' ? 'sentences' : 'words');
  nameInput.placeholder = v === 'phrase' ? 'Type a phrase…' : 'Type a name…';
  if (encoded && !nameInput.classList.contains('invalid')) {
    nameInput.value = display(encoded.name);
    setStatus(noteCount());
  }
  fitName();
  renderAlt();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#view button')) b.addEventListener('click', () => setView(b.dataset.view as View));

/** Under a phrase, the name it spells (and the other way round is the toggle). */
function renderAlt() {
  altEl.textContent = '';
  if (view !== 'phrase' || !encoded) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = encoded.name;
  b.title = 'Show the name';
  b.addEventListener('click', () => setView('name'));
  altEl.append('Name: ', b);
}

const noteCount = () => {
  const n = encoded?.canonical.length ?? 0;
  return n ? `${n} note${n === 1 ? '' : 's'}.` : '';
};
const breakdownEl = $('#breakdown');
const notationEl = $<HTMLTextAreaElement>('#notation');
const notationErr = $('#notation-err');
const playBtn = $<HTMLButtonElement>('#play');
const tempo = $<HTMLInputElement>('#tempo');
const keyOut = $('#key-out');

// ---------------------------------------------------------------------------
// State

let melody: Melody = [];
let encoded: Encoded | null = null;
let chips: Chip[] = [];
const player = new Player();

const roll = new PianoRoll($('#roll'), (n) => hoverNote(n));

function firstPitch(m: Melody): number | null {
  return m.find((e) => e.pitch !== null)?.pitch ?? null;
}

/** Concrete melody (in beats) for a canonical melody: most common note length = 1 beat. */
function melodyFromCanonical(c: Canonical, start: number): Melody {
  const m = realize(c, start);
  const beat = commonDuration(m);
  return m.map((e) => ({ pitch: e.pitch, dur: e.dur / beat }));
}

type Source = 'name' | 'editor' | 'notation' | 'hash';

function setMelody(m: Melody, from: Source) {
  melody = m;
  player.stop();
  roll.set(melody);
  const hasNotes = firstPitch(melody) !== null;
  encoded = hasNotes ? encode(melody) : null;
  if (from !== 'name' && from !== 'hash') {
    nameInput.value = encoded ? display(encoded.name) : '';
    fitName();
    nameInput.classList.remove('invalid');
    setStatus(hasNotes ? '' : 'Play some notes, type a name, or pick an example.');
  }
  if (from !== 'notation') {
    notationEl.value = formatNotation(melody);
    notationErr.textContent = '';
  }
  renderBreakdown();
  renderAlt();
  keyOut.textContent = hasNotes ? midiToName(firstPitch(melody)!) : '–';
  updateHash();
}

function setStatus(text: string, isError = false, alias?: string) {
  statusEl.textContent = text;
  statusEl.classList.toggle('err', isError);
  if (alias) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = display(alias);
    b.addEventListener('click', () => {
      nameInput.value = display(alias);
      onNameInput();
    });
    statusEl.append(b, '.');
  }
}

// ---------------------------------------------------------------------------
// Name -> melody

function onNameInput() {
  fitName();
  const text = nameInput.value;
  if (!text.trim()) {
    nameInput.classList.remove('invalid');
    setStatus(view === 'phrase' ? 'Type a phrase to hear its melody.' : 'Type a name to hear its melody.');
    return;
  }
  try {
    const { decoded: d, phrase } = readInput(text);
    nameInput.classList.remove('invalid');
    setMelody(melodyFromCanonical(d.canonical, firstPitch(melody) ?? 60), 'name');
    if (d.isCanonical) setStatus(noteCount());
    else setStatus(`${phrase ? 'That phrase spells an alias' : 'That spelling is an alias'}. This melody’s ${view} is `, false, d.canonicalName);
  } catch (e) {
    nameInput.classList.add('invalid');
    if (e instanceof NameError || e instanceof PhraseError) setStatus(e.message, true);
    else setStatus(String((e as Error).message ?? e), true);
  }
}
nameInput.addEventListener('input', onNameInput);
nameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    togglePlay();
  }
});

// ---------------------------------------------------------------------------
// Breakdown: one chip per morpheme, grouped by word

interface Chip {
  el: HTMLElement;
  notes: Set<number>;
}

function renderBreakdown() {
  breakdownEl.innerHTML = '';
  chips = [];
  if (!encoded) return;
  for (const word of encoded.words) {
    const w = document.createElement('div');
    w.className = 'word';
    for (const mo of word.morphemes) {
      const c = document.createElement('span');
      c.className = `syl k-${mo.kind}`;
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = mo.text;
      const m = document.createElement('span');
      m.className = 'm';
      m.textContent = mo.label;
      c.title = mo.gloss;
      c.append(t, m);
      const notes = new Set(mo.notes);
      c.addEventListener('mouseenter', () => highlightNotes(mo.notes));
      c.addEventListener('mouseleave', () => highlightNotes([]));
      c.addEventListener('click', () => playNotes(mo.notes));
      chips.push({ el: c, notes });
      w.appendChild(c);
    }
    breakdownEl.appendChild(w);
  }
}

/** Notes of the melody (no rests), in order: index = note index used by the codec. */
function soundingNotes(): { pitch: number; dur: number }[] {
  return melody.filter((e) => e.pitch !== null) as { pitch: number; dur: number }[];
}

function playNotes(idx: number[]) {
  const notes = soundingNotes();
  let t = 0;
  for (const i of idx.slice(0, 32)) {
    const n = notes[i];
    if (!n) continue;
    const secs = (n.dur * 60) / Number(tempo.value);
    setTimeout(() => blip(n.pitch, secs * 0.9), t * 1000);
    t += secs;
  }
}

function highlightNotes(idx: number[]) {
  const set = new Set(idx);
  for (const c of chips) c.el.classList.toggle("active", [...c.notes].some((n) => set.has(n)));
  roll.highlight(idx);
}

/** Hovering a note in the roll: light up the morphemes that produce it. */
function hoverNote(n: number | null) {
  for (const c of chips) c.el.classList.toggle('active', n !== null && c.notes.has(n));
  roll.highlight(n === null ? [] : [n]);
}

let playingNote: number | null = null;
function markPlaying(n: number | null) {
  if (n === playingNote) return;
  playingNote = n;
  for (const c of chips) c.el.classList.toggle('playing', n !== null && c.notes.has(n));
}

// ---------------------------------------------------------------------------
// Transport

function togglePlay() {
  if (player.playing) {
    player.stop();
    return;
  }
  if (firstPitch(melody) === null) return;
  playBtn.querySelector('.ico')!.textContent = '■';
  playBtn.querySelector('.lbl')!.textContent = 'Stop';
  player.play(
    melody,
    Number(tempo.value),
    (beat) => markPlaying(roll.playhead(beat)),
    () => {
      roll.playhead(null);
      markPlaying(null);
      playBtn.querySelector('.ico')!.textContent = '▶';
      playBtn.querySelector('.lbl')!.textContent = 'Play';
    },
  );
}
playBtn.addEventListener('click', togglePlay);

tempo.addEventListener('input', () => {
  $('#tempo-out').textContent = tempo.value;
});

function transpose(by: number) {
  if (firstPitch(melody) === null) return;
  const m = melody.map((e) => ({ pitch: e.pitch === null ? null : e.pitch + by, dur: e.dur }));
  const name = nameInput.value;
  setMelody(m, 'editor');
  // Same melody, same name: keep whatever the user typed (could be an alias).
  if (name.trim()) nameInput.value = name;
  blip(firstPitch(m)!);
}
$('#down').addEventListener('click', () => transpose(-1));
$('#up').addEventListener('click', () => transpose(1));

$('#share').addEventListener('click', async () => {
  updateHash();
  try {
    await navigator.clipboard.writeText(location.href);
    flashButton($('#share'), 'Copied!');
  } catch {
    flashButton($('#share'), 'Copy the address bar');
  }
});

function flashButton(b: HTMLElement, text: string) {
  const old = b.textContent;
  b.textContent = text;
  setTimeout(() => (b.textContent = old), 1400);
}

function randomMelody(): Melody {
  const steps = [0, 0, 1, -1, 2, -2, 2, -2, 3, -3, 4, -4, 5, -5, 7, -7, 12, -12];
  const durs = [1, 1, 1, 1, 2, 2, 0.5, 0.5, 3, 4];
  const len = 5 + Math.floor(Math.random() * 7);
  let p = 60 + Math.floor(Math.random() * 8);
  const m: Melody = [];
  for (let i = 0; i < len; i++) {
    if (i > 0) {
      let s = steps[Math.floor(Math.random() * steps.length)];
      if (p + s > 79 || p + s < 50) s = -s;
      p += s;
    }
    m.push({ pitch: p, dur: durs[Math.floor(Math.random() * durs.length)] });
    if (i < len - 1 && Math.random() < 0.12) m.push({ pitch: null, dur: 1 });
  }
  return m;
}
$('#random').addEventListener('click', () => setMelody(randomMelody(), 'editor'));

// ---------------------------------------------------------------------------
// URL hash: #Ifdoraza-Rimorireza

let lastHash = '';
function updateHash() {
  const name = encoded?.name ?? '';
  const h = name ? '#' + encodeURIComponent(name.replace(/ /g, '-')) : '';
  if (h === lastHash) return;
  lastHash = h;
  history.replaceState(null, '', h || location.pathname + location.search);
}
function loadHash(): boolean {
  const raw = decodeURIComponent(location.hash.slice(1)).replace(/-/g, ' ').trim();
  if (!raw) return false;
  lastHash = location.hash;
  nameInput.value = raw;
  onNameInput();
  const ok = !nameInput.classList.contains('invalid');
  // Links always carry the name; show it in the chosen view.
  if (ok && view === 'phrase' && encoded) {
    nameInput.value = display(encoded.name);
    fitName();
  }
  return ok;
}
window.addEventListener('hashchange', () => {
  if (location.hash !== lastHash) loadHash();
});

// ---------------------------------------------------------------------------
// Tabs

const tabs = document.querySelectorAll<HTMLButtonElement>('[role=tab]');
let currentTab = 'piano';
tabs.forEach((t) =>
  t.addEventListener('click', () => {
    currentTab = t.dataset.tab!;
    tabs.forEach((x) => x.setAttribute('aria-selected', String(x === t)));
    document.querySelectorAll<HTMLElement>('.panel').forEach((p) => (p.hidden = p.dataset.panel !== currentTab));
  }),
);

// ---------------------------------------------------------------------------
// Piano editor

const DURS: [number, string][] = [
  [0.25, '¼'],
  [0.5, '½'],
  [0.75, '¾'],
  [1, '1'],
  [1.5, '1½'],
  [2, '2'],
  [3, '3'],
  [4, '4'],
];
let noteLen = 1;
const durWrap = $('.durations');
const durButtons = DURS.map(([v, label], i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.textContent = label;
  b.title = `${v} beat${v === 1 ? '' : 's'} (key ${i + 1})`;
  b.addEventListener('click', () => selectDur(v));
  durWrap.appendChild(b);
  return b;
});
function selectDur(v: number) {
  noteLen = v;
  durButtons.forEach((b, i) => b.setAttribute('aria-checked', String(DURS[i][0] === v)));
}
selectDur(1);

function addEvent(pitch: number | null) {
  if (pitch !== null) {
    blip(pitch, Math.min(0.6, noteLen * 0.4));
    piano.flash(pitch);
  }
  setMelody([...melody, { pitch, dur: noteLen }], 'editor');
}
const piano = buildPiano($('#piano'), 48, 83, (m) => addEvent(m));
$('#rest').addEventListener('click', () => addEvent(null));
$('#undo').addEventListener('click', () => setMelody(melody.slice(0, -1), 'editor'));
$('#clear').addEventListener('click', () => setMelody([], 'editor'));

const KEYMAP: Record<string, number> = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14 };
let octaveBase = 60;
document.addEventListener('keydown', (e) => {
  if (currentTab !== 'piano' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const t = e.target as HTMLElement;
  if (t.matches('input, textarea, select')) return;
  const k = e.key.toLowerCase();
  if (k in KEYMAP) addEvent(octaveBase + KEYMAP[k]);
  else if (k === 'z') octaveBase = Math.max(36, octaveBase - 12);
  else if (k === 'x') octaveBase = Math.min(84, octaveBase + 12);
  else if (k === ' ') addEvent(null);
  else if (k === 'backspace') setMelody(melody.slice(0, -1), 'editor');
  else if (/^[1-8]$/.test(k)) selectDur(DURS[Number(k) - 1][0]);
  else if (k === 'enter') togglePlay();
  else return;
  e.preventDefault();
});

// ---------------------------------------------------------------------------
// Notation editor

let notationTimer = 0;
notationEl.addEventListener('input', () => {
  clearTimeout(notationTimer);
  notationTimer = window.setTimeout(() => {
    try {
      const m = parseNotation(notationEl.value);
      notationErr.textContent = '';
      setMelody(m, 'notation');
    } catch (e) {
      notationErr.textContent = (e as Error).message;
    }
  }, 250);
});

// ---------------------------------------------------------------------------
// Examples

const exWrap = $('#examples');
for (const ex of EXAMPLES) {
  const b = document.createElement('button');
  b.type = 'button';
  const m = parseNotation(ex.notation);
  b.innerHTML = `<span class="ex-name"></span><span class="ex-title"></span>`;
  b.querySelector('.ex-name')!.textContent = encode(m).name;
  b.querySelector('.ex-title')!.textContent = ex.title;
  b.addEventListener('click', () => setMelody(m, 'editor'));
  exWrap.appendChild(b);
}

// ---------------------------------------------------------------------------
// Sing / hum

const recBtn = $<HTMLButtonElement>('#record');
const level = $('#level');
const liveNote = $('#live-note');
const singMsg = $('#sing-msg');
let recording: { stop: () => void } | null = null;

async function startRecording() {
  const ac = audioContext();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch {
    singMsg.textContent = 'Microphone access was blocked. Allow it in your browser to sing a melody.';
    return;
  }
  const src = ac.createMediaStreamSource(stream);
  const proc = ac.createScriptProcessor(2048, 1, 1);
  const chunks: Float32Array[] = [];
  proc.onaudioprocess = (ev) => {
    const data = new Float32Array(ev.inputBuffer.getChannelData(0));
    chunks.push(data);
    let e = 0;
    for (const x of data) e += x * x;
    const rms = Math.sqrt(e / data.length);
    level.style.width = `${Math.min(100, rms * 400)}%`;
    const f = rms > 0.01 ? yin(data, 0, 1024, ac.sampleRate) : null;
    liveNote.textContent = f ? midiToName(Math.round(69 + 12 * Math.log2(f / 440))) : '–';
  };
  const mute = ac.createGain();
  mute.gain.value = 0;
  src.connect(proc);
  proc.connect(mute).connect(ac.destination);
  recBtn.classList.add('rec');
  recBtn.querySelector('.lbl')!.textContent = 'Stop and name it';
  singMsg.textContent = 'Listening…';
  recording = {
    stop() {
      proc.disconnect();
      src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      recBtn.classList.remove('rec');
      recBtn.querySelector('.lbl')!.textContent = 'Start recording';
      level.style.width = '0';
      liveNote.textContent = '–';
      const total = chunks.reduce((a, c) => a + c.length, 0);
      const all = new Float32Array(total);
      let o = 0;
      for (const c of chunks) {
        all.set(c, o);
        o += c.length;
      }
      useTranscription(all, ac.sampleRate, singMsg);
    },
  };
}

function useTranscription(samples: Float32Array, sr: number, msg: HTMLElement) {
  msg.textContent = 'Listening back…';
  setTimeout(() => {
    const m = transcribe(samples, sr);
    const notes = m.filter((e) => e.pitch !== null).length;
    if (notes === 0) {
      msg.textContent = 'I couldn’t hear any clear notes. Try humming louder, closer, one note at a time.';
      return;
    }
    setMelody(m, 'editor');
    msg.textContent = `Heard ${notes} note${notes === 1 ? '' : 's'}. Press play to check, and fix anything in the Notation tab.`;
  }, 20);
}

recBtn.addEventListener('click', () => {
  if (recording) {
    recording.stop();
    recording = null;
  } else void startRecording();
});

// ---------------------------------------------------------------------------
// Files

const fileMsg = $('#file-msg');
$<HTMLInputElement>('#file').addEventListener('change', async (ev) => {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 4));
  const isMidi = String.fromCharCode(...head) === 'MThd';
  try {
    if (isMidi) {
      const m = midiToMelody(buf);
      setMelody(m, 'editor');
      fileMsg.textContent = `Read ${m.filter((e) => e.pitch !== null).length} notes from ${f.name}.`;
    } else {
      fileMsg.textContent = 'Decoding audio…';
      const { samples, sampleRate } = await decodeAudioFile(audioContext(), buf);
      useTranscription(samples, sampleRate, fileMsg);
    }
  } catch (e) {
    fileMsg.textContent = `Couldn’t read ${f.name}: ${(e as Error).message}`;
  }
});

// ---------------------------------------------------------------------------
// Alphabet reference (generated from the codec tables, so it never drifts)

function table(title: string, head: string[], rows: string[][], spellCols: number[]) {
  const wrap = document.createElement('div');
  wrap.className = 'tbl';
  const h = document.createElement('h4');
  h.textContent = title;
  const t = document.createElement('table');
  const tr = t.insertRow();
  for (const x of head) {
    const th = document.createElement('th');
    th.textContent = x;
    tr.appendChild(th);
  }
  for (const r of rows) {
    const row = t.insertRow();
    r.forEach((x, i) => {
      const td = row.insertCell();
      td.textContent = x;
      if (spellCols.includes(i)) td.className = 'sp';
    });
  }
  wrap.append(h, t);
  return wrap;
}

function example(c: Canonical) {
  return encodeCanonical(c).name;
}


const named = (notation: string) => encode(parseNotation(notation)).name;
const syntax = table(
  'Syntax: function words relate phrases',
  ['Word', 'Means', 'Example'],
  [
    [`X ${FW_ON} Y`, 'phrase X, but its ending replaced by Y', `${named('G4:3/4 G4:1/4 A4 G4 C5 B4:2 G4:3/4 G4:1/4 A4 G4 D5 C5:2')} (Happy Birthday)`],
    [`X ${FW_AND} Y`, `X then Y as one group: a later ${ANA_HEAD}i/${ANA_HEAD}a… brings back both`, `${named(EXAMPLES[1].notation)} (Twinkle, Twinkle)`],
  ],
  [0],
);
syntax.classList.add('wide');
const morph = table(
  'Morphology: affixes describe structure',
  ['Affix', 'Means', 'Example'],
  [
    [`-${ZZLE}`, 'every note but the last, sung twice', `${named('C4 C4 G4 G4 A4 A4 G4:2')} = C C G G A A G`],
    ['-ly', 'the last block again', `${named('C4 D4 E4 C4 C4 D4 E4 C4')} = (C D E C) twice`],
    ['-dy, -ry, -smy…', 'again, moved by that step', `${named('C4 D4 E4 D4 E4 F#4')} = C D E, again up a tone`],
    [`${ANA_HEAD}i, ${ANA_HEAD}a, ${ANA_HEAD}e…`, 'the word 1, 2, 3… back', `${named('C4 E4 G4 C5 B4:2 r A4 F4 D4:2 r C4 E4 G4 C5 B4:2')} (phrase 1 returns)`],
    [`${ANA_HEAD}…-de, -re…`, '…moved by that step', `${named('C4 E4 G4 C5 B4:2 r A4 F4 D4:2 r D4 F#4 A4 D5 C#5:2')} (a tone higher)`],
    [`${PRE_INV}-`, '…upside down', `${named('C4 D4 E4 G4:2 r G4 F4 Eb4 C4:2')}`],
    [`${PRE_RETRO}-`, '…backwards', `${named('C4 E4 G4 B4 r B4 G4 E4 C4')}`],
  ],
  [0],
);
morph.classList.add('wide');
const sound = table(
  'Sound rules: keep names sayable (each still has one reading)',
  ['Rule', 'Means', 'Example'],
  [
    ['bare consonant', `${BARE_ONSETS.join(' ')} with no vowel: a step up, as long as the note before`, `${named('C4 D4 E4 F4 G4 A4 B4 C5:2')} = I-d-do-b-di-d-do-ba (the major scale)`],
    ['ablaut', 'vowels alternate between two series, so equal lengths change sound', `${named('C4 C4 C4')} (i–o, as in flip-flop)`],
    ['dissimilation', `a vowel never repeats the one before: it becomes ${VOWELS[PARTNER]} instead (and ${VOWELS[PARTNER]} becomes it)`, `${named('C4:2 C4:2 D4:3 C4')} (dai, not de after le)`],
  ],
  [0],
);
sound.classList.add('wide');
const alphabet = $('#alphabet');
alphabet.append(
  syntax,
  morph,
  sound,
  table(
    'Consonants before the vowel: the step',
    ['Step', 'Up', 'Down'],
    [
      ['Same pitch', SAME_ONSET, ''],
      ...UP_ONSETS.map((u, i) => [describeStep(i + 1).replace(/^up /, ''), u, DOWN_ONSETS[i]]),
    ],
    [1, 2],
  ),
  table(
    'Vowel: the length (two alternating series)',
    ['Length (units)', '1st, 3rd, 5th… syllable', '2nd, 4th, 6th… syllable'],
    VOWELS.map((v, i) => [String(i + 1), v, VOWELS[vowelFor(i, true)]]),
    [1, 2],
  ),
  table(
    'Consonants after the vowel: the silence after',
    ['Silence (units)', 'Ending'],
    CODAS.map((c, i) => [i === 0 ? 'none' : String(i), c || '—']),
    [1],
  ),
  table(
    'Extension syllables (for anything bigger)',
    ['Starts with', 'Adds', 'Example'],
    [
      [MOD_OCTAVE, 'octaves to the leap', `${example([{ step: 0, dur: 1, rest: 0 }, { step: 19, dur: 1, rest: 0 }])} = up an octave + a fifth`],
      [MOD_DURATION, `${VOWELS.length}s of length`, `${example([{ step: 0, dur: 1, rest: 0 }, { step: 2, dur: 9, rest: 0 }])} = a 9-unit note`],
      [MOD_REST, `${CODAS.length}s of silence`, `${example([{ step: 0, dur: 1, rest: 12 }, { step: 0, dur: 1, rest: 0 }])} = 12 units of silence`],
    ],
    [0],
  ),
);
$('#version').textContent = String(VERSION);

// ---------------------------------------------------------------------------
// Boot

window.addEventListener('resize', () => {
  roll.set(melody);
  fitName();
});
setView(view);
if (!loadHash()) setMelody(parseNotation(EXAMPLES[0].notation), 'editor');
