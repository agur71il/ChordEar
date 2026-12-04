import { containsHebrew, normalizeText, similarity, type SongAlias, type SongQuery } from '@chordear/core';
import { getJson, type HttpOptions } from '../../http';

/** Finds other names (e.g. the Latin store names of a Hebrew song) for the lyrics lookup. */
export type AliasFinder = (query: SongQuery) => Promise<SongAlias[]>;

export interface ItunesTrack {
  trackName?: unknown;
  artistName?: unknown;
  trackTimeMillis?: unknown;
}

const SEARCH_URL = 'https://itunes.apple.com/search';
const MAX_ALIASES = 2;
const DURATION_TOLERANCE_MS = 5000;
const MIN_SAME_SCRIPT_SIMILARITY = 0.5;

/** Same-script names must be similar; a cross-script pair (Arik Einstein / אריק איינשטיין) can't be compared. */
function plausible(found: string, wanted: string): boolean {
  if (!wanted.trim() || containsHebrew(found) !== containsHebrew(wanted)) return true;
  return similarity(found, wanted) >= MIN_SAME_SCRIPT_SIMILARITY;
}

/** Store results that name the same song differently from the query (at most two, in rank order). */
export function pickAliases(tracks: ItunesTrack[], query: SongQuery): SongAlias[] {
  const out: SongAlias[] = [];
  const key = (a: SongAlias) => `${normalizeText(a.title)}\u0000${normalizeText(a.artist)}`;
  const seen = new Set([key(query)]);
  for (const t of tracks) {
    if (typeof t.trackName !== 'string' || typeof t.artistName !== 'string' || !t.trackName.trim()) continue;
    const ms = typeof t.trackTimeMillis === 'number' ? t.trackTimeMillis : undefined;
    if (query.durationMs && ms && Math.abs(ms - query.durationMs) > DURATION_TOLERANCE_MS) continue;
    if (!plausible(t.trackName, query.title) || !plausible(t.artistName, query.artist)) continue;
    const alias = { title: t.trackName, artist: t.artistName };
    if (seen.has(key(alias))) continue;
    seen.add(key(alias));
    out.push(alias);
    if (out.length === MAX_ALIASES) break;
  }
  return out;
}

/**
 * Keyless iTunes Search API (Israeli store, which lists most Israeli songs under Latin artist names –
 * the names LRCLIB usually has). Best effort: any failure returns no aliases.
 */
export function createItunesAliasFinder(http: HttpOptions = {}): AliasFinder {
  return async (query) => {
    const term = `${query.title} ${query.artist}`.trim();
    if (!term) return [];
    const params = new URLSearchParams({ term, entity: 'song', limit: '5', country: 'IL' });
    try {
      const data = await getJson<{ results?: unknown }>(`${SEARCH_URL}?${params}`, 'itunes', { timeoutMs: 4000, ...http });
      const results = Array.isArray(data?.results) ? (data.results as ItunesTrack[]) : [];
      return pickAliases(results.filter((r) => typeof r === 'object' && r !== null), query);
    } catch {
      return [];
    }
  };
}
