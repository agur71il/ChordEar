import {
  alignChordsToLyrics,
  cleanArtist,
  cleanSongTitle,
  containsHebrew,
  detectLang,
  estimateLineTimes,
  lineText,
  parseChordPro,
  SourceRouter,
  type Attempt,
  type Lang,
  type SongAlias,
  type SongQuery as SourceQuery,
  type SourceResult,
  type TimedChordLine,
} from '@chordear/core';
import { decodeChordsId } from './adapters/chords/chordsId';
import { OutageWatch, withCircuitBreaker } from './adapters/chords/breaker';
import { BLOCKED_DETAIL, type BlockList } from './blockedSites';
import { artistMatches, nameSimilarity } from './adapters/chords/match';
import { createHebrewNameFinder, type HebrewNameFinder } from './adapters/names/hebrewNames';
import { createEchordsSource } from './adapters/chords/echords';
import { createNagnuSource } from './adapters/chords/nagnu';
import { createTab4uSource } from './adapters/chords/tab4u';
import { createTabs4AcousticSource } from './adapters/chords/tabs4acoustic';
import { createTavimlekulamSource } from './adapters/chords/tavimlekulam';
import type { ChordsResult, ChordsSource } from './adapters/chords/types';
import { createUltimateGuitarSource } from './adapters/chords/ultimateGuitar';
import { createUnichordSource } from './adapters/chords/unichord';
import { createItunesAliasFinder, type AliasFinder } from './adapters/lyrics/itunesAliases';
import {
  createLrclibSource,
  getLrclibTrack,
  isFinalLyrics,
  sameNames,
  searchLrclib,
  toLyricsResult,
  type LyricsResult,
} from './adapters/lyrics/lrclib';
import { cleanLrclibTitle } from './searchService';
import { songCacheKey, type SongCache } from './cache';

/** Must match `SongData` in web/src/api/types.ts. */
export interface SongData {
  title: string;
  artist: string;
  lang: Lang;
  synced: boolean;
  durationMs?: number;
  lines: TimedChordLine[];
  /** Source ids (e.g. 'lrclib', 'tab4u'), the chord sheet's URL and the LRCLIB track id when known. */
  sources: {
    lyrics?: string;
    chords?: string;
    chordsUrl?: string;
    lyricsId?: string;
    /** Chord sites that didn't answer (timeouts / blocking), when no chords were found: worth trying again later. */
    unavailable?: string[];
  };
  /** Capo the chord sheet was written for: its chord shapes sound this many semitones higher. */
  capo?: number;
  /** Key as written on the chord sheet, if the source states it. */
  key?: string;
}

export interface SongRequest {
  title: string;
  /** '' for a free-text manual search: `title` then holds the whole query and is passed to the sources as-is. */
  artist: string;
  durationMs?: number;
  /** Force one chords source (UI source switcher); other chord sources are not tried. */
  chordsSource?: string;
  /** Exactly this chord sheet (an id from /api/candidates); falls back to the automatic lookup if it fails. */
  chordsId?: string;
  /** Exactly this LRCLIB track (decimal id); falls back to the automatic lookup if it fails. */
  lyricsId?: string;
  /**
   * The app's quick first look: lyrics only, no chord site is asked (a cached complete song is still returned).
   * The app shows the lyrics at once while the full request looks for the chords.
   */
  lyricsOnly?: boolean;
}

export interface SongServiceDeps {
  lyrics: SourceRouter<LyricsResult>;
  chords: SourceRouter<ChordsResult>;
  /** Chord sites by id, for loading a picked sheet (`chordsId`). */
  chordSources?: readonly ChordsSource[];
  /** Loads one LRCLIB track by id (`lyricsId`). */
  lyricsById?: (id: string) => Promise<LyricsResult | null>;
  cache?: SongCache;
  /** Called when the cache fails; the request continues without it. */
  onCacheError?: (error: unknown) => void;
  /** Called when a song is served without lyrics or chords, with what each source answered (for diagnosis). */
  onIncomplete?: (info: { title: string; artist: string; lyrics: Attempt[]; chords: Attempt[] }) => void;
  /** Called when the lookup is answered (statistics): from the cache, or with what each source answered. */
  onLookup?: (info: { cached: true } | { cached: false; lyrics: Attempt[]; chords: Attempt[] }) => void;
  /**
   * Other names for a Hebrew song (e.g. its Latin store names), tried on LRCLIB when no synced lyrics
   * were found under the requested names. Best effort; omitted = no lookup.
   */
  findAliases?: AliasFinder;
  /** Hebrew names for a song asked for in Latin letters, tried when lyrics or chords are missing. */
  findHebrewNames?: HebrewNameFinder;
}

/** Valid chord sources (the UI source switcher). */
export const CHORDS_SOURCE_IDS = ['tab4u', 'nagnu', 'ultimate-guitar', 'e-chords', 'tavimlekulam', 'unichord', 'tabs4acoustic'] as const;

export const DEFAULT_LINE_MS = 4000;

/** The chord sites themselves, without the circuit breaker (the re-checks of blocked sites call them directly). */
export function createChordSites(): ChordsSource[] {
  return [
    createUltimateGuitarSource(),
    createTab4uSource(),
    createTabs4AcousticSource(),
    createTavimlekulamSource(),
    createUnichordSource(),
    createNagnuSource(),
    createEchordsSource(),
  ];
}

export interface ChordSourcesOptions {
  /** Shared marks of sites blocking our server. */
  blockList?: BlockList;
  /** Called when a site is paused after repeated failures (logging). */
  onPause?: (id: string, ms: number, reason: string) => void;
}

/**
 * Priority order; SourceRouter moves sources covering the song's language to the front.
 * Per experiments/DECISIONS.md: English → Ultimate Guitar, Tab4U, Tabs4Acoustic, E-Chords; Hebrew → Tab4U, then
 * Tavim Lekulam and Unichord (open sites with exact chord positions), then Nagnu.
 */
export function createDefaultChordSources(blockList?: BlockList, options: Omit<ChordSourcesOptions, 'blockList'> = {}): ChordsSource[] {
  // One watch for all sites: several sites failing together is our own problem, not a block.
  const outage = new OutageWatch();
  return createChordSites().map((s) => withCircuitBreaker(s, { outage, ...(blockList ? { blockList } : {}), ...(options.onPause ? { onPause: options.onPause } : {}) }));
}

export function createDefaultSongDeps(cache?: SongCache, blockList?: BlockList, options: Omit<ChordSourcesOptions, 'blockList'> = {}): SongServiceDeps {
  const chordSources = createDefaultChordSources(blockList, options);
  const tab4u = chordSources.find((s) => s.id === 'tab4u');
  return {
    lyrics: new SourceRouter([createLrclibSource()]),
    chords: new SourceRouter(chordSources),
    chordSources,
    lyricsById: async (id) => {
      const track = await getLrclibTrack(id);
      return track ? toLyricsResult(track) : null;
    },
    findAliases: createItunesAliasFinder(),
    ...(tab4u
      ? {
          findHebrewNames: createHebrewNameFinder({
            listSongs: [
              (q) => tab4u.searchCandidates(q),
              // With the words: a translated title ("Beautiful Days" / "ימים יפים") is matched by its lyrics.
              async (q) =>
                (await searchLrclib({ q })).map((t) => ({
                  title: cleanLrclibTitle(t.trackName, t.artistName),
                  artist: t.artistName,
                  lines: toLyricsResult(t)?.lines.map((l) => l.text) ?? [],
                })),
            ],
          }),
        }
      : {}),
    ...(cache ? { cache } : {}),
  };
}

/** The picked sheet, or null (unknown/invalid id, source failure, not found) to fall back to the automatic lookup. */
async function pickedChords(chordsId: string, deps: SongServiceDeps): Promise<SourceResult<ChordsResult> | null> {
  const ref = decodeChordsId(chordsId);
  const source = ref && deps.chordSources?.find((s) => s.id === ref.source);
  if (!ref || !source) return null;
  try {
    const value = await source.fetchByUrl(ref.url);
    return value ? { sourceId: source.id, value } : null;
  } catch {
    return null;
  }
}

async function pickedLyrics(lyricsId: string, deps: SongServiceDeps): Promise<SourceResult<LyricsResult> | null> {
  if (!deps.lyricsById) return null;
  try {
    const value = await deps.lyricsById(lyricsId);
    return value && value.lines.length > 0 ? { sourceId: 'lrclib', value } : null;
  } catch {
    return null;
  }
}

/** Chord sheet without lyrics timing: spread its lyric lines evenly over the song (auto-scroll fallback). */
function linesFromChordSheet(chordPro: string, durationMs: number | undefined): TimedChordLine[] {
  const sheet = parseChordPro(chordPro).lines.flatMap((l) => (l.type === 'lyrics' ? [l.segments] : []));
  const texts = sheet.map((segments) => lineText(segments).trim());
  const times = estimateLineTimes(texts, durationMs ?? texts.length * DEFAULT_LINE_MS);
  return times.map(({ timeMs, text }, i) => ({ timeMs, text, segments: sheet[i]!, matched: true }));
}

export async function getSong(query: SongRequest, deps: SongServiceDeps): Promise<SongData | null> {
  const key = songCacheKey(query);
  if (deps.cache) {
    try {
      const cached = await deps.cache.get(key);
      // Incomplete entries (no lyrics or no chords) are looked up again: sources and our matching improve.
      if (cached && isComplete(cached)) {
        deps.onLookup?.({ cached: true });
        return cached;
      }
    } catch (error) {
      deps.onCacheError?.(error);
    }
  }

  const lang = detectLang(`${query.title} ${query.artist}`);
  const sourceQuery: SourceQuery = {
    title: query.title,
    artist: query.artist,
    lang,
    ...(query.durationMs ? { durationMs: query.durationMs } : {}),
  };
  // Chord sites list plain titles: "More Than A Woman", not "… (From "Saturday Night Fever" Soundtrack)".
  const plain: SongAlias = { title: cleanSongTitle(query.title), artist: cleanArtist(query.artist) };
  const chordsQuery: SourceQuery = { ...sourceQuery, ...plain };
  const [pinnedLyrics, pinnedChords] = await Promise.all([
    query.lyricsId ? pickedLyrics(query.lyricsId, deps) : null,
    query.chordsId ? pickedChords(query.chordsId, deps) : null,
  ]);
  const [lyricsHit, chordsHit] = await Promise.all([
    pinnedLyrics ? { result: pinnedLyrics, attempts: [] } : deps.lyrics.first(sourceQuery),
    pinnedChords
      ? { result: pinnedChords, attempts: [] }
      : query.lyricsOnly
        ? { result: null, attempts: [] }
        : deps.chords.first(chordsQuery, query.chordsSource),
  ]);
  deps.onLookup?.({ cached: false, lyrics: lyricsHit.attempts, chords: chordsHit.attempts });

  const resolved = chordsHit.result?.value;
  let lyricsResult = lyricsHit.result;
  const tried: SongAlias[] = [sourceQuery];
  const retryLyrics = async (candidates: SongAlias[]) => {
    const fresh = candidates.filter((a) => a.title.trim() && !tried.some((t) => sameNames(t, a)));
    if (pinnedLyrics || isFinalLyrics(lyricsResult?.value ?? null) || fresh.length === 0) return;
    tried.push(...fresh);
    const [first, ...rest] = fresh;
    const retry = (
      await deps.lyrics.first({ ...sourceQuery, title: first!.title, artist: first!.artist, ...(rest.length ? { aliases: rest } : {}) })
    ).result;
    if (retry && (!lyricsResult || isFinalLyrics(retry.value))) lyricsResult = retry;
  };

  // Free-text search, or the chord site names the song in another script (Hebrew ↔ Latin):
  // retry lyrics with the chord site's names.
  if (resolved?.title && resolved.artist) {
    const otherScript =
      containsHebrew(resolved.title) !== containsHebrew(query.title) ||
      containsHebrew(resolved.artist) !== containsHebrew(query.artist);
    if (!query.artist || otherScript) await retryLyrics([{ title: resolved.title, artist: resolved.artist }]);
  }
  // Titles with edition notes ("… - Remastered 2009") often only exist under the plain title.
  if (!sameNames(plain, sourceQuery)) await retryLyrics([plain]);
  // Hebrew song still without synced lyrics: LRCLIB often only has it under its Latin store names.
  const hebrewSong = lang === 'he' || containsHebrew(`${resolved?.title ?? ''} ${resolved?.artist ?? ''}`);
  if (hebrewSong && deps.findAliases && !pinnedLyrics && !isFinalLyrics(lyricsResult?.value ?? null)) {
    const aliasQuery =
      !query.artist && resolved?.title && resolved.artist ? { ...sourceQuery, title: resolved.title, artist: resolved.artist } : sourceQuery;
    let aliases: SongAlias[] = [];
    try {
      aliases = await deps.findAliases(aliasQuery);
    } catch {
      // Best effort: keep what we have.
    }
    await retryLyrics(aliases);
  }

  const lyrics = lyricsResult && lyricsResult.value.lines.length > 0 ? lyricsResult : null;
  const chords = chordsHit.result;
  if ((!lyrics || !chords) && !query.lyricsOnly) {
    deps.onIncomplete?.({ title: query.title, artist: query.artist, lyrics: lyricsHit.attempts, chords: chordsHit.attempts });
  }
  // A Hebrew song asked for by its transliterated names ("Yareach" / "Shlomo Artzi"): retry with the Hebrew names
  // when something is missing or the chords hardly fit the lyrics (a transliterated sheet against Hebrew lyrics).
  const latin = query.artist.trim() !== '' && !containsHebrew(`${query.title} ${query.artist}`);
  const tryHebrew = async (current: number): Promise<SongData | null> => {
    if (!latin || !deps.findHebrewNames || pinnedLyrics || pinnedChords || query.lyricsOnly) return null;
    const words = lyrics?.value.lines.map((l) => l.text);
    const hebrew = await deps.findHebrewNames(sourceQuery, words).catch(() => null);
    if (!hebrew) return null;
    const { findHebrewNames: _skip, ...rest } = deps;
    const retry = await getSong({ ...query, title: hebrew.title, artist: hebrew.artist }, rest);
    if (!retry || songQuality(retry) <= current) return null;
    if (deps.cache && isComplete(retry)) await deps.cache.set(key, retry).catch((e: unknown) => deps.onCacheError?.(e));
    return retry;
  };
  if (!lyrics && !chords) return tryHebrew(0);

  const durationMs = query.durationMs ?? lyrics?.value.durationMs;
  let lines: TimedChordLine[];
  if (lyrics && chords) {
    lines = alignChordsToLyrics(lyrics.value.lines, parseChordPro(chords.value.chordPro));
  } else if (lyrics) {
    lines = lyrics.value.lines.map((l) => ({ timeMs: l.timeMs, text: l.text, segments: [{ text: l.text }], matched: false }));
  } else {
    lines = linesFromChordSheet(chords!.value.chordPro, durationMs);
  }
  if (lines.length === 0) return null;

  // Free-text search: prefer the names the chord site resolved over the raw query. A Hebrew sheet's names also
  // replace transliterated ones ("Shlomo Artzi" → "שלמה ארצי") when they sound alike.
  const freeText = !query.artist;
  const sheetTitle = chords?.value.title?.trim();
  const sheetArtist = chords?.value.artist?.trim();
  const hebrewFor = (asked: string, sheet: string | undefined, same: (a: string, b: string) => boolean) =>
    sheet && containsHebrew(sheet) && !containsHebrew(asked) && same(sheet, asked) ? sheet : undefined;
  const song: SongData = {
    title:
      (freeText && sheetTitle) || hebrewFor(query.title, sheetTitle, (a, b) => nameSimilarity(a, b) >= 0.6) || query.title,
    artist: (freeText && sheetArtist) || hebrewFor(query.artist, sheetArtist, artistMatches) || query.artist,
    lang,
    synced: lyrics?.value.synced ?? false,
    ...(durationMs ? { durationMs } : {}),
    lines,
    sources: {
      ...(lyrics ? { lyrics: lyrics.sourceId } : {}),
      ...(chords ? { chords: chords.sourceId } : {}),
      ...(chords?.value.url ? { chordsUrl: chords.value.url } : {}),
      ...(lyrics && lyrics.sourceId === 'lrclib' && lyrics.value.id !== undefined ? { lyricsId: String(lyrics.value.id) } : {}),
      ...(!chords && unavailableChordSites(chordsHit.attempts).length
        ? { unavailable: unavailableChordSites(chordsHit.attempts) }
        : {}),
    },
    ...(chords?.value.capo ? { capo: chords.value.capo } : {}),
    ...(chords?.value.key ? { key: chords.value.key } : {}),
  };

  if (latin && (!isComplete(song) || matchedShare(song) < POOR_MATCH)) {
    const better = await tryHebrew(songQuality(song));
    if (better) return better;
  }

  if (deps.cache && isComplete(song)) {
    try {
      await deps.cache.set(key, song);
      // Served under other names (the chord site's Hebrew names, or a free-text search): cache those too, since
      // they are the names the song is asked for later – e.g. by "Surprise me", whose pool keeps the served names.
      const servedKey = songCacheKey({ ...query, title: song.title, artist: song.artist });
      if (servedKey !== key && !query.chordsId && !query.lyricsId && !query.chordsSource) await deps.cache.set(servedKey, song);
    } catch (error) {
      deps.onCacheError?.(error);
    }
  }
  return song;
}

/** Both lyrics and chords were found – worth caching for the full TTL. */
function isComplete(song: SongData): boolean {
  return Boolean(song.sources.lyrics && song.sources.chords);
}

/** Below this share of lines with chords, a song found under transliterated names is looked up in Hebrew too. */
const POOR_MATCH = 0.3;

/**
 * Main chord sites (Tab4U, Ultimate Guitar) that failed with timeouts / blocking: the chords may well exist there.
 * Nagnu / E-Chords often block the server, so they are left out (the message would always show).
 */
function unavailableChordSites(attempts: readonly Attempt[]): string[] {
  return attempts
    .filter((a) => MAIN_CHORD_SITES.has(a.sourceId) && (a.outcome === 'transient' || a.outcome === 'rate-limited'))
    // A site marked as blocking us will not answer later either.
    .filter((a) => !a.detail?.includes(BLOCKED_DETAIL))
    .map((a) => a.sourceId);
}
const MAIN_CHORD_SITES = new Set(['tab4u', 'ultimate-guitar']);

const matchedShare = (song: SongData) => (song.lines.length ? song.lines.filter((l) => l.matched).length / song.lines.length : 0);

/** Chords (2) + lyrics (1) + share of lines with chords: compares two lookups of the same song. */
function songQuality(song: SongData): number {
  return (song.sources.chords ? 2 : 0) + (song.sources.lyrics ? 1 : 0) + (song.sources.chords && song.sources.lyrics ? matchedShare(song) : 0);
}
