/**
 * Audio -> melody: monophonic pitch tracking (YIN) + note segmentation +
 * rhythm quantisation. Good enough for humming, whistling, singing or a single
 * instrument line; not for chords or full mixes.
 */

import type { Melody } from '../codec/melody';

export interface Frame {
  time: number;
  /** Fractional MIDI pitch, or null if unvoiced/silent. */
  midi: number | null;
  rms: number;
}

const MIN_F = 65;
const MAX_F = 1400;

/** YIN pitch estimate for one frame. Returns Hz or null. */
export function yin(buf: Float32Array, start: number, w: number, sr: number, threshold = 0.15): number | null {
  const tauMin = Math.floor(sr / MAX_F);
  const tauMax = Math.min(Math.floor(sr / MIN_F), w - 1);
  const d = new Float32Array(tauMax + 1);
  for (let tau = tauMin; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < w; i++) {
      const x = buf[start + i] - buf[start + i + tau];
      sum += x * x;
    }
    d[tau] = sum;
  }
  // Cumulative mean normalised difference.
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = tau < tauMin ? 1 : (d[tau] * tau) / (running || 1);
  }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;
  // Parabolic interpolation.
  const a = d[tau - 1] ?? d[tau];
  const b = d[tau];
  const c = d[tau + 1] ?? d[tau];
  const denom = a + c - 2 * b;
  const shift = denom ? (a - c) / (2 * denom) : 0;
  return sr / (tau + shift);
}

export function trackPitch(samples: Float32Array, sr: number): Frame[] {
  // Downsample to ~16 kHz for speed; pitch detection doesn't need more.
  const factor = Math.max(1, Math.floor(sr / 16000));
  let x = samples;
  if (factor > 1) {
    x = new Float32Array(Math.floor(samples.length / factor));
    for (let i = 0; i < x.length; i++) {
      let s = 0;
      for (let j = 0; j < factor; j++) s += samples[i * factor + j];
      x[i] = s / factor;
    }
  }
  const rate = sr / factor;
  const w = Math.round(rate * 0.032); // 32 ms window
  const hop = Math.round(rate * 0.01); // 10 ms hop
  const tauMax = Math.floor(rate / MIN_F);
  const frames: Frame[] = [];
  for (let start = 0; start + w + tauMax < x.length; start += hop) {
    let e = 0;
    for (let i = 0; i < w; i++) e += x[start + i] * x[start + i];
    const rms = Math.sqrt(e / w);
    const f = rms > 1e-4 ? yin(x, start, w, rate) : null;
    frames.push({ time: start / rate, midi: f ? 69 + 12 * Math.log2(f / 440) : null, rms });
  }
  return frames;
}

interface RawNote {
  start: number;
  end: number;
  pitches: number[];
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function segment(frames: Frame[]): { pitch: number; start: number; end: number }[] {
  if (frames.length === 0) return [];
  const hop = frames.length > 1 ? frames[1].time - frames[0].time : 0.01;
  const peak = Math.max(...frames.map((f) => f.rms));
  const gate = Math.max(0.005, peak * 0.08);
  // Voiced pitch per frame, with a 5-frame median filter to kill octave blips.
  const raw = frames.map((f) => (f.rms >= gate ? f.midi : null));
  const smooth = raw.map((v, i) => {
    if (v === null) return null;
    const win = raw.slice(Math.max(0, i - 2), i + 3).filter((p): p is number => p !== null);
    return win.length >= 3 ? median(win) : v;
  });

  const notes: RawNote[] = [];
  let cur: RawNote | null = null;
  let drift = 0;
  let localMax = 0;
  smooth.forEach((p, i) => {
    const t = frames[i].time;
    const rms = frames[i].rms;
    if (p === null) {
      cur = null;
      return;
    }
    if (cur) {
      const ref = median(cur.pitches.slice(-15));
      // Pitch change: needs to persist for 4 frames.
      drift = Math.abs(p - ref) > 0.6 ? drift + 1 : 0;
      // Re-articulation of the same pitch: a dip in loudness followed by a rise.
      localMax = Math.max(localMax * 0.995, rms);
      const reattack = rms > localMax * 0.9 && frames[i - 1] && frames[i - 3] && frames[i - 3].rms < localMax * 0.45;
      if (drift >= 4) {
        const back = drift - 1;
        cur.pitches.splice(cur.pitches.length - back, back);
        cur.end = frames[i - back].time;
        cur = { start: cur.end, end: t + hop, pitches: smooth.slice(i - back, i + 1) as number[] };
        notes.push(cur);
        drift = 0;
        return;
      }
      if (reattack && t - cur.start > 0.12) {
        cur.end = t;
        cur = { start: t, end: t + hop, pitches: [p] };
        notes.push(cur);
        localMax = rms;
        return;
      }
      cur.pitches.push(p);
      cur.end = t + hop;
    } else {
      cur = { start: t, end: t + hop, pitches: [p] };
      notes.push(cur);
      drift = 0;
      localMax = rms;
    }
  });

  // Drop blips, then merge neighbours that ended up on the same pitch with no gap.
  const kept = notes.filter((n) => n.end - n.start >= 0.06);
  // Global tuning offset (people rarely hum at A440): circular mean of cents.
  const all = kept.flatMap((n) => n.pitches);
  let sx = 0;
  let sy = 0;
  for (const p of all) {
    sx += Math.cos(2 * Math.PI * p);
    sy += Math.sin(2 * Math.PI * p);
  }
  const offset = all.length ? Math.atan2(sy, sx) / (2 * Math.PI) : 0;
  const out: { pitch: number; start: number; end: number }[] = [];
  for (const n of kept) {
    const pitch = Math.round(median(n.pitches) - offset);
    const last = out[out.length - 1];
    if (last && last.pitch === pitch && n.start - last.end < 0.03 && n.start - last.start < 0.1) last.end = n.end;
    else out.push({ pitch, start: n.start, end: n.end });
  }
  return out;
}

/** Turn timed notes into a melody with small-integer durations. */
export function quantize(notes: { pitch: number; start: number; end: number }[]): Melody {
  if (notes.length === 0) return [];
  // Inter-onset intervals carry the rhythm; long gaps become rests.
  const values: { pitch: number | null; secs: number }[] = [];
  notes.forEach((n, i) => {
    const len = n.end - n.start;
    const next = notes[i + 1];
    if (!next) {
      values.push({ pitch: n.pitch, secs: len });
      return;
    }
    const gap = next.start - n.end;
    if (gap > Math.max(0.15, len * 0.6)) {
      values.push({ pitch: n.pitch, secs: len });
      values.push({ pitch: null, secs: gap });
    } else values.push({ pitch: n.pitch, secs: next.start - n.start });
  });
  // The last note's length is unreliable (people trail off): don't let it pick the grid.
  const forGrid = values.length > 1 ? values.slice(0, -1) : values;
  const sorted = forGrid.map((v) => v.secs).sort((a, b) => a - b);
  const shortest = sorted[Math.floor(sorted.length * 0.1)];
  let unit = shortest;
  for (const k of [1, 2, 3, 4]) {
    const u = shortest / k;
    const err = forGrid.reduce((acc, v) => acc + Math.abs(v.secs / u - Math.round(v.secs / u)), 0) / forGrid.length;
    unit = u;
    if (err < 0.18) break;
  }
  return values.map((v) => ({ pitch: v.pitch, dur: Math.max(1, Math.round(v.secs / unit)) }));
}

export function transcribe(samples: Float32Array, sampleRate: number): Melody {
  return quantize(segment(trackPitch(samples, sampleRate)));
}

/** Decode any audio file the browser understands and mix it to mono. */
export async function decodeAudioFile(ac: BaseAudioContext, data: ArrayBuffer): Promise<{ samples: Float32Array; sampleRate: number }> {
  const buf = await ac.decodeAudioData(data);
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
  }
  return { samples: mono, sampleRate: buf.sampleRate };
}
