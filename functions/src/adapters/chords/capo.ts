const WORD_NUMBERS: Record<string, number> = {
  one: 1, first: 1, '1st': 1, i: 1,
  two: 2, second: 2, '2nd': 2, ii: 2,
  three: 3, third: 3, '3rd': 3, iii: 3,
  four: 4, fourth: 4, '4th': 4, iv: 4,
  five: 5, fifth: 5, '5th': 5, v: 5,
  six: 6, sixth: 6, '6th': 6, vi: 6,
  seven: 7, seventh: 7, '7th': 7, vii: 7,
  eight: 8, eighth: 8, '8th': 8, viii: 8,
  nine: 9, ninth: 9, '9th': 9, ix: 9,
  // Hebrew cardinals / ordinals (masculine and feminine).
  'אחד': 1, 'אחת': 1, 'ראשון': 1, 'ראשונה': 1,
  'שתיים': 2, 'שתים': 2, 'שניים': 2, 'שני': 2, 'שנייה': 2, 'שניה': 2,
  'שלוש': 3, 'שלושה': 3, 'שלישי': 3, 'שלישית': 3,
  'ארבע': 4, 'ארבעה': 4, 'רביעי': 4, 'רביעית': 4,
  'חמש': 5, 'חמישה': 5, 'חמישי': 5, 'חמישית': 5,
  'שש': 6, 'שישה': 6, 'שישי': 6, 'שישית': 6,
  'שבע': 7, 'שבעה': 7, 'שביעי': 7, 'שביעית': 7,
};

const NO_CAPO = /(?:\bno\s+capo\b|\bwithout\s+(?:a\s+)?capo\b|(?:ללא|בלי)\s+קאפו)/i;
const CAPO_WORD = /(?:\bcapo\b|קאפו|קפו)/i;
/** Tokens looked at after the word "capo" ("capo on the second fret", "קאפו על שריג 3"). */
const MAX_TOKENS = 6;

function toNumber(token: string): number | undefined {
  const w = token.toLowerCase();
  // Hebrew prefixes: ה (the), ב (on): "השני", "ב-3".
  const candidates = [w, w.replace(/^[הב]-?/, ''), w.replace(/^בה/, '')];
  for (const c of candidates) {
    const n = /^\d{1,2}$/.test(c) ? Number.parseInt(c, 10) : WORD_NUMBERS[c];
    if (n !== undefined) return n >= 1 && n <= 11 ? n : undefined;
  }
  return undefined;
}

/**
 * Capo position from free text on a chord sheet (Tab4U / Nagnu write it as a lyric/comment line, e.g.
 * "Capo on the second fret" or "קאפו 2"); undefined when there is none or it says "no capo".
 * Only short lines are considered, so lyrics that happen to contain the word are ignored.
 */
export function capoFromText(text: string): number | undefined {
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\[[^\]]*\]/g, ' ').replace(/^\s*\{c(?:omment)?:\s*|\}\s*$/gi, '').trim();
    if (!line || line.length > 60 || NO_CAPO.test(line)) continue;
    const m = CAPO_WORD.exec(line);
    if (!m) continue;
    const tokens = line.slice(m.index + m[0].length).split(/[\s:.,;()\-–]+/).filter(Boolean).slice(0, MAX_TOKENS);
    for (const token of tokens) {
      const n = toNumber(token);
      if (n) return n;
    }
  }
  return undefined;
}