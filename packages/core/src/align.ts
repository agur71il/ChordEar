import { lineText, type ChordProSong, type Segment } from './chordpro';
import type { LyricLine } from './lrc';
import { normalizeText } from './text';

export interface TimedChordLine {
  timeMs: number;
  text: string;
  segments: Segment[];
  /** True when chords were found for this line in the chord sheet. */
  matched: boolean;
}

const MATCH_THRESHOLD = 0.6;

interface Prepared {
  flat: string;
  grams: Map<string, number>;
  total: number;
}

const prepCache = new Map<string, Prepared>();

function prepare(text: string): Prepared {
  let p = prepCache.get(text);
  if (p) return p;
  const flat = normalizeText(text).replace(/\s/g, '');
  const grams = new Map<string, number>();
  for (let i = 0; i < flat.length - 1; i++) {
    const g = flat.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  p = { flat, grams, total: Math.max(0, flat.length - 1) };
  if (prepCache.size > 5000) prepCache.clear();
  prepCache.set(text, p);
  return p;
}

/** Sørensen–Dice similarity on character bigrams (0..1); language-agnostic. */
export function similarity(a: string, b: string): number {
  const pa = prepare(a);
  const pb = prepare(b);
  if (!pa.flat || !pb.flat) return 0;
  if (pa.flat === pb.flat) return 1;
  const total = pa.total + pb.total;
  if (total === 0) return 0;
  let overlap = 0;
  for (const [g, n] of pa.grams) overlap += Math.min(n, pb.grams.get(g) ?? 0);
  return (2 * overlap) / total;
}

interface SheetLine {
  segments: Segment[];
  text: string;
}

/** Most sheet lines hold one LRC line, but some hold two (or one LRC line spans up to this many sheet lines). */
const MAX_MERGE = 3;
/** Each part of a split sheet line must match an LRC line at least this well. */
const SPLIT_THRESHOLD = 0.75;
/** Sheet lines missing from the LRC are inserted only into gaps up to this size. */
const MAX_GAP_INSERT = 4;

/** Performance notes and labels, e.g. "(x3, very short)", "Chorus:", "מעבר, כמו פתיחה:". */
function isNote(text: string): boolean {
  const t = text.trim();
  if (t.endsWith(':')) return true;
  return normalizeText(t.replace(/\([^)]*\)/g, ' ').replace(/\bx\s?\d+\b/gi, ' ')).length === 0;
}

function sliceSegments(segments: Segment[], from: number, to: number): Segment[] {
  const out: Segment[] = [];
  let pos = 0;
  for (const seg of segments) {
    const start = pos;
    const end = pos + seg.text.length;
    pos = end;
    // A chord at `from` belongs to this part; one at `to` starts the next part.
    if (start >= to || (start < from && end <= from)) continue;
    const text = seg.text.slice(Math.max(0, from - start), to - start);
    if (start >= from && seg.chord !== undefined) out.push({ chord: seg.chord, text });
    else if (text) out.push({ text });
  }
  return out;
}

function joinLines(lines: readonly SheetLine[]): SheetLine {
  const segments: Segment[] = [];
  lines.forEach((line, k) => {
    if (k > 0 && segments.length > 0 && !/\s$/.test(segments[segments.length - 1]!.text)) {
      segments.push({ text: ' ' });
    }
    segments.push(...line.segments.map((s) => ({ ...s })));
  });
  return { segments, text: lineText(segments) };
}

function bestSimilarity(text: string, lrc: readonly LyricLine[]): number {
  let best = 0;
  for (const l of lrc) best = Math.max(best, similarity(text, l.text));
  return best;
}

/**
 * Splits a sheet line that holds several LRC lines ("Speaking words of wisdom, let it be")
 * at the word boundary where each part matches an LRC line clearly better than the whole.
 */
function splitByLrc(line: SheetLine, lrc: readonly LyricLine[], depth = 0): SheetLine[] {
  if (depth > 2) return [line];
  const whole = bestSimilarity(line.text, lrc);
  if (whole >= 0.95) return [line];
  let best: { at: number; score: number } | null = null;
  const boundary = /\s+(?=\S)/g;
  let m: RegExpExecArray | null;
  while ((m = boundary.exec(line.text))) {
    const at = m.index + m[0].length;
    const left = line.text.slice(0, at);
    const right = line.text.slice(at);
    if (normalizeText(left).replace(/\s/g, '').length < 4 || normalizeText(right).replace(/\s/g, '').length < 4) continue;
    const ls = bestSimilarity(left, lrc);
    const rs = bestSimilarity(right, lrc);
    if (ls < SPLIT_THRESHOLD || rs < SPLIT_THRESHOLD || Math.min(ls, rs) <= whole) continue;
    const score = ls * left.length + rs * right.length;
    if (!best || score > best.score) best = { at, score };
  }
  if (!best) return [line];
  const parts = [sliceSegments(line.segments, 0, best.at), sliceSegments(line.segments, best.at, Infinity)].map(
    (segments) => ({ segments, text: lineText(segments) }),
  );
  return parts.flatMap((p) => splitByLrc(p, lrc, depth + 1));
}

/**
 * Attaches chords from a chord sheet to timed LRC lines.
 * - Sheet lines that hold several LRC lines are split first, so no line repeats its neighbour's words.
 * - Pass 1: monotonic alignment (sequence DP) keeps verse order; one LRC line may take up to
 *   {@link MAX_MERGE} consecutive sheet lines when the sheet breaks it differently.
 * - Pass 2: unmatched lines (e.g. repeated choruses written once in the sheet)
 *   take the most similar sheet line(s) anywhere.
 * - Sheet lines with chords that the LRC lacks are inserted between their matched neighbours.
 */
export function alignChordsToLyrics(lrc: readonly LyricLine[], song: ChordProSong): TimedChordLine[] {
  const sheet: SheetLine[] = song.lines
    .filter((l): l is Extract<typeof l, { type: 'lyrics' }> => l.type === 'lyrics')
    .map((l) => ({ segments: l.segments, text: lineText(l.segments) }))
    .filter((l) => normalizeText(l.text).length > 0 && !isNote(l.text))
    .flatMap((l) => splitByLrc(l, lrc));

  const n = lrc.length;
  const m = sheet.length;
  // sim[k-1][i][j]: LRC line i vs sheet lines j-k+1..j joined.
  const joined: SheetLine[][] = [];
  const sim: number[][][] = [];
  for (let k = 1; k <= MAX_MERGE; k++) {
    const row: SheetLine[] = sheet.map((_, j) => (j + 1 >= k ? joinLines(sheet.slice(j + 1 - k, j + 1)) : { segments: [], text: '' }));
    joined.push(row);
    sim.push(lrc.map((l) => row.map((s) => (s.text ? similarity(l.text, s.text) : 0))));
  }
  const simAt = (k: number, i: number, j: number) => sim[k - 1]![i]![j]!;

  const score: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let best = Math.max(score[i - 1]![j]!, score[i]![j - 1]!);
      for (let k = 1; k <= Math.min(MAX_MERGE, j); k++) {
        const s = simAt(k, i - 1, j - 1);
        if (s >= MATCH_THRESHOLD) best = Math.max(best, score[i - 1]![j - k]! + s);
      }
      score[i]![j] = best;
    }
  }

  // match[i] = [first, last] sheet line indices, or null.
  const match: ([number, number] | null)[] = new Array(n).fill(null);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    let took = 0;
    for (let k = 1; k <= Math.min(MAX_MERGE, j); k++) {
      const s = simAt(k, i - 1, j - 1);
      if (s >= MATCH_THRESHOLD && score[i]![j] === score[i - 1]![j - k]! + s) {
        took = k;
        break;
      }
    }
    if (took) {
      match[i - 1] = [j - took, j - 1];
      i--;
      j -= took;
    } else if (score[i - 1]![j]! >= score[i]![j - 1]!) {
      i--;
    } else {
      j--;
    }
  }
  const monotonic = match.slice();

  for (let i = 0; i < n; i++) {
    if (match[i]) continue;
    let bestSim = MATCH_THRESHOLD;
    for (let k = 1; k <= MAX_MERGE; k++) {
      for (let j = k - 1; j < m; j++) {
        const s = simAt(k, i, j);
        if (s > bestSim || (s === bestSim && !match[i])) {
          bestSim = s;
          match[i] = [j - k + 1, j];
        }
      }
    }
  }

  const out: TimedChordLine[] = [];
  lrc.forEach((line, i) => {
    const range = match[i];
    out.push(
      range
        ? { timeMs: line.timeMs, text: line.text, segments: joined[range[1] - range[0]]![range[1]]!.segments, matched: true }
        : { timeMs: line.timeMs, text: line.text, segments: [{ text: line.text }], matched: false },
    );
    const here = monotonic[i];
    const next = monotonic[i + 1];
    if (!here || !next) return;
    const gap = sheet.slice(here[1] + 1, next[0]);
    if (gap.length === 0 || gap.length > MAX_GAP_INSERT || !gap.every((g) => g.segments.some((s) => s.chord))) return;
    const span = lrc[i + 1]!.timeMs - line.timeMs;
    gap.forEach((g, k) => {
      out.push({
        timeMs: Math.round(line.timeMs + (span * (k + 1)) / (gap.length + 1)),
        text: g.text,
        segments: g.segments,
        matched: true,
      });
    });
  });
  return out;
}
