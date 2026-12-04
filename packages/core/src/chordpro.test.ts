import { describe, expect, it } from 'vitest';
import {
  chordsOverLyricsToChordPro,
  isChordLine,
  lineText,
  parseChordPro,
  serializeChordPro,
  transposeSong,
} from './chordpro';

describe('parseChordPro', () => {
  it('splits chords and lyrics into segments', () => {
    const { lines } = parseChordPro('[Am]Hello [F]world');
    expect(lines[0]).toEqual({
      type: 'lyrics',
      segments: [
        { chord: 'Am', text: 'Hello ' },
        { chord: 'F', text: 'world' },
      ],
    });
  });

  it('handles leading text, chord mid-word and chord at line end', () => {
    const { lines } = parseChordPro('So [C]wo[G]rld [D]');
    expect(lines[0]).toEqual({
      type: 'lyrics',
      segments: [
        { text: 'So ' },
        { chord: 'C', text: 'wo' },
        { chord: 'G', text: 'rld ' },
        { chord: 'D', text: '' },
      ],
    });
  });

  it('reads meta, comments, sections and empty lines', () => {
    const song = parseChordPro('{title: Song}\n{a: Artist}\n{key: Am}\n{c: Intro}\n\n{soc}\n[C]La\n{eoc}\n{start_of_bridge}');
    expect(song.meta).toEqual({ title: 'Song', artist: 'Artist', key: 'Am' });
    expect(song.lines.map((l) => l.type)).toEqual(['comment', 'empty', 'section', 'lyrics', 'section', 'section']);
    expect(song.lines[2]).toEqual({ type: 'section', name: 'chorus', edge: 'start' });
    expect(song.lines[5]).toEqual({ type: 'section', name: 'bridge', edge: 'start' });
  });

  it('keeps Hebrew text intact', () => {
    const { lines } = parseChordPro('[Am]שורה [F]ראשונה');
    const line = lines[0]!;
    expect(line.type === 'lyrics' && lineText(line.segments)).toBe('שורה ראשונה');
  });

  it('round-trips through serializeChordPro', () => {
    const src = '{title: Song}\n{c: Intro}\n[Am]Hello [F]world\n\n{start_of_chorus}\n[C]La [G]';
    expect(serializeChordPro(parseChordPro(src))).toBe(src);
  });
});

describe('transposeSong', () => {
  it('transposes every chord and keeps the text', () => {
    const song = transposeSong(parseChordPro('[Am]Hello [G/B]world'), { transpose: 2 });
    expect(serializeChordPro(song)).toBe('[Bm]Hello [A/C#]world');
  });
});

describe('isChordLine', () => {
  it.each([
    ['Am   F   C   G', true],
    ['  Am  |  F  | x2', true],
    ['A day in the life', false],
    ['שורה בעברית', false],
    ['', false],
  ] as const)('%j -> %s', (line, expected) => expect(isChordLine(line)).toBe(expected));
});

describe('chordsOverLyricsToChordPro', () => {
  it('places chords by column for English', () => {
    const text = ['Am         F', 'Hello darkness my old'].join('\n');
    expect(chordsOverLyricsToChordPro(text)).toBe('[Am]Hello darkn[F]ess my old');
  });

  it('places chords from the right edge for Hebrew', () => {
    // Visually right-aligned: "Am" sits above the first (rightmost) word, "F" above the last word.
    const text = ['   F        Am', 'שורה ראשונה כאן'].join('\n');
    const result = chordsOverLyricsToChordPro(text);
    expect(result.startsWith('[Am]שורה')).toBe(true);
    expect(result).toContain('[F]');
    expect(result.replace(/\[[^\]]+\]/g, '')).toBe('שורה ראשונה כאן');
  });

  it('keeps chord-only lines and converts section headers', () => {
    const text = ['[Intro]', 'Am F C G', '', 'Chorus:', 'C       G', 'La la la la'].join('\n');
    expect(chordsOverLyricsToChordPro(text)).toBe(
      ['{c: Intro}', '[Am] [F] [C] [G]', '', '{c: Chorus}', '[C]La la la[G] la'].join('\n'),
    );
  });

  it('keeps lyric lines without chords', () => {
    expect(chordsOverLyricsToChordPro('just words')).toBe('just words');
  });
});
