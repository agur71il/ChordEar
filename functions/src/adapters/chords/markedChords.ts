import { isChord, type SongQuery } from '@chordear/core';
import { artistMatches, isMedley, nameSimilarity } from './match';

/**
 * Shared helpers for chord sites whose sheets mark chords explicitly
 * (Ultimate Guitar's `[ch]Am[/ch]`, HTML chord spans converted to the same markers).
 */

const CHORD_MARKER = /\[ch\]([\s\S]*?)\[\/ch\]/g;
const LEFTOVER_ON_CHORD_LINE = /^[\s|/\\\-x\d().:*%]*$/i;
const TAB_STAFF = /^\s*[A-Ga-g][#b]?\s*\|[-\d|hpbrsx/\\~^.()*\s]*$/;
/** Section label before a colon: "Chorus", "1st verse", "Pre-chorus". */
const LABEL = String.raw`[A-Za-z\d][\w -]{0,20}`;
const LABEL_LINE = new RegExp(String.raw`^\s*(${LABEL}):\s*$`);
const LABEL_BEFORE_CHORD = new RegExp(String.raw`^\s*(?:\[([^\]]+)\]|(${LABEL}):)\s*(?=\[ch\])`);
/** Chord-diagram legends such as "Em7  0-2-2-0-3-3" or "G 320003". */
const FINGERING = /^\s*\S+\s+(?:[x\d]{1,2}[-\s]?){6}\s*$/i;

interface PlacedChord {
  chord: string;
  column: number;
}

interface MarkedLine {
  text: string;
  chords: PlacedChord[];
  /** True when the line holds nothing but chords (and bar/repeat marks). */
  chordsOnly: boolean;
}

function parseMarkedLine(line: string): MarkedLine {
  const chords: PlacedChord[] = [];
  let text = '';
  let rest = '';
  let last = 0;
  for (const m of line.matchAll(CHORD_MARKER)) {
    const between = line.slice(last, m.index);
    text += between;
    rest += between;
    const name = m[1]!.trim();
    if (name) chords.push({ chord: name, column: text.length });
    text += m[1]!;
    last = m.index + m[0].length;
  }
  text += line.slice(last);
  rest += line.slice(last);
  return { text, chords, chordsOnly: chords.length > 0 && LEFTOVER_ON_CHORD_LINE.test(rest) };
}

function insertChords(lyric: string, chords: PlacedChord[]): string {
  const indent = lyric.length - lyric.trimStart().length;
  let result = lyric.trim();
  const inserts = chords.map(({ chord, column }) => ({ chord, index: Math.max(0, column - indent) }));
  for (const { chord, index } of [...inserts].sort((a, b) => b.index - a.index)) {
    if (index > result.length) result = result.padEnd(index);
    result = `${result.slice(0, index)}[${chord}]${result.slice(index)}`;
  }
  return result;
}

/** Replaces every chord in a mixed text/chord line by an inline ChordPro chord. */
function inlineChords(line: MarkedLine): string {
  let result = line.text;
  for (const { chord, column } of [...line.chords].sort((a, b) => b.column - a.column)) {
    const end = result.indexOf(chord, column) === column ? column + chord.length : column;
    result = `${result.slice(0, column)}[${chord}]${result.slice(end)}`;
  }
  return result.trim();
}

/**
 * Converts a chord sheet with explicit `[ch]X[/ch]` chord markers (chords-over-lyrics layout)
 * into ChordPro. `[tab]` wrappers are dropped and `[Verse 1]`-style headers become `{c: Verse 1}`.
 */
export function markedChordsToChordPro(content: string): string {
  const lines = content
    .replace(/\[\/?tab\]/g, '')
    .replace(/\t/g, '    ')
    .split(/\r?\n/)
    .map((l) => l.trimEnd());
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (!line.trim()) {
      out.push('');
      continue;
    }
    if (TAB_STAFF.test(line) || FINGERING.test(line)) continue;

    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line) ?? LABEL_LINE.exec(line);
    if (header && !line.includes('[ch]') && !isChord(header[1]!.trim())) {
      out.push(`{c: ${header[1]!.trim()}}`);
      continue;
    }

    // "[Intro] [ch]G[/ch] [ch]D[/ch]" or "Intro: [ch]G[/ch]": label as a comment, then the chords.
    const labelled = LABEL_BEFORE_CHORD.exec(line);
    const label = (labelled?.[1] ?? labelled?.[2])?.trim();
    if (labelled && label && label !== 'ch' && !isChord(label)) {
      out.push(`{c: ${label}}`);
      line = line.slice(labelled[0].length);
    }

    const marked = parseMarkedLine(line);
    if (marked.chords.length === 0) {
      out.push(line);
      continue;
    }
    if (!marked.chordsOnly) {
      out.push(inlineChords(marked));
      continue;
    }

    const next = lines[i + 1];
    const nextIsLyric =
      next !== undefined &&
      next.trim() !== '' &&
      !next.includes('[ch]') &&
      !/^\s*\[[^\]]+\]\s*$/.test(next) &&
      !LABEL_LINE.test(next) &&
      !TAB_STAFF.test(next);
    if (nextIsLyric) {
      out.push(insertChords(next, marked.chords));
      i++;
    } else {
      out.push(marked.chords.map((c) => `[${c.chord}]`).join(' '));
    }
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export interface Candidate<T> {
  item: T;
  title: string;
  artist: string;
  /** Higher is better (votes, hits, …); breaks ties between equally well-matching versions. */
  popularity: number;
}

const MIN_TITLE_SIMILARITY = 0.5;
const MATCH_TOLERANCE = 0.05;

/**
 * Picks the version that best matches the query by title/artist similarity
 * (title similarity < 0.5 or a mismatching same-script artist is rejected); among near-equal matches, the most popular wins.
 */
export function pickBestCandidate<T>(candidates: Candidate<T>[], query: SongQuery): T | null {
  const scored = candidates
    .map((c) => ({ c, titleSim: nameSimilarity(c.title, query.title), artistSim: nameSimilarity(c.artist, query.artist) }))
    .filter((s) => s.titleSim >= MIN_TITLE_SIMILARITY && artistMatches(s.c.artist, query.artist) && !isMedley(s.c.title, s.c.artist, query.title))
    .map((s) => ({ ...s, score: s.titleSim * 2 + s.artistSim }));
  if (scored.length === 0) return null;
  const top = Math.max(...scored.map((s) => s.score));
  const best = scored
    .filter((s) => s.score >= top - MATCH_TOLERANCE)
    .sort((a, b) => b.c.popularity - a.c.popularity)[0];
  return best?.c.item ?? null;
}
