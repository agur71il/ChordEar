import { describe, expect, it } from 'vitest';
import { attachDetectedChords, estimateKey, recognizeChords } from './chordRecognition';
import { chordTemplate, type ChromaFrame } from './keymatch';

/** Synthetic chroma: each chord's template plus some noise, one frame per 100 ms. */
function framesFor(progression: [string, number][], { noise = 0.25, seed = 1, fromMs = 0 } = {}): ChromaFrame[] {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const frames: ChromaFrame[] = [];
  let t = fromMs;
  for (const [chord, ms] of progression) {
    const template = chordTemplate(chord)!;
    for (let k = 0; k < ms / 100; k++, t += 100) {
      frames.push({ timeMs: t + 50, chroma: Array.from(template, (v) => v + rand() * noise), weight: 1 });
    }
  }
  return frames;
}

describe('recognizeChords', () => {
  it('finds a progression with its timing, despite noise', () => {
    const chords = recognizeChords(framesFor([['C', 2000], ['G', 2000], ['Am', 2000], ['F', 2000]], { noise: 0.4 }));
    expect(chords.map((c) => c.chord)).toEqual(['C', 'G', 'Am', 'F']);
    expect(chords[1]!.startMs).toBeGreaterThanOrEqual(1700);
    expect(chords[1]!.startMs).toBeLessThanOrEqual(2300);
    expect(chords.every((c) => c.confidence > 0.6)).toBe(true);
  });

  it('ignores short blips and silence', () => {
    const silence: ChromaFrame[] = Array.from({ length: 20 }, (_, i) => ({ timeMs: 4050 + i * 100, chroma: new Array(12).fill(0.001), weight: 0.001 }));
    const frames = [...framesFor([['D', 2000], ['A', 300], ['D', 1700]]), ...silence];
    expect(recognizeChords(frames).map((c) => c.chord)).toEqual(['D']);
  });

  it('estimates the key from the energy', () => {
    expect(estimateKey(framesFor([['G', 1000], ['C', 1000], ['D', 1000], ['Em', 1000]]))).toBe(7);
  });
});

describe('attachDetectedChords', () => {
  const lines = [
    { timeMs: 0, text: 'one two three four', segments: [{ text: 'one two three four' }], matched: false },
    { timeMs: 4000, text: 'five six', segments: [{ text: 'five six' }], matched: false },
    { timeMs: 30_000, text: 'not heard', segments: [{ text: 'not heard' }], matched: false },
  ];

  it('places the chord sounding at the line start first and later changes on the word reached', () => {
    const out = attachDetectedChords(lines, [
      { chord: 'Am', startMs: -500, endMs: 2000, confidence: 0.8 },
      { chord: 'F', startMs: 2000, endMs: 6000, confidence: 0.8 },
    ]);
    expect(out[0]!.segments).toEqual([{ chord: 'Am', text: 'one two ' }, { chord: 'F', text: 'three four' }]);
    expect(out[1]!.segments).toEqual([{ chord: 'F', text: 'five six' }]);
    expect(out[0]!.matched).toBe(true);
    expect(out[2]).toBe(lines[2]);
  });
});
