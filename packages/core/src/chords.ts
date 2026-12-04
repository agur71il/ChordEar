const NOTE_INDEX: Record<string, number> = {
  C: 0, 'B#': 0,
  'C#': 1, Db: 1,
  D: 2,
  'D#': 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, 'E#': 5,
  'F#': 6, Gb: 6,
  G: 7,
  'G#': 8, Ab: 8,
  A: 9,
  'A#': 10, Bb: 10,
  B: 11, Cb: 11,
};

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
// The spelling most guitar chord sheets use.
const COMMON = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export type Spelling = 'common' | 'sharps' | 'flats';

const NOTE = '[A-G](?:#|b)?';
const SUFFIX = '(?:maj|min|dim|aug|sus|add|m|M|\\d|b|#|\\+|-|°|ø|\\(|\\))*';
const CHORD_RE = new RegExp(`^(${NOTE})(${SUFFIX})(?:/(${NOTE}))?$`);

export interface Chord {
  root: string;
  suffix: string;
  bass?: string;
}

export function parseChord(text: string): Chord | null {
  const m = CHORD_RE.exec(text.trim());
  if (!m) return null;
  return { root: m[1]!, suffix: m[2]!, ...(m[3] ? { bass: m[3] } : {}) };
}

export function isChord(text: string): boolean {
  return parseChord(text) !== null;
}

function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

export function transposeNote(note: string, semitones: number, spelling: Spelling = 'common'): string {
  const index = NOTE_INDEX[note];
  if (index === undefined) return note;
  const table = spelling === 'sharps' ? SHARPS : spelling === 'flats' ? FLATS : COMMON;
  return table[mod12(index + semitones)]!;
}

/** Transposes a chord symbol; unknown symbols are returned unchanged. */
export function transposeChord(text: string, semitones: number, spelling: Spelling = 'common'): string {
  const chord = parseChord(text);
  if (!chord || mod12(semitones) === 0) return text;
  const root = transposeNote(chord.root, semitones, spelling);
  const bass = chord.bass ? `/${transposeNote(chord.bass, semitones, spelling)}` : '';
  return `${root}${chord.suffix}${bass}`;
}

/** Shapes to play with a capo on the given fret so the song sounds in its written key. */
export function chordForCapo(text: string, capo: number, spelling: Spelling = 'common'): string {
  return transposeChord(text, -capo, spelling);
}

/** Combined key change + capo. */
export function displayChord(
  text: string,
  { transpose = 0, capo = 0, spelling = 'common' as Spelling } = {},
): string {
  return transposeChord(text, transpose - capo, spelling);
}
