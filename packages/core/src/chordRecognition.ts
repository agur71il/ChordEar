import type { TimedChordLine } from './align';
import type { Segment } from './chordpro';
import { chordTemplate, type ChromaFrame } from './keymatch';

/**
 * Chord recognition from audio, for songs no chord site has: each chroma frame is compared with the 24 major / minor
 * triads (plus "no chord"), a Viterbi pass keeps chords from flickering, and short blips are merged away.
 * Simple and free (no model download); good enough for the basic chords of most pop / folk songs.
 */

export interface DetectedChord {
  chord: string;
  startMs: number;
  endMs: number;
  /** 0..1: mean match of the frames with the chord's template. */
  confidence: number;
}

export interface ChordRecognitionOptions {
  /** Chords shorter than this are merged into their neighbours. */
  minDurationMs?: number;
  /** Cost of changing chord between frames (higher = steadier). */
  switchPenalty?: number;
}

/** Guitar-friendly spelling of the 12 roots. */
const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
const NO_CHORD = 'N';
/** "No chord" wins below this match (silence, speech, drums). */
const NO_CHORD_SCORE = 0.55;
/** Frames quieter than this share of the loudest are treated as silence. */
const QUIET = 0.08;
/** Bonus for chords that belong to the song's (estimated) key. */
const KEY_BONUS = 0.04;
const FRAME_MS = 100;

interface State {
  name: string;
  root: number;
  minor: boolean;
  template: Float64Array;
}

const STATES: State[] = ROOTS.flatMap((root, i) =>
  [false, true].map((minor) => {
    const name = `${root}${minor ? 'm' : ''}`;
    const t = chordTemplate(name)!;
    const norm = Math.hypot(...t);
    return { name, root: i, minor, template: t.map((v) => v / norm) as Float64Array };
  }),
);

function unit(chroma: ArrayLike<number>): Float64Array | null {
  const v = Float64Array.from({ length: 12 }, (_, i) => Math.max(0, chroma[i] ?? 0));
  const norm = Math.hypot(...v);
  return norm > 0 ? v.map((x) => x / norm) : null;
}

/** Major key (0..11) whose scale holds most of the energy. */
export function estimateKey(frames: readonly ChromaFrame[]): number {
  const total = new Float64Array(12);
  for (const f of frames) for (let i = 0; i < 12; i++) total[i]! += (f.chroma[i] ?? 0) * (f.weight ?? 1);
  const scale = [0, 2, 4, 5, 7, 9, 11];
  let best = 0;
  let bestScore = -1;
  for (let k = 0; k < 12; k++) {
    const score = scale.reduce((s, d) => s + total[(k + d) % 12]!, 0);
    if (score > bestScore) [best, bestScore] = [k, score];
  }
  return best;
}

/** I, IV, V major and ii, iii, vi minor of a major key. */
function inKey(state: State, key: number): boolean {
  const d = (state.root - key + 12) % 12;
  return state.minor ? d === 2 || d === 4 || d === 9 : d === 0 || d === 5 || d === 7;
}

export function recognizeChords(frames: readonly ChromaFrame[], options: ChordRecognitionOptions = {}): DetectedChord[] {
  const { minDurationMs = 900, switchPenalty = 0.12 } = options;
  const sorted = [...frames].sort((a, b) => a.timeMs - b.timeMs);
  if (sorted.length === 0) return [];
  const loudest = Math.max(...sorted.map((f) => f.weight ?? 1));
  const key = estimateKey(sorted);

  // Emission scores per frame: 24 chords + "no chord" (last).
  const n = STATES.length + 1;
  const scores = sorted.map((f) => {
    const v = unit(f.chroma);
    const quiet = !v || (f.weight ?? 1) < loudest * QUIET;
    return Array.from({ length: n }, (_, s) => {
      if (s === n - 1) return quiet ? 1 : NO_CHORD_SCORE;
      if (quiet) return 0;
      const st = STATES[s]!;
      let dot = 0;
      for (let i = 0; i < 12; i++) dot += v![i]! * st.template[i]!;
      return dot + (inKey(st, key) ? KEY_BONUS : 0);
    });
  });

  // Viterbi with a flat switch penalty; a gap in the frames (between recordings) lets the chord change freely.
  let prev = scores[0]!.slice();
  const back: Int16Array[] = [];
  for (let t = 1; t < scores.length; t++) {
    const gap = sorted[t]!.timeMs - sorted[t - 1]!.timeMs > 3 * FRAME_MS;
    const penalty = gap ? 0 : switchPenalty;
    let bestPrev = 0;
    for (let s = 1; s < n; s++) if (prev[s]! > prev[bestPrev]!) bestPrev = s;
    const ptr = new Int16Array(n);
    const cur = new Array<number>(n);
    for (let s = 0; s < n; s++) {
      const stay = prev[s]!;
      const move = prev[bestPrev]! - penalty;
      ptr[s] = stay >= move ? s : bestPrev;
      cur[s] = Math.max(stay, move) + scores[t]![s]!;
    }
    back.push(ptr);
    prev = cur;
  }
  const path = new Array<number>(scores.length);
  path[scores.length - 1] = prev.indexOf(Math.max(...prev));
  for (let t = scores.length - 1; t > 0; t--) path[t - 1] = back[t - 1]![path[t]!]!;

  // Runs of the same state → chords.
  let runs: (DetectedChord & { sum: number; count: number })[] = [];
  for (let t = 0; t < sorted.length; t++) {
    const name = path[t] === n - 1 ? NO_CHORD : STATES[path[t]!]!.name;
    const time = sorted[t]!.timeMs;
    const last = runs[runs.length - 1];
    if (last && last.chord === name && time - last.endMs <= 3 * FRAME_MS) {
      last.endMs = time + FRAME_MS / 2;
      last.sum += scores[t]![path[t]!]!;
      last.count++;
    } else {
      runs.push({ chord: name, startMs: time - FRAME_MS / 2, endMs: time + FRAME_MS / 2, confidence: 0, sum: scores[t]![path[t]!]!, count: 1 });
    }
  }
  // Merge blips into the previous chord (or the next one at the start).
  runs = runs.filter((r, i) => {
    if (r.endMs - r.startMs >= minDurationMs) return true;
    const before = runs[i - 1];
    if (before && r.startMs - before.endMs <= 3 * FRAME_MS) before.endMs = r.endMs;
    return false;
  });
  const merged: typeof runs = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last.chord === r.chord && r.startMs - last.endMs <= 3 * FRAME_MS) {
      last.endMs = r.endMs;
      last.sum += r.sum;
      last.count += r.count;
    } else merged.push(r);
  }
  return merged
    .filter((r) => r.chord !== NO_CHORD)
    .map(({ chord, startMs, endMs, sum, count }) => ({ chord, startMs, endMs, confidence: Math.min(1, sum / count) }));
}

/** A line's chords are taken from at most this long after it starts (long gaps are instrumental). */
const MAX_LINE_MS = 12_000;

/**
 * Puts detected chords on timed lyric lines: the chord sounding when a line starts goes at its start, later chord
 * changes at the word reached at that moment (time spread evenly over the text). Lines the chords don't cover keep
 * their current segments.
 */
export function attachDetectedChords(lines: readonly TimedChordLine[], chords: readonly DetectedChord[]): TimedChordLine[] {
  return lines.map((line, i) => {
    const start = line.timeMs;
    const end = Math.min(lines[i + 1]?.timeMs ?? start + MAX_LINE_MS, start + MAX_LINE_MS);
    const within = chords.filter((c) => c.endMs > start && c.startMs < end);
    const text = line.text;
    if (within.length === 0 || !text.trim()) return line;

    // Word starts, so chords land on whole words.
    const words = [...text.matchAll(/\S+/g)].map((m) => m.index);
    const placed: { at: number; chord: string }[] = [];
    for (const c of within) {
      const share = Math.max(0, (c.startMs - start) / (end - start));
      const raw = Math.round(share * text.length);
      const at = c.startMs <= start ? 0 : words.reduce((best, w) => (Math.abs(w - raw) < Math.abs(best - raw) ? w : best), words[0] ?? 0);
      const last = placed[placed.length - 1];
      if (last?.chord === c.chord) continue;
      if (last && last.at >= at) last.chord = c.chord;
      else placed.push({ at, chord: c.chord });
    }
    const segments: Segment[] = [];
    if (placed[0]!.at > 0) segments.push({ text: text.slice(0, placed[0]!.at) });
    placed.forEach((p, k) => segments.push({ chord: p.chord, text: text.slice(p.at, placed[k + 1]?.at ?? text.length) }));
    return { ...line, segments, matched: true };
  });
}
