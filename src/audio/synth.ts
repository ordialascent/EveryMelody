import type { Melody } from '../codec/melody';
import { midiToFreq } from '../notation';

let ctx: AudioContext | null = null;

/** A tenth of a second of silence (8 kHz, 8-bit WAV). */
function silentWav(): string {
  const n = 800;
  const bytes = new Uint8Array(44 + n);
  const dv = new DataView(bytes.buffer);
  const str = (o: number, t: string) => [...t].forEach((c, i) => (bytes[o + i] = c.charCodeAt(0)));
  str(0, 'RIFF');
  dv.setUint32(4, 36 + n, true);
  str(8, 'WAVEfmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, 8000, true);
  dv.setUint32(28, 8000, true);
  dv.setUint16(32, 1, true);
  dv.setUint16(34, 8, true);
  str(36, 'data');
  dv.setUint32(40, n, true);
  bytes.fill(128, 44); // 8-bit silence is the midpoint
  return 'data:audio/wav;base64,' + btoa(String.fromCharCode(...bytes));
}

/**
 * On iPhone, Web Audio counts as "ambient" sound and the ring/silent switch
 * mutes it. Ask for media playback instead: the Audio Session API where Safari
 * has it, and otherwise the old trick of playing a silent <audio> element
 * (which switches the page's audio session to playback).
 */
let unlocked = false;
function unlockPlayback() {
  if (unlocked) return;
  unlocked = true;
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) {
    try {
      session.type = 'playback';
      return;
    } catch {
      /* fall through */
    }
  }
  try {
    const el = new Audio(silentWav());
    el.setAttribute('playsinline', '');
    void el.play().catch(() => {});
  } catch {
    /* no <audio>: nothing more to do */
  }
}

export function audioContext(): AudioContext {
  unlockPlayback();
  if (!ctx) ctx = new AudioContext();
  // 'suspended' before a tap, 'interrupted' on iOS after a call or another app took the audio.
  if (ctx.state !== 'running') void ctx.resume();
  return ctx;
}

function voice(ac: AudioContext, out: AudioNode, midi: number, start: number, length: number) {
  const f = midiToFreq(midi);
  const osc = ac.createOscillator();
  const sub = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'triangle';
  sub.type = 'sine';
  osc.frequency.value = f;
  sub.frequency.value = f * 2;
  const subGain = ac.createGain();
  subGain.gain.value = 0.15;
  const attack = 0.012;
  const release = Math.min(0.12, length * 0.4);
  const end = start + length;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(0.32, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.2, start + Math.min(length, 0.25));
  gain.gain.setValueAtTime(0.2, Math.max(start + attack, end - release));
  gain.gain.linearRampToValueAtTime(0, end);
  osc.connect(gain);
  sub.connect(subGain).connect(gain);
  gain.connect(out);
  osc.start(start);
  sub.start(start);
  osc.stop(end + 0.05);
  sub.stop(end + 0.05);
  return [osc, sub];
}

/** Play one note right away (keyboard feedback). */
export function blip(midi: number, seconds = 0.35) {
  const ac = audioContext();
  voice(ac, ac.destination, midi, ac.currentTime + 0.005, seconds);
}

export class Player {
  private nodes: OscillatorNode[] = [];
  private master: GainNode | null = null;
  private raf = 0;
  private token = 0;
  playing = false;

  /**
   * Play `melody` (durations in beats) at `bpm`. `onBeat` is called every frame
   * with the current position in beats; `onEnd` when finished or stopped.
   */
  play(melody: Melody, bpm: number, onBeat: (beat: number) => void, onEnd: () => void) {
    this.stop();
    const ac = audioContext();
    if (ac.state !== 'running') {
      // Start once the context is running, so the clock the notes are scheduled on is moving.
      this.playing = true;
      this.onEnd = onEnd;
      const token = ++this.token;
      void ac.resume().then(() => {
        if (token === this.token && this.playing) {
          this.playing = false;
          this.play(melody, bpm, onBeat, onEnd);
        }
      });
      return;
    }
    const spb = 60 / bpm;
    const t0 = ac.currentTime + 0.06;
    this.master = ac.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ac.destination);
    let beat = 0;
    for (const e of melody) {
      if (e.pitch !== null) {
        const len = Math.max(0.05, e.dur * spb * 0.95);
        this.nodes.push(...voice(ac, this.master, e.pitch, t0 + beat * spb, len));
      }
      beat += e.dur;
    }
    const total = beat;
    this.playing = true;
    const tick = () => {
      const pos = (ac.currentTime - t0) / spb;
      if (pos >= total) {
        this.stop();
        onEnd();
        return;
      }
      onBeat(Math.max(0, pos));
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.onEnd = onEnd;
  }

  private onEnd: (() => void) | null = null;

  stop() {
    this.token++;
    cancelAnimationFrame(this.raf);
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {
        /* already stopped */
      }
    }
    this.nodes = [];
    this.master?.disconnect();
    this.master = null;
    if (this.playing) {
      this.playing = false;
      const cb = this.onEnd;
      this.onEnd = null;
      cb?.();
    }
  }
}
