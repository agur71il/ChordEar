import { describe, expect, it } from 'vitest';
import { containsHebrew, detectDirection, detectLang, normalizeText } from './text';

describe('detectDirection', () => {
  it.each([
    ['שלום עולם', 'rtl'],
    ['Hello world', 'ltr'],
    ['', 'ltr'],
    ['123 !?', 'ltr'],
    ['אני אוהב rock', 'rtl'],
    ['I love the word שיר', 'ltr'],
    ['Am F C G', 'ltr'],
  ] as const)('%j -> %s', (text, expected) => {
    expect(detectDirection(text)).toBe(expected);
  });
});

describe('containsHebrew / detectLang', () => {
  it('detects any Hebrew letter', () => {
    expect(containsHebrew('Song - שיר')).toBe(true);
    expect(containsHebrew('Song')).toBe(false);
    expect(detectLang('Song - שיר')).toBe('he');
    expect(detectLang('Song')).toBe('en');
  });
});

describe('normalizeText', () => {
  it('strips niqqud, punctuation and case', () => {
    expect(normalizeText('שָׁלוֹם, עוֹלָם!')).toBe('שלום עולם');
    expect(normalizeText("  Don't   STOP  ")).toBe('don t stop');
    expect(normalizeText('Café')).toBe('cafe');
  });
});
