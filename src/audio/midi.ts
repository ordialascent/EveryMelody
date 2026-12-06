/**
 * Minimal Standard MIDI File reader: extracts the top line (highest sounding
 * note at each moment) of all non-drum channels as a melody.
 */

import type { Melody } from '../codec/melody';

interface MidiNote {
  pitch: number;
  start: number;
  end: number;
}

class Reader {
  pos = 0;
  constructor(private v: DataView) {}
  u8() {
    return this.v.getUint8(this.pos++);
  }
  u16() {
    const x = this.v.getUint16(this.pos);
    this.pos += 2;
    return x;
  }
  u32() {
    const x = this.v.getUint32(this.pos);
    this.pos += 4;
    return x;
  }
  str(n: number) {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  skip(n: number) {
    this.pos += n;
  }
  vlq() {
    let x = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      x = (x << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return x;
  }
}

export function parseMidiNotes(data: ArrayBuffer): { notes: MidiNote[]; ppq: number } {
  const r = new Reader(new DataView(data));
  if (r.str(4) !== 'MThd') throw new Error('Not a MIDI file.');
  const hlen = r.u32();
  r.u16(); // format
  const ntracks = r.u16();
  const division = r.u16();
  r.pos = 8 + hlen;
  if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported.');
  const ppq = division;
  const notes: MidiNote[] = [];
  for (let t = 0; t < ntracks && r.pos < data.byteLength; t++) {
    const id = r.str(4);
    const len = r.u32();
    const end = r.pos + len;
    if (id !== 'MTrk') {
      r.pos = end;
      continue;
    }
    let tick = 0;
    let status = 0;
    const open = new Map<number, number>(); // key -> start tick
    while (r.pos < end) {
      tick += r.vlq();
      let b = r.u8();
      if (b === 0xff) {
        r.u8();
        r.skip(r.vlq());
        continue;
      }
      if (b === 0xf0 || b === 0xf7) {
        r.skip(r.vlq());
        continue;
      }
      if (b & 0x80) status = b;
      else r.pos--; // running status
      b = status;
      const type = b & 0xf0;
      const ch = b & 0x0f;
      const d1 = r.u8();
      const d2 = type === 0xc0 || type === 0xd0 ? 0 : r.u8();
      if (ch === 9) continue; // drums
      const key = ch * 128 + d1;
      if (type === 0x90 && d2 > 0) {
        if (open.has(key)) notes.push({ pitch: d1, start: open.get(key)!, end: tick });
        open.set(key, tick);
      } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
        if (open.has(key)) {
          notes.push({ pitch: d1, start: open.get(key)!, end: tick });
          open.delete(key);
        }
      }
    }
    r.pos = end;
  }
  return { notes, ppq };
}

/** Beat subdivisions to try, coarse to fine: sixteenths, triplets, quintuplets, septuplets and mixes. */
const SUBDIVISIONS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 15, 16, 20, 21, 24, 28, 30, 32, 35, 40, 42, 48, 56, 60];

/**
 * The beat subdivision of a file: the coarsest that every note start and end
 * sits on, within a couple of ticks. Files exported from notation software
 * fit exactly (quintuplets included); played-in files usually fit nothing,
 * and get the 1/12-beat grid (sixteenths and triplets).
 */
export function midiSubdivision(ticks: number[], ppq: number): number {
  const tol = Math.max(1, ppq / 240);
  for (const s of SUBDIVISIONS) {
    const step = ppq / s;
    if (step < 4 * tol) break;
    if (ticks.every((t) => Math.abs(t - Math.round(t / step) * step) <= tol)) return s;
  }
  return 12;
}

/** Highest-note-wins reduction to a monophonic line, in beats, quantised to the file's grid. */
export function midiToMelody(data: ArrayBuffer, maxNotes = 400): Melody {
  const { notes, ppq } = parseMidiNotes(data);
  if (notes.length === 0) throw new Error('No notes found in this MIDI file.');
  const sub = midiSubdivision(notes.flatMap((n) => [n.start, n.end]), ppq);
  const grid = ppq / sub;
  const q = (t: number) => Math.round(t / grid);
  const byStart = new Map<number, MidiNote>();
  for (const n of notes) {
    const s = q(n.start);
    const cur = byStart.get(s);
    if (!cur || n.pitch > cur.pitch) byStart.set(s, { pitch: n.pitch, start: s, end: Math.max(s + 1, q(n.end)) });
  }
  const line = [...byStart.values()].sort((a, b) => a.start - b.start).slice(0, maxNotes);
  const melody: Melody = [];
  line.forEach((n, i) => {
    const next = line[i + 1];
    const end = next ? Math.min(n.end, next.start) : n.end;
    melody.push({ pitch: n.pitch, dur: (end - n.start) / sub });
    if (next && next.start > end) melody.push({ pitch: null, dur: (next.start - end) / sub });
  });
  return melody;
}
