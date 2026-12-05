import { containsHebrew, normalizeText, similarity } from '@chordear/core';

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

/**
 * True when a search hit's artist is plausibly the query artist. Only same-script names are compared
 * (Hebrew vs Hebrew, Latin vs Latin); a cross-script pair such as "Noa Kirel" / "נועה קירל" can't be
 * checked and is accepted, as is an empty query artist (free-text search) or an empty hit artist.
 */
export function artistMatches(hitArtist: string, queryArtist: string): boolean {
  const hit = normalizeText(hitArtist);
  const wanted = normalizeText(queryArtist);
  if (!wanted || !hit) return true;
  if (containsHebrew(hit) !== containsHebrew(wanted)) return true;
  if (PLACEHOLDER_ARTIST.test(hit)) return true;
  if (containsWords(hit, wanted) || containsWords(wanted, hit)) return true;
  return similarity(hit, wanted) >= MIN_ARTIST_SIMILARITY;
}
