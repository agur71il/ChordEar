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

function bigrams(text: string): Map<string, number> {
  const s = normalizeText(text).replace(/\s/g, '');
  const map = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    map.set(g, (map.get(g) ?? 0) + 1);
  }
  return map;
}

/** Sørensen–Dice similarity on character bigrams (0..1); language-agnostic. */
export function similarity(a: string, b: string): number {
  const na = normalizeText(a).replace(/\s/g, '');
  const nb = normalizeText(b).replace(/\s/g, '');
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  let total = 0;
  for (const [g, n] of ga) {
    overlap += Math.min(n, gb.get(g) ?? 0);
    total += n;
  }
  for (const n of gb.values()) total += n;
  return total === 0 ? 0 : (2 * overlap) / total;
}

/**
 * Attaches chords from a chord sheet to timed LRC lines.
 * Pass 1: monotonic alignment (sequence DP) keeps verse order.
 * Pass 2: unmatched lines (e.g. repeated choruses written once in the sheet)
 * take the most similar sheet line anywhere.
 */
export function alignChordsToLyrics(lrc: readonly LyricLine[], song: ChordProSong): TimedChordLine[] {
  const sheet = song.lines
    .filter((l): l is Extract<typeof l, { type: 'lyrics' }> => l.type === 'lyrics')
    .map((l) => ({ segments: l.segments, text: lineText(l.segments) }))
    .filter((l) => normalizeText(l.text).length > 0);

  const n = lrc.length;
  const m = sheet.length;
  const sim: number[][] = lrc.map((l) => sheet.map((s) => similarity(l.text, s.text)));

  const score: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = sim[i - 1]![j - 1]!;
      const diag = s >= MATCH_THRESHOLD ? score[i - 1]![j - 1]! + s : -Infinity;
      score[i]![j] = Math.max(score[i - 1]![j]!, score[i]![j - 1]!, diag);
    }
  }

  const match = new Array<number>(n).fill(-1);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const s = sim[i - 1]![j - 1]!;
    if (s >= MATCH_THRESHOLD && score[i]![j] === score[i - 1]![j - 1]! + s) {
      match[i - 1] = j - 1;
      i--;
      j--;
    } else if (score[i - 1]![j]! >= score[i]![j - 1]!) {
      i--;
    } else {
      j--;
    }
  }

  for (let i = 0; i < n; i++) {
    if (match[i] !== -1) continue;
    let best = -1;
    let bestSim = MATCH_THRESHOLD;
    sim[i]!.forEach((s, j) => {
      if (s >= bestSim) {
        bestSim = s;
        best = j;
      }
    });
    match[i] = best;
  }

  return lrc.map((line, i) => {
    const j = match[i]!;
    return j >= 0
      ? { timeMs: line.timeMs, text: line.text, segments: sheet[j]!.segments, matched: true }
      : { timeMs: line.timeMs, text: line.text, segments: [{ text: line.text }], matched: false };
  });
}
