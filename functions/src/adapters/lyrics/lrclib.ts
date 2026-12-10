import {
  containsHebrew,
  estimateLineTimes,
  normalizeText,
  parseLrc,
  type LyricLine,
  type SongAlias,
  type SongQuery,
  type Source,
} from '@chordear/core';
import { getJson, type HttpOptions } from '../../http';
import { artistMatches, nameSimilarity } from '../chords/match';

export interface LyricsResult {
  synced: boolean;
  lines: LyricLine[];
  instrumental: boolean;
  durationMs?: number;
  /** LRCLIB track id, when known. */
  id?: number;
}

export interface LrclibTrack {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

const BASE_URL = 'https://lrclib.net/api';
const DURATION_TOLERANCE_S = 3;

function isTrack(value: unknown): value is LrclibTrack {
  const v = value as LrclibTrack;
  return typeof v === 'object' && v !== null && typeof v.trackName === 'string' && typeof v.duration === 'number';
}

/** Valid LRCLIB track id (decimal digits). */
export const LRCLIB_ID = /^\d{1,12}$/;

/** `/api/search` with the given params (`q`, or `track_name` + `artist_name`); [] on 404. */
export async function searchLrclib(params: Record<string, string>, http: HttpOptions = {}): Promise<LrclibTrack[]> {
  const hits = await getJson<unknown>(`${BASE_URL}/search?${new URLSearchParams(params)}`, 'lrclib', http);
  return Array.isArray(hits) ? hits.filter(isTrack) : [];
}

/** One track by its LRCLIB id (`/api/get/{id}`); null when unknown or the id is malformed. */
export async function getLrclibTrack(id: string, http: HttpOptions = {}): Promise<LrclibTrack | null> {
  if (!LRCLIB_ID.test(id)) return null;
  const track = await getJson<unknown>(`${BASE_URL}/get/${id}`, 'lrclib', http);
  return isTrack(track) ? track : null;
}

export function toLyricsResult(track: LrclibTrack): LyricsResult | null {
  const durationMs = Math.round(track.duration * 1000);
  const id = typeof track.id === 'number' ? { id: track.id } : {};
  if (track.instrumental) return { synced: false, lines: [], instrumental: true, durationMs, ...id };
  if (track.syncedLyrics) {
    return { synced: true, lines: parseLrc(track.syncedLyrics).lines, instrumental: false, durationMs, ...id };
  }
  if (track.plainLyrics) {
    const texts = track.plainLyrics.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return { synced: false, lines: estimateLineTimes(texts, durationMs), instrumental: false, durationMs, ...id };
  }
  return null;
}

/**
 * Best search hit: duration must fit (when known); then prefer synced lyrics and title/artist similarity. Names are
 * compared across scripts too: an Israeli song may be listed in Hebrew, in Latin letters or mixed ("ירח" / "Shlomo
 * Artzi"). `checkArtist`: the search was not narrowed by artist, so the hit's artist must match.
 */
export function pickBest(tracks: LrclibTrack[], query: SongQuery, checkArtist = false): LrclibTrack | null {
  const scored = tracks
    .filter((t) => !query.durationMs || Math.abs(t.duration - query.durationMs / 1000) <= DURATION_TOLERANCE_S)
    .filter((t) => !checkArtist || artistMatches(t.artistName, query.artist))
    .map((t) => ({ track: t, title: nameSimilarity(t.trackName, query.title) }))
    .filter((s) => s.title >= 0.5)
    .map((s) => ({ ...s, score: s.title * 2 + nameSimilarity(s.track.artistName, query.artist) + (s.track.syncedLyrics ? 1 : 0) }))
    .sort((a, b) => b.score - a.score);
  return scored[0]?.track ?? null;
}

/** Synced or instrumental: nothing better can be found under other names. */
export function isFinalLyrics(result: LyricsResult | null): boolean {
  return !!result && (result.synced || result.instrumental);
}

/** Same title and artist after normalization (case, punctuation, niqqud). */
export function sameNames(a: SongAlias, b: SongAlias): boolean {
  return normalizeText(a.title) === normalizeText(b.title) && normalizeText(a.artist) === normalizeText(b.artist);
}

const isHebrewSong = (query: SongQuery) => query.lang === 'he' || containsHebrew(`${query.title} ${query.artist}`);

export function createLrclibSource(http: HttpOptions = {}): Source<LyricsResult> {
  async function lookup(query: SongQuery): Promise<LyricsResult | null> {
    // Free-text query (no artist): /get would answer 400, so only search.
    if (!query.artist.trim()) {
      const hits = await getJson<unknown>(`${BASE_URL}/search?${new URLSearchParams({ q: query.title })}`, 'lrclib', http);
      const best = pickBest(Array.isArray(hits) ? hits.filter(isTrack) : [], query);
      return best ? toLyricsResult(best) : null;
    }

    const params = new URLSearchParams({ artist_name: query.artist, track_name: query.title });
    if (query.durationMs) params.set('duration', String(Math.round(query.durationMs / 1000)));

    const exact = await getJson<unknown>(`${BASE_URL}/get?${params}`, 'lrclib', http);
    if (isTrack(exact)) {
      const result = toLyricsResult(exact);
      if (result?.synced) return result;
    }

    const search = new URLSearchParams({ track_name: query.title, artist_name: query.artist });
    const hits = await getJson<unknown>(`${BASE_URL}/search?${search}`, 'lrclib', http);
    const tracks = Array.isArray(hits) ? hits.filter(isTrack) : [];
    const best = pickBest(isTrack(exact) ? [exact, ...tracks] : tracks, query);
    if (best?.syncedLyrics || best?.instrumental || !isHebrewSong(query)) return best ? toLyricsResult(best) : null;

    // The artist may be listed in the other script ("ירח" by "Shlomo Artzi"): search by title only.
    const byTitle = await getJson<unknown>(`${BASE_URL}/search?${new URLSearchParams({ track_name: query.title })}`, 'lrclib', http);
    const other = pickBest(Array.isArray(byTitle) ? byTitle.filter(isTrack) : [], query, true);
    const chosen = other?.syncedLyrics || !best ? other : best;
    return chosen ? toLyricsResult(chosen) : null;
  }

  return {
    id: 'lrclib',
    langs: ['en', 'he'],
    async fetch(query) {
      const { aliases = [], ...primary } = query;
      const first = await lookup(primary);
      if (isFinalLyrics(first)) return first;

      // LRCLIB often lists Israeli songs under Latin names only (or Hebrew only): try the other names,
      // preferring synced lyrics over the plain lyrics a previous name may have found.
      let best = first;
      const tried: SongAlias[] = [primary];
      for (const alias of aliases) {
        if (!alias.title.trim() || tried.some((t) => sameNames(t, alias))) continue;
        tried.push(alias);
        let result: LyricsResult | null;
        try {
          result = await lookup({ ...primary, title: alias.title, artist: alias.artist });
        } catch (error) {
          if (best) return best;
          throw error;
        }
        if (isFinalLyrics(result)) return result;
        best ??= result;
      }
      return best;
    },
  };
}
