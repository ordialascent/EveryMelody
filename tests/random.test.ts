import { describe, expect, it } from 'vitest';
import { randomTune, SCALES } from '../src/randomMelody';
import { encode } from '../src/codec';

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

describe('random tunes', () => {
  it('stay in their key, fill whole bars, end on the home note, and get names', () => {
    const r = rng(5);
    let withTriplets = 0;
    for (let i = 0; i < 2000; i++) {
      const { melody, description } = randomTune(r);
      const [tonicName, ...rest] = description.split(',')[0].split(' ');
      const scale = SCALES[rest.join(' ')];
      const beats = Number(description.split(', ')[1][0]);
      if (description.includes('triplets')) withTriplets++;
      const notes = melody.filter((e) => e.pitch !== null) as { pitch: number; dur: number }[];
      const tonic = notes[notes.length - 1].pitch;
      expect(tonicName).toBeTruthy();
      for (const n of notes) expect(scale).toContain((((n.pitch - tonic) % 12) + 12) % 12);
      const total = Math.round(melody.reduce((a, e) => a + e.dur, 0) * 12) / 12;
      expect(total % beats).toBe(0);
      expect(Math.max(...notes.map((n) => n.pitch)) - Math.min(...notes.map((n) => n.pitch))).toBeLessThanOrEqual(23);
      expect(encode(melody).name.length).toBeGreaterThan(0);
    }
    expect(withTriplets).toBeGreaterThan(200); // some tunes use triplets
  });
});
