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

// Release/edition notes that recognition services and stores append to titles but chord sites don't use.
const VERSION_WORDS =
  /\b(from|soundtrack|ost|remaster(ed)?|version|edit|mix|remix|mono|stereo|deluxe|bonus|live|acoustic|demo|single|radio|explicit|clean|feat\.?|ft\.?|featuring|with|instrumental|anniversary|\d{4})\b|מתוך|גרסה|גרסת|רמיקס|הופעה|לייב|מארח|מארחת|עם\s/i;

/**
 * The plain song title for chord/lyrics searches: drops trailing "(From … Soundtrack)", "[Remastered 2009]",
 * " - Radio Edit", "(feat. X)" and similar edition notes. Leading or meaningful parentheses
 * ("(I Can't Get No) Satisfaction") are kept; never returns an empty string.
 */
export function cleanSongTitle(title: string): string {
  let result = title.trim();
  for (;;) {
    const next = result
      .replace(/\s*[([{]([^()[\]{}]*)[)\]}]\s*$/, (match, inner: string) => (VERSION_WORDS.test(inner) ? '' : match))
      .replace(/\s+[-–—]\s+([^-–—]+)$/, (match, tail: string) => (VERSION_WORDS.test(tail) ? '' : match))
      .trim();
    if (next === result || !next) break;
    result = next;
  }
  return result || title.trim();
}

/** Main artist for searches: drops "feat. X" / "ft. X" / "featuring X" credits. */
export function cleanArtist(artist: string): string {
  const cleaned = artist
    .replace(/\s*[([]\s*(feat\.?|ft\.?|featuring)\s[^)\]]*[)\]]/gi, '')
    .replace(/\s+(feat\.?|ft\.?|featuring)\s.*$/i, '')
    .trim();
  return cleaned || artist.trim();
}
