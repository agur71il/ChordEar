import { containsHebrew, normalizeText, similarity, soundSimilarity, type SongAlias, type SongQuery } from '@chordear/core';
import { artistMatches, nameSimilarity } from '../chords/match';
import type { ChordsSearchHit } from '../chords/types';
import { getJson, type HttpOptions } from '../../http';

/**
 * Hebrew names of a song asked for in Latin letters ("Yareach" / "Shlomo Artzi" → "ירח" / "שלמה ארצי"), or null.
 * Recognition services and stores often transliterate Israeli songs, but Hebrew chord sites only know the Hebrew names.
 */
export type HebrewNameFinder = (query: SongQuery, lyrics?: readonly string[]) => Promise<SongAlias | null>;

/** A song listing hit; `lines` = its lyrics, when the listing has them (LRCLIB). */
export interface ListedSong extends SongAlias {
  lines?: readonly string[];
}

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

/** Lyric lines compared to tell a translated title's song ("Beautiful Days" = "ימים יפים"): the first few. */
const LYRICS_PROBE_LINES = 4;
const MIN_LINE_SIMILARITY = 0.8;

const probe = (lines: readonly string[]) => lines.map(normalizeText).filter(Boolean).slice(0, LYRICS_PROBE_LINES);

/** Same song by its words: most of the first lines of `known` appear among the first lines of `other`. */
export function sameLyrics(known: readonly string[], other: readonly string[]): boolean {
  const a = probe(known);
  const b = probe(other).slice(0, LYRICS_PROBE_LINES + 2);
  if (a.length < 2 || b.length < 2) return false;
  const found = a.filter((line) => b.some((o) => o === line || similarity(o, line) >= MIN_LINE_SIMILARITY)).length;
  return found >= Math.min(3, a.length);
}

/**
 * The artist's song (from song listings of the artist) whose title sounds like the transliterated title. A title may
 * also be a translation ("Beautiful Days" for "ימים יפים"), which no comparison of names can tell: then the song whose
 * lyrics match `lyrics` (the words already found for the asked names) is taken. Artist names are never translated,
 * so the artist must match by sound either way.
 */
export function pickHebrewTitle(hits: readonly ListedSong[], title: string, hebrewArtist: string, lyrics?: readonly string[]): SongAlias | null {
  let best: { hit: SongAlias; score: number } | null = null;
  const candidates = hits.filter((hit) => containsHebrew(hit.title) && artistMatches(hit.artist, hebrewArtist));
  for (const hit of candidates) {
    const score = nameSimilarity(hit.title, title);
    if (score >= MIN_TITLE_SOUND && (!best || score > best.score)) best = { hit, score };
  }
  const translated = !best && lyrics?.length ? candidates.find((hit) => hit.lines && sameLyrics(lyrics, hit.lines)) : undefined;
  const hit = best?.hit ?? translated;
  return hit ? { title: hit.title.trim(), artist: hit.artist.trim() } : null;
}

export interface HebrewNameFinderOptions {
  /**
   * Song listings searched by the Hebrew artist name (Tab4U lists 30 songs of the artist; LRCLIB others).
   * Failures of one listing are ignored.
   */
  listSongs: ((query: string) => Promise<ChordsSearchHit[] | ListedSong[]>)[];
  findArtist?: (artist: string) => Promise<string | null>;
  now?: () => number;
}

/** Wikidata (artist) + song listings (title). Best effort: failures give null; artist lookups are cached a day. */
export function createHebrewNameFinder(options: HebrewNameFinderOptions): HebrewNameFinder {
  const { listSongs, findArtist = (a) => wikidataHebrewArtist(a), now = Date.now } = options;
  const artists = new Map<string, { at: number; name: string | null }>();
  return async (query, lyrics) => {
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
      const lists = await Promise.all(listSongs.map((list) => list(name).catch((): ListedSong[] => [])));
      return pickHebrewTitle(lists.flat(), query.title, name, lyrics);
    } catch {
      return null;
    }
  };
}
