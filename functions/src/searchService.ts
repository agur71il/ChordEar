import { containsHebrew, detectLang, normalizeText, similarity, SourceError, type Lang } from '@chordear/core';
import { artworkUrl, searchItunes, type ItunesSong } from './adapters/search/itunes';
import { searchLrclib, type LrclibTrack } from './adapters/lyrics/lrclib';
import type { HttpOptions } from './http';

/** Text search request: free text (`query`) and/or separate title/artist fields. */
export interface SearchRequest {
  query?: string;
  title?: string;
  artist?: string;
  /** UI language; a Hebrew UI prefers the Israeli store even for Latin queries. */
  lang?: Lang;
}

/** Must match `SearchResult` in web/src/api/types.ts. */
export interface SearchResult {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  artworkUrl?: string;
  lang: Lang;
  source: 'itunes' | 'lrclib';
}

export type SearchFn = (request: SearchRequest) => Promise<SearchResult[]>;

export interface SearchServiceOptions {
  http?: HttpOptions;
  now?: () => number;
  /** How long identical queries are answered from memory. */
  ttlMs?: number;
  maxEntries?: number;
}

export const MAX_SEARCH_RESULTS = 10;
const DEFAULT_TTL_MS = 10 * 60_000;
const SAME_SONG_DURATION_MS = 3000;
/** Store position bonus: the store's own relevance order breaks near-ties. */
const RANK_BONUS = 0.15;
/** Video-style suffixes on LRCLIB titles ("Coldplay - Yellow (Official Video)"). */
const VIDEO_TAG = /\s*[([](?:[^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|clip)\b[^)\]]*)[)\]]\s*/gi;

/** LRCLIB titles often repeat the artist ("Coldplay - Yellow") or carry video tags; strip both. */
export function cleanLrclibTitle(title: string, artist: string): string {
  let clean = title.replace(VIDEO_TAG, ' ').trim();
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(clean);
  if (dash && normalizeText(dash[1]!) === normalizeText(artist)) clean = dash[2]!.trim();
  return clean.replace(/\s+/g, ' ') || title.trim();
}

const songKey = (title: string, artist: string) => `${normalizeText(title)}|${normalizeText(artist)}`;

const words = (text: string) => normalizeText(text).split(' ').filter(Boolean);
const sameWord = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && similarity(a, b) >= 0.8);
/** Share of `part`'s words found in `whole` (0 for an empty part). */
const coverage = (part: string[], whole: string[]) =>
  part.length === 0 ? 0 : part.filter((w) => whole.some((x) => sameWord(w, x))).length / part.length;
/** Latin store names of Hebrew songs can't be compared with Hebrew query words (and vice versa): neutral. */
const crossScript = (a: string, b: string) => a.trim() !== '' && b.trim() !== '' && containsHebrew(a) !== containsHebrew(b);

/** Non-original versions, penalized unless the query asks for them. */
const VERSION_PENALTIES: [RegExp, number][] = [
  [/\b(cover|karaoke|instrumental|tribute|fingerstyle|lullaby|lyrics?|8d|nightcore|sped up|slowed|made famous|in the style of)\b|קאבר|קריוקי/i, 0.3],
  [/\b(live|remix|acoustic|demo|version)\b|לייב|גרסת|הופעה/i, 0.15],
];

function versionPenalty(result: { title: string; artist: string }, query: string): number {
  const text = `${result.title} ${result.artist}`;
  return VERSION_PENALTIES.reduce((sum, [re, penalty]) => sum + (re.test(text) && !re.test(query) ? penalty : 0), 0);
}

/** How well a result matches the request, about 0..1 (minus penalties for covers, live versions, …). */
export function matchScore(result: { title: string; artist: string }, request: SearchRequest): number {
  const title = request.title?.trim();
  if (title) {
    const artist = request.artist?.trim();
    const bare = result.title.replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ').trim();
    const t = Math.max(similarity(result.title, title), similarity(bare, title));
    const a = !artist ? undefined : crossScript(result.artist, artist) ? 0.5 : similarity(result.artist, artist);
    return (a === undefined ? t : (t * 2 + a) / 3) - versionPenalty(result, `${title} ${artist ?? ''}`);
  }
  const q = request.query?.trim() ?? '';
  const queryWords = words(q);
  const titleWords = words(result.title);
  const artistWords = words(result.artist);
  const rest = queryWords.filter((w) => !titleWords.some((t) => sameWord(w, t))).join(' ');
  const artistCoverage = crossScript(result.artist, rest) ? 0.5 : coverage(artistWords, queryWords);
  const byWords = 0.5 * coverage(titleWords, queryWords) + 0.3 * artistCoverage + 0.2 * coverage(queryWords, [...titleWords, ...artistWords]);
  const byLetters = 0.8 * Math.max(similarity(q, `${result.title} ${result.artist}`), similarity(q, `${result.artist} ${result.title}`));
  return Math.max(byWords, byLetters) - versionPenalty(result, q);
}

function fromItunes(song: ItunesSong): SearchResult {
  const art = artworkUrl(song);
  return {
    id: `itunes:${song.trackId}`,
    title: song.trackName.trim(),
    artist: song.artistName.trim(),
    ...(song.collectionName ? { album: song.collectionName } : {}),
    ...(typeof song.trackTimeMillis === 'number' && song.trackTimeMillis > 0 ? { durationMs: song.trackTimeMillis } : {}),
    ...(art ? { artworkUrl: art } : {}),
    lang: detectLang(`${song.trackName} ${song.artistName}`),
    source: 'itunes',
  };
}

function fromLrclib(track: LrclibTrack): SearchResult {
  const title = cleanLrclibTitle(track.trackName, track.artistName);
  return {
    id: `lrclib:${track.id}`,
    title,
    artist: track.artistName.trim(),
    ...(track.albumName ? { album: track.albumName } : {}),
    ...(track.duration > 0 ? { durationMs: Math.round(track.duration * 1000) } : {}),
    lang: detectLang(`${title} ${track.artistName}`),
    source: 'lrclib',
  };
}

/**
 * Merges store lists (preferred store first) and LRCLIB hits: duplicates by normalized title+artist are
 * dropped, as are transliterated listings of the same recording (same artist and duration, one title
 * containing the other) and LRCLIB hits with an already listed title of about the same duration (other-script artist).
 * Ranked by similarity to the request plus a small bonus for the source's own order.
 */
export function mergeResults(stores: ItunesSong[][], lrclib: LrclibTrack[], request: SearchRequest): SearchResult[] {
  const seen = new Map<string, { result: SearchResult; score: number }>();
  const near = (a?: number, b?: number, ms = SAME_SONG_DURATION_MS) => a !== undefined && b !== undefined && Math.abs(a - b) <= ms;
  const add = (result: SearchResult, position: number, listLength: number, bonus: number) => {
    const key = songKey(result.title, result.artist);
    if (seen.has(key)) return;
    // Same recording listed under a transliterated title ("Yarei'ach (ירח)" next to "ירח").
    const title = normalizeText(result.title);
    const alias = [...seen.values()].some(({ result: r }) => {
      const other = normalizeText(r.title);
      return normalizeText(r.artist) === normalizeText(result.artist) && near(r.durationMs, result.durationMs, 1000) && (title.includes(other) || other.includes(title));
    });
    if (alias) return;
    const score = matchScore(result, request) + bonus * (1 - position / Math.max(listLength, 1));
    seen.set(key, { result, score });
  };
  for (const songs of stores) songs.forEach((s, i) => add(fromItunes(s), i, songs.length, RANK_BONUS));
  lrclib.forEach((track, i) => {
    const result = fromLrclib(track);
    // User uploads such as "radiohead creep" by "radiohead  creep": no real title/artist to look up.
    if (normalizeText(result.title) === normalizeText(result.artist)) return;
    const sameSong = [...seen.values()].some(
      ({ result: r }) => normalizeText(r.title) === normalizeText(result.title) && near(r.durationMs, result.durationMs),
    );
    if (!sameSong) add(result, i, lrclib.length, RANK_BONUS / 3);
  });
  return [...seen.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SEARCH_RESULTS)
    .map((s) => s.result);
}

/** Store fronts to query: Israeli store for Hebrew; also the US store for Latin text (first unless the UI is Hebrew). */
export function storeCountries(term: string, lang: Lang | undefined): string[] {
  if (containsHebrew(term)) return ['IL'];
  return lang === 'he' ? ['IL', 'US'] : ['US', 'IL'];
}

/** iTunes (IL/US) + LRCLIB song search with a 10-minute in-memory cache of identical requests. */
export function createSearchService(options: SearchServiceOptions = {}): SearchFn {
  const { now = Date.now, ttlMs = DEFAULT_TTL_MS, maxEntries = 500 } = options;
  const http: HttpOptions = { timeoutMs: 5000, ...options.http };
  const cache = new Map<string, { at: number; results: SearchResult[] }>();

  return async (request) => {
    const term = (request.query?.trim() || `${request.title ?? ''} ${request.artist ?? ''}`).replace(/\s+/g, ' ').trim();
    const key = JSON.stringify([request.query, request.title, request.artist].map((s) => normalizeText(s ?? '')).concat(request.lang ?? ''));
    const hit = cache.get(key);
    if (hit && now() - hit.at <= ttlMs) return hit.results;

    const countries = storeCountries(term, request.lang);
    const settled = await Promise.allSettled([
      ...countries.map((c) => searchItunes(term, c, http)),
      searchLrclib({ q: term }, http),
    ]);
    if (settled.every((s) => s.status === 'rejected')) throw new SourceError('transient', 'search: every provider failed');
    const value = <T>(s: PromiseSettledResult<T[]>): T[] => (s.status === 'fulfilled' ? s.value : []);
    const stores = settled.slice(0, countries.length).map((s) => value(s as PromiseSettledResult<ItunesSong[]>));
    const lrclib = value(settled[countries.length] as PromiseSettledResult<LrclibTrack[]>);
    const results = mergeResults(stores, lrclib, request);

    cache.delete(key);
    cache.set(key, { at: now(), results });
    if (cache.size > maxEntries) cache.delete(cache.keys().next().value!);
    return results;
  };
}
