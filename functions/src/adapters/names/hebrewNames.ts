import { containsHebrew, normalizeText, soundSimilarity, type SongAlias, type SongQuery } from '@chordear/core';
import { artistMatches, nameSimilarity } from '../chords/match';
import type { ChordsSearchHit } from '../chords/types';
import { getJson, type HttpOptions } from '../../http';

/**
 * Hebrew names of a song asked for in Latin letters ("Yareach" / "Shlomo Artzi" → "ירח" / "שלמה ארצי"), or null.
 * Recognition services and stores often transliterate Israeli songs, but Hebrew chord sites only know the Hebrew names.
 */
export type HebrewNameFinder = (query: SongQuery) => Promise<SongAlias | null>;

const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
/** Wikimedia asks API clients to identify themselves. */
const WIKIDATA_HEADERS = { 'User-Agent': 'ChordEar/0.1 (https://chordear.web.app; personal non-commercial project)' };
/** Human, musical group, band, rock band, musical ensemble. */
const ARTIST_TYPES = new Set(['Q5', 'Q215380', 'Q2088357', 'Q5741069', 'Q9212979']);
/** The Hebrew label must sound like the Latin name (it is its transliteration, not a namesake). */
const MIN_ARTIST_SOUND = 0.6;
/** The Hebrew title must sound like the transliterated one ("Yareach" / "ירח"). */
const MIN_TITLE_SOUND = 0.7;
const ARTIST_TTL_MS = 24 * 60 * 60_000;

interface WikidataEntity {
  labels?: { he?: { value?: unknown } };
  claims?: { P31?: { mainsnak?: { datavalue?: { value?: { id?: unknown } } } }[] };
}

/** Hebrew Wikidata label of a Latin-script artist name, when an artist entity with a matching-sounding label exists. */
export async function wikidataHebrewArtist(artist: string, http: HttpOptions = {}): Promise<string | null> {
  const options = { timeoutMs: 4000, ...http, headers: { ...WIKIDATA_HEADERS, ...http.headers } };
  const search = await getJson<{ search?: { id?: unknown }[] }>(
    `${WIKIDATA_API}?${new URLSearchParams({ action: 'wbsearchentities', search: artist, language: 'en', type: 'item', limit: '5', format: 'json' })}`,
    'wikidata',
    options,
  );
  const ids = (search?.search ?? []).map((s) => s.id).filter((id): id is string => typeof id === 'string' && /^Q\d+$/.test(id));
  if (ids.length === 0) return null;
  const entities = await getJson<{ entities?: Record<string, WikidataEntity> }>(
    `${WIKIDATA_API}?${new URLSearchParams({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|claims', languages: 'he', format: 'json' })}`,
    'wikidata',
    options,
  );
  for (const id of ids) {
    const entity = entities?.entities?.[id];
    const label = entity?.labels?.he?.value;
    if (typeof label !== 'string' || !containsHebrew(label)) continue;
    const types = (entity?.claims?.P31 ?? []).map((c) => c.mainsnak?.datavalue?.value?.id);
    if (!types.some((t) => typeof t === 'string' && ARTIST_TYPES.has(t))) continue;
    if (soundSimilarity(label, artist) >= MIN_ARTIST_SOUND) return label.trim();
  }
  return null;
}

/** The artist's song (from song listings of the artist) whose title sounds like the transliterated title. */
export function pickHebrewTitle(hits: readonly SongAlias[], title: string, hebrewArtist: string): SongAlias | null {
  let best: { hit: SongAlias; score: number } | null = null;
  for (const hit of hits) {
    if (!containsHebrew(hit.title) || !artistMatches(hit.artist, hebrewArtist)) continue;
    const score = nameSimilarity(hit.title, title);
    if (score >= MIN_TITLE_SOUND && (!best || score > best.score)) best = { hit, score };
  }
  return best ? { title: best.hit.title.trim(), artist: best.hit.artist.trim() } : null;
}

export interface HebrewNameFinderOptions {
  /**
   * Song listings searched by the Hebrew artist name (Tab4U lists 30 songs of the artist; LRCLIB others).
   * Failures of one listing are ignored.
   */
  listSongs: ((query: string) => Promise<ChordsSearchHit[] | SongAlias[]>)[];
  findArtist?: (artist: string) => Promise<string | null>;
  now?: () => number;
}

/** Wikidata (artist) + song listings (title). Best effort: failures give null; artist lookups are cached a day. */
export function createHebrewNameFinder(options: HebrewNameFinderOptions): HebrewNameFinder {
  const { listSongs, findArtist = (a) => wikidataHebrewArtist(a), now = Date.now } = options;
  const artists = new Map<string, { at: number; name: string | null }>();
  return async (query) => {
    if (!query.artist.trim() || !query.title.trim() || containsHebrew(`${query.title} ${query.artist}`)) return null;
    try {
      const key = normalizeText(query.artist);
      let cached = artists.get(key);
      if (!cached || now() - cached.at > ARTIST_TTL_MS) {
        cached = { at: now(), name: await findArtist(query.artist) };
        artists.set(key, cached);
        if (artists.size > 2000) artists.delete(artists.keys().next().value!);
      }
      if (!cached.name) return null;
      const name = cached.name;
      const lists = await Promise.all(listSongs.map((list) => list(name).catch((): SongAlias[] => [])));
      return pickHebrewTitle(lists.flat(), query.title, name);
    } catch {
      return null;
    }
  };
}
