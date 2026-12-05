import { containsHebrew, normalizeText, similarity, soundKey, soundSimilarity } from '@chordear/core';

/**
 * Lowest artist similarity accepted for same-script names. Coverage run (EXP-07..10): correct hits scored
 * ≥ 0.44 ("סטטיק" for "סטטיק ובן אל תבורי", also caught by containment), wrong songs 0–0.14.
 */
export const MIN_ARTIST_SIMILARITY = 0.35;

/** Compilation buckets such as UG's "Misc Soundtrack" carry no real artist name. */
const PLACEHOLDER_ARTIST = /^(misc|various)\b/i;
const MEDLEY = /\b(mash-?ups?|medley)\b|מחרוזת|מאשאפ/i;

/** Mashups/medleys ("Misc Mashups": "Vampire - Creep") hold several songs: rejected unless asked for. */
export function isMedley(hitTitle: string, hitArtist: string, queryTitle: string): boolean {
  return MEDLEY.test(`${hitTitle} ${hitArtist}`) && !MEDLEY.test(queryTitle);
}

function containsWords(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

/** Lowest sound similarity accepted between a Hebrew and a Latin name ("Arik Einstein" / "אריק איינשטיין" = 1). */
export const MIN_CROSS_SCRIPT_SIMILARITY = 0.45;

/** Name similarity 0..1: letters within one script, sound (transliteration) across Hebrew and Latin. */
export function nameSimilarity(a: string, b: string): number {
  if (!a.trim() || !b.trim()) return 0;
  return containsHebrew(a) !== containsHebrew(b) ? soundSimilarity(a, b) : similarity(a, b);
}

/**
 * True when a search hit's artist is plausibly the query artist. Same-script names are compared by letters;
 * a Hebrew / Latin pair ("Noa Kirel" / "נועה קירל") by sound, also accepting one name inside the other
 * ("The Idan Raichel Project" / "עידן רייכל"). An empty query artist (free-text search) or hit artist is accepted.
 */
export function artistMatches(hitArtist: string, queryArtist: string): boolean {
  const hit = normalizeText(hitArtist);
  const wanted = normalizeText(queryArtist);
  if (!wanted || !hit) return true;
  if (PLACEHOLDER_ARTIST.test(hit)) return true;
  if (containsHebrew(hit) !== containsHebrew(wanted)) {
    const [a, b] = [soundKey(hit), soundKey(wanted)];
    if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) return true;
    return soundSimilarity(hit, wanted) >= MIN_CROSS_SCRIPT_SIMILARITY;
  }
  if (containsWords(hit, wanted) || containsWords(wanted, hit)) return true;
  return similarity(hit, wanted) >= MIN_ARTIST_SIMILARITY;
}
