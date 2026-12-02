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
  NameError,
  decode,
  describeStep,
  encode,
  encodeCanonical,
  realize,
  type Canonical,
  type Encoded,
  type Melody,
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
let chips: HTMLElement[][] = []; // per note: its syllable chips
const player = new Player();

const roll = new PianoRoll($('#roll'), (n) => highlightNote(n));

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
    nameInput.value = encoded?.name ?? '';
    fitName();
    nameInput.classList.remove('invalid');
    setStatus(hasNotes ? '' : 'Play some notes, type a name, or pick an example.');
  }
  if (from !== 'notation') {
    notationEl.value = formatNotation(melody);
    notationErr.textContent = '';
  }
  renderBreakdown();
  keyOut.textContent = hasNotes ? midiToName(firstPitch(melody)!) : '–';
  updateHash();
}

function setStatus(text: string, isError = false, alias?: string) {
  statusEl.textContent = text;
  statusEl.classList.toggle('err', isError);
  if (alias) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = alias;
    b.addEventListener('click', () => {
      nameInput.value = alias;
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
    setStatus('Type a name to hear its melody.');
    return;
  }
  try {
    const d = decode(text);
    nameInput.classList.remove('invalid');
    setMelody(melodyFromCanonical(d.canonical, firstPitch(melody) ?? 60), 'name');
    if (d.isCanonical) setStatus(`${d.canonical.length} note${d.canonical.length === 1 ? '' : 's'}.`);
    else setStatus('That spelling is an alias. This melody’s name is ', false, d.canonicalName);
  } catch (e) {
    nameInput.classList.add('invalid');
    if (e instanceof NameError) setStatus(e.message, true);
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
// Breakdown chips

function stepLabel(step: number, i: number) {
  if (i === 0) return '♪';
  if (step === 0) return '=';
  return (step > 0 ? '↑' : '↓') + Math.abs(step);
}

function renderBreakdown() {
  breakdownEl.innerHTML = '';
  chips = [];
  if (!encoded) return;
  const enc = encoded;
  for (const word of enc.words) {
    const w = document.createElement('div');
    w.className = 'word';
    for (const ni of word) {
      const spelling = enc.notes[ni];
      const list: HTMLElement[] = [];
      for (const s of spelling.syllables) {
        const c = document.createElement('span');
        c.className = 'syl' + (s.kind === 'main' ? '' : ' mod');
        const t = document.createElement('span');
        t.className = 't';
        const o = document.createElement('span');
        o.className = 'o';
        o.textContent = s.onset;
        const co = document.createElement('span');
        co.className = 'c';
        co.textContent = s.coda;
        t.append(o, s.vowel, co);
        const m = document.createElement('span');
        m.className = 'm';
        const n = spelling.note;
        m.textContent =
          s.kind === 'main'
            ? `${stepLabel(n.step, ni)} ${n.dur}${n.rest ? ` ·${n.rest}` : ''}`
            : { octave: '+oct', duration: '+len', rest: '+rest' }[s.kind as 'octave' | 'duration' | 'rest'];
        c.title = spelling.meaning;
        c.append(t, m);
        c.addEventListener('mouseenter', () => highlightNote(ni));
        c.addEventListener('mouseleave', () => highlightNote(null));
        c.addEventListener('click', () => {
          const p = melodyPitchOfNote(ni);
          if (p !== null) blip(p);
        });
        list.push(c);
        w.appendChild(c);
      }
      chips.push(list);
    }
    breakdownEl.appendChild(w);
  }
}

function melodyPitchOfNote(i: number): number | null {
  const notes = melody.filter((e) => e.pitch !== null);
  return notes[i]?.pitch ?? null;
}

let hovered: number | null = null;
function highlightNote(n: number | null) {
  if (hovered !== null) chips[hovered]?.forEach((c) => c.classList.remove('active'));
  hovered = n;
  if (n !== null) chips[n]?.forEach((c) => c.classList.add('active'));
  roll.highlight(n);
}

let playingChip: number | null = null;
function markPlaying(n: number | null) {
  if (n === playingChip) return;
  if (playingChip !== null) chips[playingChip]?.forEach((c) => c.classList.remove('playing'));
  playingChip = n;
  if (n !== null) chips[n]?.forEach((c) => c.classList.add('playing'));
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
// URL hash: #Ilifili-Dilidra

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
  return !nameInput.classList.contains('invalid');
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

const alphabet = $('#alphabet');
alphabet.append(
  table(
    'Consonants before the vowel: the step',
    ['Step', 'Up', 'Down'],
    [
      ['Same pitch', SAME_ONSET, ''],
      ...UP_ONSETS.map((u, i) => [describeStep(i + 1).replace(/^up /, ''), u, DOWN_ONSETS[i]]),
    ],
    [1, 2],
  ),
  table('Vowel: the length', ['Length (units)', 'Vowel'], VOWELS.map((v, i) => [String(i + 1), v]), [1]),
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
if (!loadHash()) setMelody(parseNotation(EXAMPLES[0].notation), 'editor');
