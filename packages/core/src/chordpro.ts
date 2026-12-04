import { displayChord, isChord, type Spelling } from './chords';
import { containsHebrew } from './text';

export interface Segment {
  chord?: string;
  text: string;
}

export type SongLine =
  | { type: 'lyrics'; segments: Segment[] }
  | { type: 'comment'; text: string }
  | { type: 'section'; name: string; edge: 'start' | 'end' }
  | { type: 'empty' };

export interface ChordProSong {
  meta: Record<string, string>;
  lines: SongLine[];
}

const META_ALIASES: Record<string, string> = { t: 'title', st: 'subtitle', a: 'artist' };
const SECTION_DIRECTIVE = /^(start|end)_of_(\w+)$/;
const SECTION_SHORT: Record<string, [string, 'start' | 'end']> = {
  soc: ['chorus', 'start'], eoc: ['chorus', 'end'],
  sov: ['verse', 'start'], eov: ['verse', 'end'],
  sob: ['bridge', 'start'], eob: ['bridge', 'end'],
};

function parseSegments(line: string): Segment[] {
  const segments: Segment[] = [];
  const re = /\[([^\]]*)\]/g;
  let last = 0;
  let pendingChord: string | undefined;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const text = line.slice(last, m.index);
    if (pendingChord !== undefined || text) {
      segments.push(pendingChord !== undefined ? { chord: pendingChord, text } : { text });
    }
    pendingChord = m[1]!.trim();
    last = re.lastIndex;
  }
  const tail = line.slice(last);
  if (pendingChord !== undefined || tail) {
    segments.push(pendingChord !== undefined ? { chord: pendingChord, text: tail } : { text: tail });
  }
  return segments;
}

export function parseChordPro(source: string): ChordProSong {
  const meta: Record<string, string> = {};
  const lines: SongLine[] = [];

  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const directive = /^\{\s*([\w-]+)\s*(?::\s*(.*?))?\s*\}$/.exec(line.trim());

    if (directive) {
      const name = directive[1]!.toLowerCase();
      const value = directive[2] ?? '';
      const section = SECTION_DIRECTIVE.exec(name);
      const short = SECTION_SHORT[name];
      if (name === 'c' || name === 'comment' || name === 'ci') {
        lines.push({ type: 'comment', text: value });
      } else if (section) {
        lines.push({ type: 'section', name: section[2]!, edge: section[1] as 'start' | 'end' });
      } else if (short) {
        lines.push({ type: 'section', name: short[0], edge: short[1] });
      } else {
        meta[META_ALIASES[name] ?? name] = value;
      }
      continue;
    }

    if (!line.trim()) {
      lines.push({ type: 'empty' });
      continue;
    }
    lines.push({ type: 'lyrics', segments: parseSegments(line) });
  }

  return { meta, lines };
}

export function lineText(segments: Segment[]): string {
  return segments.map((s) => s.text).join('');
}

export function serializeChordPro(song: ChordProSong): string {
  const out: string[] = [];
  for (const [key, value] of Object.entries(song.meta)) out.push(`{${key}: ${value}}`);
  for (const line of song.lines) {
    switch (line.type) {
      case 'empty':
        out.push('');
        break;
      case 'comment':
        out.push(`{c: ${line.text}}`);
        break;
      case 'section':
        out.push(`{${line.edge}_of_${line.name}}`);
        break;
      case 'lyrics':
        out.push(line.segments.map((s) => (s.chord !== undefined ? `[${s.chord}]` : '') + s.text).join(''));
        break;
    }
  }
  return out.join('\n');
}

export function transposeSong(
  song: ChordProSong,
  options: { transpose?: number; capo?: number; spelling?: Spelling },
): ChordProSong {
  return {
    meta: song.meta,
    lines: song.lines.map((line) =>
      line.type !== 'lyrics'
        ? line
        : {
            type: 'lyrics',
            segments: line.segments.map((s) =>
              s.chord !== undefined ? { ...s, chord: displayChord(s.chord, options) } : s,
            ),
          },
    ),
  };
}

/** True if every whitespace-separated token is a chord (or a bar/repeat marker). */
export function isChordLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter((t) => t && !/^[|/x\d()-]+$/i.test(t));
  return tokens.length > 0 && tokens.every(isChord);
}

interface PlacedChord {
  chord: string;
  column: number;
}

function chordsWithColumns(line: string): PlacedChord[] {
  const placed: PlacedChord[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (isChord(m[0])) placed.push({ chord: m[0], column: m.index });
  }
  return placed;
}

function insertChords(lyric: string, chordLine: string, rtl: boolean): string {
  const chords = chordsWithColumns(chordLine);
  const width = chordLine.trimEnd().length;
  const inserts = chords.map(({ chord, column }) => {
    // In RTL text the chord row is right-aligned, so count columns from the right edge.
    const index = rtl ? width - column - chord.length : column;
    return { chord, index: Math.max(0, Math.min(lyric.length, index)) };
  });
  inserts.sort((a, b) => b.index - a.index);
  let result = lyric;
  for (const { chord, index } of inserts) {
    result = `${result.slice(0, index)}[${chord}]${result.slice(index)}`;
  }
  return result;
}

/**
 * Converts the common "chord line above lyric line" plain-text format into ChordPro.
 * Section headers like "[Chorus]" or "פזמון:" become comments.
 */
export function chordsOverLyricsToChordPro(text: string): string {
  const lines = text.replace(/\t/g, '    ').split(/\r?\n/).map((l) => l.trimEnd());
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1];

    if (!line.trim()) {
      out.push('');
      continue;
    }

    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line) ?? /^\s*([^\s:][^:]{0,20}):\s*$/.exec(line);
    if (header && !isChord(header[1]!)) {
      out.push(`{c: ${header[1]!.trim()}}`);
      continue;
    }

    if (isChordLine(line)) {
      if (next !== undefined && next.trim() && !isChordLine(next)) {
        const rtl = containsHebrew(next);
        out.push(insertChords(rtl ? next.trim() : next, line, rtl));
        i++;
      } else {
        out.push(chordsWithColumns(line).map((c) => `[${c.chord}]`).join(' '));
      }
      continue;
    }

    out.push(line);
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
