import { describe, expect, it } from 'vitest';
import { chordForCapo, displayChord, isChord, parseChord, transposeChord } from './chords';

describe('parseChord / isChord', () => {
  it.each(['A', 'Am', 'F#m7b5', 'Bb', 'Cmaj7', 'Dsus4', 'G/B', 'Ebm/Gb', 'Aadd9', 'C(add9)', 'E7#9', 'Bdim', 'Caug', 'C+'])(
    'accepts %s',
    (c) => expect(isChord(c)).toBe(true),
  );

  it.each(['', 'H', 'Am F', 'day', 'Hello', 'אם', 'Amx', 'G/'])('rejects %j', (c) =>
    expect(isChord(c)).toBe(false),
  );

  it('splits root, suffix and bass', () => {
    expect(parseChord('F#m7b5')).toEqual({ root: 'F#', suffix: 'm7b5' });
    expect(parseChord('G/B')).toEqual({ root: 'G', suffix: '', bass: 'B' });
  });
});

describe('transposeChord', () => {
  it.each([
    ['Am', 2, 'Bm'],
    ['Am', 1, 'Bbm'],
    ['C', -1, 'B'],
    ['C', 11, 'B'],
    ['C', 12, 'C'],
    ['C', -13, 'B'],
    ['E', 1, 'F'],
    ['F#m7b5', 2, 'Abm7b5'],
    ['G/B', 2, 'A/C#'],
    ['Bb', 1, 'B'],
    ['A#', 0, 'A#'],
  ] as const)('%s %+d -> %s', (chord, n, expected) => {
    expect(transposeChord(chord, n)).toBe(expected);
  });

  it('honours sharps/flats spelling', () => {
    expect(transposeChord('A', 1, 'sharps')).toBe('A#');
    expect(transposeChord('A', 1, 'flats')).toBe('Bb');
    expect(transposeChord('C', 1, 'flats')).toBe('Db');
  });

  it('leaves non-chords untouched', () => {
    expect(transposeChord('N.C.', 3)).toBe('N.C.');
  });
});

describe('capo', () => {
  it('capo 2 turns a written A into a G shape', () => {
    expect(chordForCapo('A', 2)).toBe('G');
    expect(chordForCapo('F#m', 2)).toBe('Em');
  });

  it('combines transpose and capo', () => {
    expect(displayChord('Am', { transpose: 2, capo: 2 })).toBe('Am');
    expect(displayChord('Am', { transpose: 3, capo: 1 })).toBe('Bm');
  });
});
