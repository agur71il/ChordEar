import { describe, expect, it } from 'vitest';
import { alignChordsToLyrics, similarity } from './align';
import { parseChordPro } from './chordpro';

describe('similarity', () => {
  it('is 1 for equal text ignoring case/punctuation and 0 for empty', () => {
    expect(similarity('Hello, World!', 'hello world')).toBe(1);
    expect(similarity('', 'x')).toBe(0);
  });

  it('is high for small differences and low for different lines', () => {
    expect(similarity('Hello darkness my old friend', 'Hello darkness, my old friends')).toBeGreaterThan(0.8);
    expect(similarity('Hello darkness my old friend', 'Something totally different')).toBeLessThan(0.3);
  });

  it('works for Hebrew with and without niqqud', () => {
    expect(similarity('שָׁלוֹם עוֹלָם', 'שלום עולם')).toBe(1);
  });
});

describe('alignChordsToLyrics', () => {
  const sheet = parseChordPro(
    ['{c: Intro}', '[Am] [F]', '[Am]First line of the [F]verse', '[C]Second line [G]here', '', '{soc}', '[F]This is the [C]chorus line', '{eoc}'].join('\n'),
  );

  it('attaches chords in order, including small text differences', () => {
    const result = alignChordsToLyrics(
      [
        { timeMs: 1000, text: 'First line of the verse' },
        { timeMs: 2000, text: 'Second line here!' },
      ],
      sheet,
    );
    expect(result.map((r) => r.matched)).toEqual([true, true]);
    expect(result[0]!.segments[0]).toEqual({ chord: 'Am', text: 'First line of the ' });
    expect(result[1]!.segments.map((s) => s.chord)).toEqual(['C', 'G']);
    expect(result[1]!.text).toBe('Second line here!');
  });

  it('reuses a chorus written once in the sheet for repeated LRC lines', () => {
    const result = alignChordsToLyrics(
      [
        { timeMs: 1000, text: 'First line of the verse' },
        { timeMs: 2000, text: 'This is the chorus line' },
        { timeMs: 3000, text: 'Second line here' },
        { timeMs: 4000, text: 'This is the chorus line' },
      ],
      sheet,
    );
    expect(result.every((r) => r.matched)).toBe(true);
    expect(result[3]!.segments[0]!.chord).toBe('F');
  });

  it('falls back to plain text for unknown and empty lines', () => {
    const result = alignChordsToLyrics(
      [
        { timeMs: 0, text: '' },
        { timeMs: 1000, text: 'A line that is not in the sheet at all' },
      ],
      sheet,
    );
    expect(result.map((r) => r.matched)).toEqual([false, false]);
    expect(result[1]!.segments).toEqual([{ text: 'A line that is not in the sheet at all' }]);
  });

  it('aligns Hebrew lines', () => {
    const he = parseChordPro('[Am]שורה ראשונה [F]בשיר\n[C]שורה שנייה [G]בשיר');
    const result = alignChordsToLyrics(
      [
        { timeMs: 0, text: 'שורה ראשונה בשיר' },
        { timeMs: 1000, text: 'שורה שנייה בשיר' },
      ],
      he,
    );
    expect(result.map((r) => r.segments[0]!.chord)).toEqual(['Am', 'C']);
  });

  const lineOf = (r: { segments: { chord?: string; text: string }[] }) =>
    r.segments.map((s) => (s.chord ? `[${s.chord}]` : '') + s.text).join('');

  it('splits a sheet line that holds two LRC lines, keeping chords and not repeating words', () => {
    const result = alignChordsToLyrics(
      [
        { timeMs: 1000, text: 'Speaking words of wisdom' },
        { timeMs: 2000, text: 'Let it be' },
        { timeMs: 3000, text: 'And in my hour of darkness' },
      ],
      parseChordPro('[C]Speaking words of [G]wisdom, let it [F]be [C/E]\nAnd [C]in my hour of d[G]arkness'),
    );
    expect(result.map(lineOf)).toEqual(['[C]Speaking words of [G]wisdom, ', 'let it [F]be [C/E]', 'And [C]in my hour of d[G]arkness']);
    expect(result.every((r) => r.matched)).toBe(true);
  });

  it('joins sheet lines for one LRC line and inserts sheet lines the LRC lacks', () => {
    const result = alignChordsToLyrics(
      [
        { timeMs: 0, text: 'כשאלוהים אמר בפעם הראשונה יהי אור' },
        { timeMs: 3000, text: 'אבל הם כבר היו לרוב' },
      ],
      parseChordPro(
        ['קאפו על סריג 2', '[Em]כשאלוהים אמר [B7]בפעם הראשונה', '[Em]יהי אור', '[Am] (x2)', '[Gdim7]האלוהים ה[F#7]טוב', 'מעבר, כמו פתיחה:', '[Bm]אבל הם כבר הי[G]ו לרוב'].join('\n'),
      ),
    );
    expect(result.map(lineOf)).toEqual(['[Em]כשאלוהים אמר [B7]בפעם הראשונה [Em]יהי אור', '[Gdim7]האלוהים ה[F#7]טוב', '[Bm]אבל הם כבר הי[G]ו לרוב']);
    expect(result.map((r) => r.timeMs)).toEqual([0, 1500, 3000]);
  });
});
