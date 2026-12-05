import { parseChord } from './chords';
import type { TimedChordLine } from './align';

/**
 * Key matching: which transposition of a chord sheet best explains recorded audio.
 *
 * The audio arrives as chroma frames (12 pitch-class energies, index 0 = C). For each shift t (−6..+5) every frame
 * is correlated with the template of the chord the sheet expects at that moment, transposed by t ("timed" match).
 * Without reliable timing, the overall audio chroma is compared with the sheet's chord-tone histogram instead.
 */

export interface ChromaFrame {
  /** Song position of the frame's centre (ms). */
  timeMs: number;
  /** 12 pitch-class energies, C = 0 … B = 11. */
  chroma: ArrayLike<number>;
  /** Relative loudness (e.g. RMS); quiet frames count less. Default 1. */
  weight?: number;
}

export interface TimedChord {
  chord: string;
  startMs: number;
  endMs: number;
}

export interface KeyMatchResult {
  /** Semitones to add to the sheet's chords (−6..+5) so they match the audio. */
  bestShift: number;
  /** 0..1: how clearly the best shift beats the second best (0 = ambiguous / not enough data). */
  confidence: number;
  /** Score per shift, indexed by shift + 6. */
  scores: number[];
  method: 'timed' | 'histogram' | 'none';
  /** Frames that were used. */
  frames: number;
}

export const KEY_SHIFTS = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5] as const;
/** Fewer frames with an expected chord than this (~3 s) → fall back to the histogram. */
export const MIN_TIMED_FRAMES = 30;
/** Below this many usable frames (~2 s) there's nothing to match. */
export const MIN_FRAMES = 20;
/** Average share of the strongest pitch class above which the audio is a single tone, not music. */
const MAX_PEAKINESS = 0.6;
/** Typical best score of real music per method; confidence is measured against at least this. */
const TIMED_FLOOR = 0.3;
const HISTOGRAM_FLOOR = 1;
/** A line's chords spread over at most this long (the rest of a long gap is instrumental / silence). */
const MAX_LINE_MS = 12_000;

const NOTE_INDEX: Record<string, number> = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, F: 5, 'E#': 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
};

const mod12 = (n: number) => ((n % 12) + 12) % 12;
/** Maps any shift to −6..+5. */
export const normalizeShift = (n: number) => mod12(n + 6) - 6;

const W_ROOT = 1;
const W_THIRD = 0.8;
const W_FIFTH = 0.8;
const W_SEVENTH = 0.5;
const W_EXTRA = 0.4;
const W_BASS = 0.8;

/** Chord-tone weights for a chord symbol (root/third/fifth/seventh, extensions, slash bass); null if unknown. */
export function chordTemplate(symbol: string): Float64Array | null {
  const chord = parseChord(symbol);
  if (!chord) return null;
  const root = NOTE_INDEX[chord.root];
  if (root === undefined) return null;
  const s = chord.suffix.replace(/[()]/g, '');
  const t = new Float64Array(12);
  const add = (interval: number, w: number) => {
    t[mod12(root + interval)] = Math.max(t[mod12(root + interval)]!, w);
  };
  const dim = /dim|°|o$/.test(s) || /m7b5|ø/.test(s);
  const aug = /aug|\+/.test(s);
  const minor = !dim && /^(m|min|-)(?!aj)/.test(s);
  const sus2 = /sus2/.test(s);
  const sus4 = /sus(?!2)/.test(s);
  add(0, W_ROOT);
  if (sus2) add(2, W_THIRD);
  else if (sus4) add(5, W_THIRD);
  else add(minor || dim ? 3 : 4, W_THIRD);
  add(dim ? 6 : aug ? 8 : 7, W_FIFTH);
  if (/maj7|M7|maj9|M9|Δ/.test(s)) add(11, W_SEVENTH);
  else if (/dim7|°7/.test(s)) add(9, W_SEVENTH);
  else if (/(?<!add)(7|9|11|13)/.test(s)) add(10, W_SEVENTH);
  if (/6/.test(s) && !/b6/.test(s)) add(9, W_EXTRA);
  if (/9|add2/.test(s)) add(2, W_EXTRA);
  if (chord.bass) {
    const bass = NOTE_INDEX[chord.bass];
    if (bass !== undefined) t[bass] = Math.max(t[bass]!, W_BASS);
  }
  return t;
}

/**
 * When each chord of the sheet sounds: a line lasts until the next line (capped), and its chords split that time in
 * proportion to the text they sit on.
 */
export function chordTimeline(lines: readonly TimedChordLine[], durationMs?: number): TimedChord[] {
  const out: TimedChord[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const chords = line.segments.filter((s) => s.chord && parseChord(s.chord));
    if (chords.length === 0) continue;
    const nextMs = lines[i + 1]?.timeMs ?? durationMs ?? line.timeMs + 4_000;
    const span = Math.max(0, Math.min(nextMs - line.timeMs, MAX_LINE_MS));
    if (span === 0) continue;
    // Each chord covers its segment's text (+1 so chords over empty text still get some time).
    const first = line.segments.findIndex((s) => s.chord && parseChord(s.chord));
    const segs = line.segments.slice(first);
    const lengths = segs.map((s) => s.text.length + 1);
    const total = lengths.reduce((a, b) => a + b, 0);
    let t = line.timeMs;
    let current: TimedChord | null = null;
    segs.forEach((seg, j) => {
      const len = (lengths[j]! / total) * span;
      if (seg.chord && parseChord(seg.chord)) {
        current = { chord: seg.chord, startMs: t, endMs: t + len };
        out.push(current);
      } else if (current) {
        current.endMs = t + len;
      }
      t += len;
    });
  }
  return out;
}

function rotate(template: ArrayLike<number>, shift: number): Float64Array {
  const out = new Float64Array(12);
  for (let i = 0; i < 12; i++) out[mod12(i + shift)] = template[i]!;
  return out;
}

/** Pearson correlation of two 12-vectors (0 if either is flat). */
function correlate(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < 12; i++) {
    ma += a[i]!;
    mb += b[i]!;
  }
  ma /= 12;
  mb /= 12;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

function usable(frames: readonly ChromaFrame[]): ChromaFrame[] {
  return frames.filter((f) => {
    if ((f.weight ?? 1) <= 0) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += f.chroma[i]!;
    return sum > 0 && Number.isFinite(sum);
  });
}

/** Average share of the loudest pitch class (≈1 for a pure tone, ~0.2–0.4 for chords). */
function peakiness(frames: readonly ChromaFrame[]): number {
  let total = 0;
  for (const f of frames) {
    let sum = 0;
    let max = 0;
    for (let i = 0; i < 12; i++) {
      sum += f.chroma[i]!;
      max = Math.max(max, f.chroma[i]!);
    }
    total += max / sum;
  }
  return frames.length ? total / frames.length : 1;
}

/**
 * Confidence = margin of the best over the second-best score, relative to the best score — but never relative to less
 * than `floor`, so tiny (noise-level) scores can't produce a big relative margin.
 */
function result(scores: number[], method: KeyMatchResult['method'], frames: number, floor: number): KeyMatchResult {
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i]! > scores[best]!) best = i;
  const second = Math.max(...scores.filter((_, i) => i !== best));
  const top = scores[best]!;
  const confidence = top > 0 ? Math.max(0, Math.min(1, (top - second) / Math.max(top, floor))) : 0;
  return { bestShift: KEY_SHIFTS[best]!, confidence, scores, method, frames };
}

const none = (frames: number): KeyMatchResult => ({
  bestShift: 0,
  confidence: 0,
  scores: KEY_SHIFTS.map(() => 0),
  method: 'none',
  frames,
});

/** Timing-free match: overall audio chroma vs the sheet's duration-weighted chord-tone histogram. */
export function matchKeyByHistogram(
  frames: readonly ChromaFrame[],
  lines: readonly TimedChordLine[],
  durationMs?: number,
): KeyMatchResult {
  const good = usable(frames);
  if (good.length < MIN_FRAMES || peakiness(good) > MAX_PEAKINESS) return none(good.length);
  const audio = new Float64Array(12);
  for (const f of good) {
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += f.chroma[i]!;
    for (let i = 0; i < 12; i++) audio[i]! += ((f.weight ?? 1) * f.chroma[i]!) / sum;
  }
  const sheet = new Float64Array(12);
  for (const c of chordTimeline(lines, durationMs)) {
    const t = chordTemplate(c.chord)!;
    for (let i = 0; i < 12; i++) sheet[i]! += t[i]! * (c.endMs - c.startMs);
  }
  if (sheet.every((v) => v === 0)) return none(good.length);
  return result(
    KEY_SHIFTS.map((shift) => correlate(audio, rotate(sheet, shift))),
    'histogram',
    good.length,
    HISTOGRAM_FLOOR,
  );
}

export interface MatchKeyOptions {
  /** Line times are real (synced lyrics + recognition offset), so per-frame chords can be used. Default true. */
  timed?: boolean;
  durationMs?: number;
}

/**
 * Best transposition of the sheet for the recorded audio. Uses per-frame chord timing when available and
 * enough frames fall on a chord; otherwise the timing-free histogram.
 */
export function matchKey(
  frames: readonly ChromaFrame[],
  lines: readonly TimedChordLine[],
  { timed = true, durationMs }: MatchKeyOptions = {},
): KeyMatchResult {
  const good = usable(frames);
  if (good.length < MIN_FRAMES || peakiness(good) > MAX_PEAKINESS) return none(good.length);
  if (!timed) return matchKeyByHistogram(good, lines, durationMs);

  const timeline = chordTimeline(lines, durationMs);
  const templates = new Map<string, Float64Array[]>();
  const rotations = (chord: string) => {
    let r = templates.get(chord);
    if (!r) {
      const t = chordTemplate(chord)!;
      r = KEY_SHIFTS.map((shift) => rotate(t, shift));
      templates.set(chord, r);
    }
    return r;
  };
  const scores = KEY_SHIFTS.map(() => 0);
  let weightSum = 0;
  let used = 0;
  let k = 0;
  const sorted = [...good].sort((a, b) => a.timeMs - b.timeMs);
  for (const f of sorted) {
    while (k < timeline.length && timeline[k]!.endMs <= f.timeMs) k++;
    const c = timeline[k];
    if (!c || c.startMs > f.timeMs) continue;
    const w = f.weight ?? 1;
    rotations(c.chord).forEach((t, i) => {
      scores[i]! += w * correlate(f.chroma, t);
    });
    weightSum += w;
    used++;
  }
  if (used < MIN_TIMED_FRAMES || weightSum === 0) return matchKeyByHistogram(good, lines, durationMs);
  return result(
    scores.map((s) => s / weightSum),
    'timed',
    used,
    TIMED_FLOOR,
  );
}
