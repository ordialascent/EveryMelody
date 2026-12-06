import { describe, expect, it } from 'vitest';
import { encode } from '../src/codec';
import { parseNotation, formatNotation, nameToMidi, midiToName } from '../src/notation';
import { transcribe } from '../src/audio/transcribe';
import { midiToMelody } from '../src/audio/midi';

describe('notation', () => {
  it('parses pitches, rests, fractions', () => {
    expect(parseNotation('C4 D#4:1/2 r:2 Bb3:1.5 a')).toEqual([
      { pitch: 60, dur: 1 },
      { pitch: 63, dur: 0.5 },
      { pitch: null, dur: 2 },
      { pitch: 58, dur: 1.5 },
      { pitch: 69, dur: 1 },
    ]);
    expect(nameToMidi('A4')).toBe(69);
    expect(midiToName(61)).toBe('C#4');
  });

  it('formats back to an equivalent melody', () => {
    const m = parseNotation('C4 D4:2 r E4:1/2');
    expect(encode(parseNotation(formatNotation(m))).name).toBe(encode(m).name);
  });

  it('reports bad tokens', () => {
    expect(() => parseNotation('H4')).toThrow(/pitch/);
    expect(() => parseNotation('C4:x')).toThrow(/duration/);
  });
});

/** Synthesize a hummed melody: slightly detuned, with vibrato, gaps and noise. */
function synth(notes: { midi: number | null; secs: number }[], sr = 44100): Float32Array {
  const total = notes.reduce((a, n) => a + n.secs, 0);
  const out = new Float32Array(Math.ceil(total * sr) + sr / 4);
  let t0 = 0;
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.01;
  for (const n of notes) {
    const len = Math.floor(n.secs * sr);
    if (n.midi !== null) {
      const f = 440 * 2 ** ((n.midi - 69 + 0.3) / 12); // 30 cents sharp overall
      let phase = 0;
      const sound = Math.floor(len * 0.88); // short gap between notes
      for (let i = 0; i < sound; i++) {
        const env = Math.min(1, i / 400, (sound - i) / 400);
        const vib = 1 + 0.004 * Math.sin((2 * Math.PI * 5 * i) / sr);
        phase += (2 * Math.PI * f * vib) / sr;
        out[t0 + i] = 0.3 * env * (Math.sin(phase) + 0.3 * Math.sin(2 * phase));
      }
    }
    t0 += len;
  }
  for (let i = 0; i < out.length; i++) out[i] += noise();
  return out;
}

describe('audio transcription', () => {
  it('recovers a hummed melody (same name)', () => {
    const beat = 0.4;
    const tune = 'C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2';
    const m = parseNotation(tune);
    const audio = synth(m.map((e) => ({ midi: e.pitch, secs: e.dur * beat })));
    const heard = transcribe(audio, 44100);
    expect(encode(heard).name).toBe(encode(m).name);
  });

  it('handles rests and dotted rhythms', () => {
    const beat = 0.35;
    const m = parseNotation('E4 D4:1/2 C4:1/2 D4 E4 r E4:2');
    const audio = synth(m.map((e) => ({ midi: e.pitch, secs: e.dur * beat })));
    expect(encode(transcribe(audio, 44100)).name).toBe(encode(m).name);
  });
});

/** Build a tiny format-0 MIDI file. */
function midiFile(notes: { pitch: number; start: number; len: number }[], ppq = 480): ArrayBuffer {
  const ev: { tick: number; bytes: number[] }[] = [];
  for (const n of notes) {
    ev.push({ tick: n.start, bytes: [0x90, n.pitch, 100] });
    ev.push({ tick: n.start + n.len, bytes: [0x80, n.pitch, 0] });
  }
  ev.sort((a, b) => a.tick - b.tick || a.bytes[0] - b.bytes[0]);
  const track: number[] = [];
  let last = 0;
  const vlq = (x: number) => {
    const out = [x & 0x7f];
    while ((x >>= 7)) out.unshift((x & 0x7f) | 0x80);
    return out;
  };
  for (const e of ev) {
    track.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  track.push(0, 0xff, 0x2f, 0);
  const u32 = (x: number) => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255];
  const bytes = [
    ...[0x4d, 0x54, 0x68, 0x64], ...u32(6), 0, 0, 0, 1, (ppq >> 8) & 255, ppq & 255,
    ...[0x4d, 0x54, 0x72, 0x6b], ...u32(track.length), ...track,
  ];
  return new Uint8Array(bytes).buffer;
}

describe('MIDI files', () => {
  it('reads the top line', () => {
    const q = 480;
    const file = midiFile([
      { pitch: 60, start: 0, len: q },
      { pitch: 48, start: 0, len: 4 * q }, // bass under the melody is ignored
      { pitch: 62, start: q, len: q / 2 },
      { pitch: 64, start: 2 * q, len: 2 * q }, // after a half-beat rest
    ]);
    const m = midiToMelody(file);
    expect(encode(m).name).toBe(encode(parseNotation('C4 D4:1/2 r:1/2 E4:2')).name);
  });

  it('keeps quintuplets and triplets from exact files, and gives lengths in beats', () => {
    const q = 480;
    const five = Array.from({ length: 5 }, (_, i) => ({ pitch: 60 + i, start: (i * q) / 5, len: q / 5 }));
    const three = Array.from({ length: 3 }, (_, i) => ({ pitch: 65 + i, start: q + (i * q) / 3, len: q / 3 }));
    const m = midiToMelody(midiFile([...five, ...three, { pitch: 72, start: 2 * q, len: 2 * q }]));
    expect(formatNotation(m, 1)).toBe('C4:1/5 C#4:1/5 D4:1/5 D#4:1/5 E4:1/5 F4:1/3 F#4:1/3 G4:1/3 C5:2');
  });

  it('cleans up played-in files on a 1/12-beat grid', () => {
    const q = 480;
    const jitter = [7, -5, 9, -8, 6, -6, 4, -9];
    const notes = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ pitch: 60 + i, start: i * q + jitter[i], len: q - 20 }));
    const m = midiToMelody(midiFile(notes));
    // Snapped to twelfths of a beat, as before; 8 notes over 8 beats.
    for (const e of m) expect(Math.abs(e.dur * 12 - Math.round(e.dur * 12))).toBeLessThan(1e-9);
    expect(m.filter((e) => e.pitch !== null)).toHaveLength(8);
    expect(m.reduce((a, e) => a + e.dur, 0)).toBeCloseTo(8 - 1 / 12, 6);
  });
});

describe('beat length', () => {
  it('writes tuplets as ⅓, ⅕, ⅐ …, dotted rhythms as 3/2 1/2, plain tunes as before', async () => {
    const { parseNotation, formatNotation } = await import('../src/notation');
    const { encode, decode, realize } = await import('../src/codec');
    const { beatLength } = await import('../src/notation');
    for (const t of [
      'C4:1/3 D4:1/3 E4:1/3 F4 G4 A4',
      'C4 D4 E4:2/3 F4:2/3 G4:2/3 A4 C4:1/3 D4:1/3 E4:1/3 F4:1/3 D4:1/3 C4:1/3 G4:2',
      'C4 D4 E4 F4 G4:2',
      'C4:1/2 D4:1/2 E4 G4:2',
      'C4:3/2 D4:1/2 E4 F4:3/2 G4:1/2 A4:2',
      'C4:1/5 D4:1/5 E4:1/5 F4:1/5 G4:1/5 A4 B4 C5:2',
      'C4:1/7 D4:1/7 E4:1/7 F4:1/7 G4:1/7 A4:1/7 B4:1/7 C5 C5:2',
      'C4:1/5 D4:1/5 E4:1/5 F4:1/5 G4:1/5 A4:1/3 B4:1/3 C5:1/3 D5:1/4 C5:1/4 B4:1/4 A4:1/4 G4:2',
      'C4:1/3 D4:1/3 E4:1/3 F4 G4 A4 B4:3/2 C5:1/2 D5 E5 F5 G5:3',
      'C4 D4 E4 F4:2 G4 A4 B4 C5:3',
      'C4 D4 E4 F4 G4:2/3 A4:2/3 B4:2/3 C5 D5 C5:4',
      'C4 D4 E4:2/3 F4:2/3 G4:2/3 A4 B4 C5:2',
    ]) {
      expect(formatNotation(parseNotation(t))).toBe(t);
      // From a name too: the decoded melody is written the same way.
      const m = realize(decode(encode(parseNotation(t)).name).canonical, 60);
      const beat = beatLength(m);
      expect(formatNotation(m.map((e) => ({ ...e, dur: e.dur / beat })))).toBe(t);
    }
  });
});
