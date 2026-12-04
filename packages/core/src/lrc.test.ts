import { describe, expect, it } from 'vitest';
import { estimateLineTimes, parseLrc } from './lrc';

describe('parseLrc', () => {
  it('parses standard lines with centiseconds and milliseconds', () => {
    const { lines } = parseLrc('[00:01.50]First\n[01:02.123]Second\n[00:03]Third');
    expect(lines).toEqual([
      { timeMs: 1500, text: 'First' },
      { timeMs: 3000, text: 'Third' },
      { timeMs: 62_123, text: 'Second' },
    ]);
  });

  it('expands multiple time tags on one line', () => {
    const { lines } = parseLrc('[00:10.00][00:30.00]Chorus');
    expect(lines.map((l) => l.timeMs)).toEqual([10_000, 30_000]);
    expect(lines.every((l) => l.text === 'Chorus')).toBe(true);
  });

  it('reads metadata and applies a positive offset (earlier)', () => {
    const { lines, meta } = parseLrc('[ar:Artist]\n[ti:Title]\n[offset:500]\n[00:02.00]Line');
    expect(meta).toMatchObject({ ar: 'Artist', ti: 'Title', offset: '500' });
    expect(lines[0]!.timeMs).toBe(1500);
  });

  it('applies a negative offset (later) and never goes below zero', () => {
    expect(parseLrc('[offset:-250]\n[00:01.00]x').lines[0]!.timeMs).toBe(1250);
    expect(parseLrc('[offset:5000]\n[00:01.00]x').lines[0]!.timeMs).toBe(0);
  });

  it('keeps empty timed lines (instrumental breaks) and skips blank/garbage lines', () => {
    const { lines } = parseLrc('\n[00:05.00]\nno tag here\n[00:06.00]Go');
    expect(lines).toEqual([
      { timeMs: 5000, text: '' },
      { timeMs: 6000, text: 'Go' },
    ]);
  });

  it('handles Hebrew text and CRLF', () => {
    const { lines } = parseLrc('[00:01.00]שורה ראשונה\r\n[00:02.00]שורה שנייה');
    expect(lines.map((l) => l.text)).toEqual(['שורה ראשונה', 'שורה שנייה']);
  });
});

describe('estimateLineTimes', () => {
  it('spreads lines evenly after the intro', () => {
    expect(estimateLineTimes(['a', 'b', 'c', 'd'], 50_000, 10_000).map((l) => l.timeMs)).toEqual([
      10_000, 20_000, 30_000, 40_000,
    ]);
  });

  it('returns empty for no lines', () => {
    expect(estimateLineTimes([], 1000)).toEqual([]);
  });
});
