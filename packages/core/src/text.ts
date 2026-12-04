const HEBREW_LETTER = /[\u05D0-\u05EA\uFB1D-\uFB4F]/g;
const LATIN_LETTER = /[A-Za-z]/g;
// Hebrew points (niqqud) and cantillation marks.
const HEBREW_MARKS = /[\u0591-\u05C7]/g;

export type Direction = 'rtl' | 'ltr';
export type Lang = 'he' | 'en';

export function containsHebrew(text: string): boolean {
  return /[\u05D0-\u05EA\uFB1D-\uFB4F]/.test(text);
}

/** Direction by majority of strong letters; ties and empty text default to LTR. */
export function detectDirection(text: string): Direction {
  const he = text.match(HEBREW_LETTER)?.length ?? 0;
  const en = text.match(LATIN_LETTER)?.length ?? 0;
  return he > en ? 'rtl' : 'ltr';
}

export function detectLang(text: string): Lang {
  return containsHebrew(text) ? 'he' : 'en';
}

/** Lowercase, strip niqqud/punctuation and collapse whitespace – for fuzzy comparisons. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(HEBREW_MARKS, '')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
