export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface ParsedLrc {
  lines: LyricLine[];
  meta: Record<string, string>;
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG = /^\[([a-z#]+):(.*)\]$/i;

function fractionToMs(fraction: string | undefined): number {
  if (!fraction) return 0;
  // ".5" = 500ms, ".05" = 50ms, ".005" = 5ms
  return Math.round(Number(`0.${fraction}`) * 1000);
}

/**
 * Parses LRC lyrics. Supports multiple time tags per line, metadata tags,
 * and the [offset:±ms] tag (positive offset shows lyrics earlier).
 */
export function parseLrc(source: string): ParsedLrc {
  const meta: Record<string, string> = {};
  const lines: LyricLine[] = [];

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const times: number[] = [];
    let lastIndex = 0;
    TIME_TAG.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG.exec(line)) && match.index === lastIndex) {
      const [, min, sec, frac] = match;
      times.push(Number(min) * 60_000 + Number(sec) * 1000 + fractionToMs(frac));
      lastIndex = TIME_TAG.lastIndex;
    }

    if (times.length === 0) {
      const metaMatch = META_TAG.exec(line);
      if (metaMatch) meta[metaMatch[1]!.toLowerCase()] = metaMatch[2]!.trim();
      continue;
    }

    const text = line.slice(lastIndex).trim();
    for (const timeMs of times) lines.push({ timeMs, text });
  }

  const offset = Number(meta.offset ?? 0) || 0;
  return {
    meta,
    lines: lines
      .map((l) => ({ ...l, timeMs: Math.max(0, l.timeMs - offset) }))
      .sort((a, b) => a.timeMs - b.timeMs),
  };
}

/** Evenly spaced timings for lyrics without timestamps (auto-scroll fallback). */
export function estimateLineTimes(
  texts: string[],
  durationMs: number,
  introMs = 0,
): LyricLine[] {
  if (texts.length === 0) return [];
  const step = Math.max(0, durationMs - introMs) / texts.length;
  return texts.map((text, i) => ({ timeMs: Math.round(introMs + i * step), text }));
}
