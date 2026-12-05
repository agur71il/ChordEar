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

// Sound classes shared by Hebrew letters and Latin transliterations. Vowels and the letters that usually act as
// vowels (א ע ו י, a e i o u y w) are dropped; ambiguous pairs share a class (ש/ס → S, ח/ך/"ch" → H, ב/"v" → B).
const HEBREW_SOUNDS: Record<string, string> = {
  ב: 'B', ג: 'G', ד: 'D', ה: 'H', ז: 'Z', ח: 'H', ט: 'T', כ: 'K', ך: 'H', ל: 'L', מ: 'M', ם: 'M', נ: 'N', ן: 'N',
  ס: 'S', פ: 'P', ף: 'P', צ: 'C', ץ: 'C', ק: 'K', ר: 'R', ש: 'S', ת: 'T',
};
const LATIN_DIGRAPHS: [string, string][] = [
  ['sch', 'S'], ['sh', 'S'], ['ch', 'H'], ['kh', 'H'], ['tz', 'C'], ['ts', 'C'], ['th', 'T'], ['ph', 'P'], ['ck', 'K'], ['zh', 'Z'],
];
const LATIN_SOUNDS: Record<string, string> = {
  b: 'B', v: 'B', d: 'D', f: 'P', p: 'P', g: 'G', j: 'G', h: 'H', k: 'K', q: 'K', l: 'L', m: 'M', n: 'N', r: 'R',
  s: 'S', t: 'T', z: 'Z', x: 'KS',
};

function wordSounds(word: string): string {
  let out = '';
  if (containsHebrew(word)) {
    const letters = [...word];
    letters.forEach((ch, i) => {
      // A word-final ה is a vowel ("שלמה" Shlomo).
      if (ch === 'ה' && i === letters.length - 1 && i > 0) return;
      out += HEBREW_SOUNDS[ch] ?? '';
    });
  } else {
    for (let i = 0; i < word.length; ) {
      const digraph = LATIN_DIGRAPHS.find(([d]) => word.startsWith(d, i));
      if (digraph) {
        out += digraph[1];
        i += digraph[0].length;
        continue;
      }
      const ch = word[i]!;
      // A word-final h after a vowel is silent ("Eleh" אלה); c is soft before e/i/y.
      if (ch === 'h' && i === word.length - 1 && i > 0) out += '';
      else if (ch === 'c') out += /[eiy]/.test(word[i + 1] ?? '') ? 'S' : 'K';
      else out += LATIN_SOUNDS[ch] ?? '';
      i++;
    }
  }
  return out.replace(/(.)\1+/g, '$1');
}

/** Consonant skeleton of a name in Hebrew or Latin letters: "Shlomo Artzi" and "שלמה ארצי" both give "SLMRC". */
export function soundKey(text: string): string {
  return normalizeText(text)
    .split(' ')
    .map(wordSounds)
    .join('')
    .replace(/(.)\1+/g, '$1');
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length]!;
}

/**
 * How alike two names sound (0..1), for comparing a Hebrew name with its Latin transliteration
 * ("Arik Einstein" / "אריק איינשטיין" → 1, "Radiohead" / "הכוכב הבא" → low). Works within one script too.
 */
export function soundSimilarity(a: string, b: string): number {
  const ka = soundKey(a);
  const kb = soundKey(b);
  if (!ka || !kb) return 0;
  return 1 - editDistance(ka, kb) / Math.max(ka.length, kb.length);
}
