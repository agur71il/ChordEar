import { describe, expect, it } from 'vitest';
import type { TimedChordLine } from './align';
import { transposeChord } from './chords';
import {
  chordTemplate,
  chordTimeline,
  matchKey,
  matchKeyByHistogram,
  normalizeShift,
  type ChromaFrame,
} from './keymatch';

/** Deterministic PRNG so noisy tests are reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const line = (timeMs: number, ...chords: string[]): TimedChordLine => ({
  timeMs,
  text: chords.map(() => 'word ').join(''),
  segments: chords.map((chord) => ({ chord, text: 'lyric words ' })),
  matched: true,
});

// A pop progression, two chords per 4 s line: I???V???vi???IV with a few colours.
const SHEET: TimedChordLine[] = [
  line(0, 'G', 'D'),
  line(4000, 'Em', 'C'),
  line(8000, 'G', 'D/F#'),
  line(12000, 'Em7', 'Cmaj7'),
  line(16000, 'Am', 'D7'),
  line(20000, 'G', 'Dsus4'),
  line(24000, 'Em', 'C'),
  line(28000, 'Am7', 'D'),
];

/** Chroma frames every 100 ms of the sheet played `shift` semitones higher, plus noise. */
function render(
  lines: TimedChordLine[],
  shift: number,
  { fromMs = 0, toMs = 32_000, noise = 0, seed = 1, offsetMs = 0 } = {},
): ChromaFrame[] {
  const random = rng(seed);
  const timeline = chordTimeline(lines, 32_000);
  const frames: ChromaFrame[] = [];
  for (let t = fromMs; t < toMs; t += 100) {
    const c = timeline.find((x) => x.startMs <= t && t < x.endMs);
    const chroma = new Array<number>(12).fill(0);
    if (c) {
      const template = chordTemplate(transposeChord(c.chord, shift))!;
      for (let i = 0; i < 12; i++) chroma[i] = template[i]!;
    }
    for (let i = 0; i < 12; i++) chroma[i] = Math.max(0, chroma[i]! + noise * random());
    frames.push({ timeMs: t + offsetMs, chroma });
  }
  return frames;
}

describe('chordTemplate', () => {
  const top = (chord: string) =>
    [...chordTemplate(chord)!]
      .map((w, pc) => ({ w, pc }))
      .filter((x) => x.w > 0)
      .map((x) => x.pc)
      .sort((a, b) => a - b);

  it.each([
    ['C', [0, 4, 7]],
    ['Am', [0, 4, 9]],
    ['G7', [2, 5, 7, 11]],
    ['Cmaj7', [0, 4, 7, 11]],
    ['Dsus4', [2, 7, 9]],
    ['Bdim', [2, 5, 11]],
    ['Caug', [0, 4, 8]],
    ['C/E', [0, 4, 7]],
    ['D/F#', [2, 6, 9]],
    ['Em7', [2, 4, 7, 11]],
    ['F#m7b5', [0, 4, 6, 9]],
  ])('%s ??? pitch classes %j', (chord, pcs) => {
    expect(top(chord)).toEqual(pcs);
  });

  it('returns null for non-chords', () => {
    expect(chordTemplate('N.C.')).toBeNull();
  });
});

describe('chordTimeline', () => {
  it('splits a line between its chords by text length and lasts until the next line', () => {
    const lines: TimedChordLine[] = [
      { timeMs: 1000, text: 'aaa b', matched: true, segments: [{ chord: 'C', text: 'aaa ' }, { chord: 'G', text: 'b' }] },
      { timeMs: 3000, text: 'x', matched: true, segments: [{ text: 'x' }] },
    ];
    const timeline = chordTimeline(lines);
    expect(timeline.map((c) => c.chord)).toEqual(['C', 'G']);
    expect(timeline[0]!.startMs).toBe(1000);
    expect(timeline[0]!.endMs).toBeCloseTo(1000 + (5 / 7) * 2000);
    expect(timeline[1]!.endMs).toBeCloseTo(3000);
  });
});

describe('matchKey', () => {
  it.each([-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5])('finds a clean shift of %i', (k) => {
    const result = matchKey(render(SHEET, k), SHEET);
    expect(result.method).toBe('timed');
    expect(result.bestShift).toBe(k);
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it('finds the shift in a short noisy clip from the middle of the song (10 s, noise ??? signal)', () => {
    const frames = render(SHEET, 2, { fromMs: 9000, toMs: 19_000, noise: 1, seed: 7 });
    const result = matchKey(frames, SHEET);
    expect(result.bestShift).toBe(2);
    expect(result.confidence).toBeGreaterThan(0.25);
  });

  it('survives a recognition offset error of 300 ms', () => {
    const frames = render(SHEET, -3, { fromMs: 2000, toMs: 12_000, noise: 0.5, offsetMs: 300 });
    expect(matchKey(frames, SHEET)).toMatchObject({ bestShift: -3 });
  });

  it('has low confidence for pure noise', () => {
    const random = rng(3);
    const frames: ChromaFrame[] = Array.from({ length: 100 }, (_, i) => ({
      timeMs: i * 100,
      chroma: Array.from({ length: 12 }, () => random()),
    }));
    expect(matchKey(frames, SHEET).confidence).toBeLessThan(0.25);
  });

  it('refuses a single tone (e.g. a test oscillator): confidence 0', () => {
    const frames: ChromaFrame[] = Array.from({ length: 100 }, (_, i) => ({
      timeMs: i * 100,
      chroma: Array.from({ length: 12 }, (_, pc) => (pc === 9 ? 1 : 0.02)),
    }));
    expect(matchKey(frames, SHEET)).toMatchObject({ confidence: 0, method: 'none' });
  });

  it('needs enough frames', () => {
    expect(matchKey(render(SHEET, 2, { toMs: 1000 }), SHEET)).toMatchObject({ confidence: 0, method: 'none' });
  });

  it('is ambiguous when the chords sound the same under several shifts (augmented chords repeat every 4)', () => {
    const symmetric: TimedChordLine[] = [line(0, 'Caug', 'Caug'), line(4000, 'Caug', 'Caug'), line(8000, 'Caug', 'Caug')];
    const result = matchKey(render(symmetric, 0, { toMs: 12_000, noise: 0.2 }), symmetric);
    expect(result.confidence).toBeLessThan(0.1);
  });

  it('falls back to the histogram when timing is unknown', () => {
    const frames = render(SHEET, 4, { noise: 0.3 });
    const result = matchKey(frames, SHEET, { timed: false });
    expect(result).toMatchObject({ method: 'histogram', bestShift: 4 });
  });

  it('falls back to the histogram when the clip falls outside the chords', () => {
    const frames = render(SHEET, 1).map((f) => ({ ...f, timeMs: f.timeMs + 100_000 }));
    expect(matchKey(frames, SHEET).method).toBe('histogram');
  });
});

describe('matchKeyByHistogram', () => {
  it.each([-4, 0, 3])('finds shift %i over the whole song', (k) => {
    expect(matchKeyByHistogram(render(SHEET, k), SHEET).bestShift).toBe(k);
  });
});

describe('normalizeShift', () => {
  it.each([
    [7, -5],
    [-7, 5],
    [12, 0],
    [6, -6],
    [-6, -6],
    [5, 5],
  ])('%i ??? %i', (n, expected) => {
    expect(normalizeShift(n)).toBe(expected);
  });
});
