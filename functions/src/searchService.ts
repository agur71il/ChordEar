import { containsHebrew, detectLang, normalizeText, similarity, soundSimilarity, SourceError, type Lang } from '@chordear/core';
import { artistMatches, nameSimilarity } from './adapters/chords/match';
import type { ChordsSearchHit, ChordsSource, ChordsSourceId } from './adapters/chords/types';
import { artworkUrl, searchItunes, type ItunesSong } from './adapters/search/itunes';
import { searchLrclib, type LrclibTrack } from './adapters/lyrics/lrclib';
import { withTimeout, type HttpOptions } from './http';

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
  /** The store's primary genre (iTunes), for the statistics. */
  genre?: string;
  lang: Lang;
  source: 'itunes' | 'lrclib' | 'surprise' | ChordsSourceId;
  /** What the lyrics / chord sites have for this song. */
  available?: Availability;
}

export type SearchFn = (request: SearchRequest) => Promise<SearchResult[]>;

export interface SearchServiceOptions {
  http?: HttpOptions;
  now?: () => number;
  /** How long identical queries are answered from memory. */
  ttlMs?: number;
  maxEntries?: number;
  /** Chord sites searched alongside the stores (Tab4U, Ultimate Guitar); failures and slow sites are skipped. */
  chordSources?: readonly ChordsSource[];
  /** Deadline for each chord-site search. */
  chordsTimeoutMs?: number;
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
    const a = !artist ? undefined : nameSimilarity(result.artist, artist);
    return (a === undefined ? t : (t * 2 + a) / 3) - versionPenalty(result, `${title} ${artist ?? ''}`);
  }
  const q = request.query?.trim() ?? '';
  const queryWords = words(q);
  const titleWords = words(result.title);
  const artistWords = words(result.artist);
  const rest = queryWords.filter((w) => !titleWords.some((t) => sameWord(w, t))).join(' ');
  const artistCoverage = crossScript(result.artist, rest) ? soundSimilarity(result.artist, rest) : coverage(artistWords, queryWords);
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
    ...(typeof song.primaryGenreName === 'string' && song.primaryGenreName.trim()
      ? { genre: song.primaryGenreName.trim().slice(0, 40) }
      : {}),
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
 * What the lyrics / chord sites have for a result, as found by the search itself (a hint: the song lookup may
 * still pick another version).
 */
export interface Availability {
  chords?: boolean;
  lyrics?: 'synced' | 'plain';
}

/** Chord-site search hits of one source. */
export interface ChordsHits {
  source: ChordsSourceId;
  hits: readonly ChordsSearchHit[];
}

/** Bonus for what the sites have: songs with chords and synced lyrics first; songs with neither last. */
const AVAILABILITY_BONUS = { chords: 0.3, synced: 0.15, plain: 0.08, none: -0.35 };
/** Chord-site songs that no store / LRCLIB result covers are listed too (at most this many). */
const MAX_CHORDS_ONLY = 4;
const MIN_CHORDS_ONLY_MATCH = 0.65;

const bareTitle = (title: string) => title.replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ').trim();

/** Same song on another site: near-identical title and a plausible artist (other scripts can't be compared). */
function sameSongAs(a: { title: string; artist: string }, b: { title: string; artist: string }): boolean {
  return similarity(bareTitle(a.title), bareTitle(b.title)) >= 0.8 && artistMatches(b.artist, a.artist) && artistMatches(a.artist, b.artist);
}

function availabilityOf(result: SearchResult, lrclib: readonly LrclibTrack[], chords: readonly ChordsHits[]): Availability {
  let lyrics: Availability['lyrics'];
  for (const t of lrclib) {
    if (t.instrumental || !(t.syncedLyrics || t.plainLyrics)) continue;
    if (!sameSongAs(result, { title: cleanLrclibTitle(t.trackName, t.artistName), artist: t.artistName })) continue;
    lyrics = t.syncedLyrics ? 'synced' : (lyrics ?? 'plain');
    if (lyrics === 'synced') break;
  }
  const hasChords = chords.some(({ hits }) => hits.some((h) => sameSongAs(result, h)));
  return { ...(hasChords ? { chords: true } : {}), ...(lyrics ? { lyrics } : {}) };
}

function availabilityBonus(a: Availability): number {
  if (!a.chords && !a.lyrics) return AVAILABILITY_BONUS.none;
  return (a.chords ? AVAILABILITY_BONUS.chords : 0) + (a.lyrics ? AVAILABILITY_BONUS[a.lyrics] : 0);
}

function fromChordsHit(source: ChordsSourceId, hit: ChordsSearchHit): SearchResult {
  return {
    id: `${source}:${hit.url}`,
    title: hit.title.trim(),
    artist: hit.artist.trim(),
    lang: detectLang(`${hit.title} ${hit.artist}`),
    source,
    available: { chords: true },
  };
}

/**
 * Merges store lists (preferred store first), LRCLIB hits and chord-site hits: duplicates by normalized title+artist are
 * dropped, as are transliterated listings of the same recording (same artist and duration, one title
 * containing the other) and LRCLIB hits with an already listed title of about the same duration (other-script artist).
 * Chord-site songs not listed otherwise are added. Each result says what the lyrics / chord sites have for it.
 * Ranked by similarity to the request, what the sites have, and a small bonus for the source's own order.
 */
export function mergeResults(
  stores: ItunesSong[][],
  lrclib: LrclibTrack[],
  request: SearchRequest,
  chords: readonly ChordsHits[] = [],
): SearchResult[] {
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
  for (const entry of seen.values()) {
    const available = availabilityOf(entry.result, lrclib, chords);
    entry.result = { ...entry.result, available };
    entry.score += availabilityBonus(available);
  }
  // Chord-site songs that nothing above covers, best match first.
  const listed = [...seen.values()].map((s) => s.result);
  const chordsOnly = chords
    .flatMap(({ source, hits }) => hits.map((hit, i) => ({ source, hit, i, count: hits.length })))
    .filter(({ hit }) => hit.title.trim() && !listed.some((r) => sameSongAs(r, hit)))
    .map(({ source, hit, i, count }) => {
      const result = fromChordsHit(source, hit);
      const match = matchScore(result, request);
      return { result, match, score: match + (RANK_BONUS / 3) * (1 - i / count) + availabilityBonus(result.available!) };
    })
    // Only clear matches: a chord site lists every song of the artist for "ירח שלמה ארצי".
    .filter(({ result, match }) => match >= MIN_CHORDS_ONLY_MATCH && !seen.has(songKey(result.title, result.artist)))
    .sort((a, b) => b.score - a.score);
  for (const entry of chordsOnly.slice(0, MAX_CHORDS_ONLY)) {
    const key = songKey(entry.result.title, entry.result.artist);
    if (!seen.has(key)) seen.set(key, { result: entry.result, score: entry.score });
  }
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

/** iTunes (IL/US) + LRCLIB + chord-site song search with a 10-minute in-memory cache of identical requests. */
export function createSearchService(options: SearchServiceOptions = {}): SearchFn {
  const { now = Date.now, ttlMs = DEFAULT_TTL_MS, maxEntries = 500, chordSources = [], chordsTimeoutMs = 5000 } = options;
  const http: HttpOptions = { timeoutMs: 5000, ...options.http };
  const cache = new Map<string, { at: number; results: SearchResult[] }>();

  return async (request) => {
    const term = (request.query?.trim() || `${request.title ?? ''} ${request.artist ?? ''}`).replace(/\s+/g, ' ').trim();
    const key = JSON.stringify([request.query, request.title, request.artist].map((s) => normalizeText(s ?? '')).concat(request.lang ?? ''));
    const hit = cache.get(key);
    if (hit && now() - hit.at <= ttlMs) return hit.results;

    const countries = storeCountries(term, request.lang);
    const chordsSearch = Promise.all(
      chordSources.map(async (s): Promise<ChordsHits> => {
        try {
          return { source: s.id as ChordsSourceId, hits: await withTimeout(chordsTimeoutMs, s.id, () => s.searchCandidates(term)) };
        } catch {
          return { source: s.id as ChordsSourceId, hits: [] };
        }
      }),
    );
    const settled = await Promise.allSettled([
      ...countries.map((c) => searchItunes(term, c, http)),
      searchLrclib({ q: term }, http),
    ]);
    const chords = await chordsSearch;
    const anyChords = chords.some((c) => c.hits.length > 0);
    if (settled.every((s) => s.status === 'rejected') && !anyChords) throw new SourceError('transient', 'search: every provider failed');
    const value = <T>(s: PromiseSettledResult<T[]>): T[] => (s.status === 'fulfilled' ? s.value : []);
    const stores = settled.slice(0, countries.length).map((s) => value(s as PromiseSettledResult<ItunesSong[]>));
    const lrclib = value(settled[countries.length] as PromiseSettledResult<LrclibTrack[]>);
    const results = mergeResults(stores, lrclib, request, chords);

    cache.delete(key);
    cache.set(key, { at: now(), results });
    if (cache.size > maxEntries) cache.delete(cache.keys().next().value!);
    return results;
  };
}
