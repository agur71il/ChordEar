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
import { createEchordsSource } from './adapters/chords/echords';
import { createNagnuSource } from './adapters/chords/nagnu';
import { createTab4uSource } from './adapters/chords/tab4u';
import type { ChordsResult, ChordsSource } from './adapters/chords/types';
import { createUltimateGuitarSource } from './adapters/chords/ultimateGuitar';
import { createItunesAliasFinder, type AliasFinder } from './adapters/lyrics/itunesAliases';
import {
  createLrclibSource,
  getLrclibTrack,
  isFinalLyrics,
  sameNames,
  toLyricsResult,
  type LyricsResult,
} from './adapters/lyrics/lrclib';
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
  sources: { lyrics?: string; chords?: string; chordsUrl?: string; lyricsId?: string };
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
  /**
   * Other names for a Hebrew song (e.g. its Latin store names), tried on LRCLIB when no synced lyrics
   * were found under the requested names. Best effort; omitted = no lookup.
   */
  findAliases?: AliasFinder;
}

/** Valid chord sources (the UI source switcher). */
export const CHORDS_SOURCE_IDS = ['tab4u', 'nagnu', 'ultimate-guitar', 'e-chords'] as const;

export const DEFAULT_LINE_MS = 4000;

/**
 * Priority order; SourceRouter moves sources covering the song's language to the front.
 * Per experiments/DECISIONS.md: English → Ultimate Guitar, Tab4U, E-Chords; Hebrew → Tab4U, Nagnu.
 */
export function createDefaultChordSources(): ChordsSource[] {
  return [createUltimateGuitarSource(), createTab4uSource(), createNagnuSource(), createEchordsSource()];
}

export function createDefaultSongDeps(cache?: SongCache): SongServiceDeps {
  const chordSources = createDefaultChordSources();
  return {
    lyrics: new SourceRouter([createLrclibSource()]),
    chords: new SourceRouter(chordSources),
    chordSources,
    lyricsById: async (id) => {
      const track = await getLrclibTrack(id);
      return track ? toLyricsResult(track) : null;
    },
    findAliases: createItunesAliasFinder(),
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
      if (cached && isComplete(cached)) return cached;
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
    pinnedChords ? { result: pinnedChords, attempts: [] } : deps.chords.first(chordsQuery, query.chordsSource),
  ]);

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
  if (!lyrics || !chords) {
    deps.onIncomplete?.({ title: query.title, artist: query.artist, lyrics: lyricsHit.attempts, chords: chordsHit.attempts });
  }
  if (!lyrics && !chords) return null;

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

  // Free-text search: prefer the names the chord site resolved over the raw query.
  const freeText = !query.artist;
  const song: SongData = {
    title: (freeText && chords?.value.title) || query.title,
    artist: (freeText && chords?.value.artist) || query.artist,
    lang,
    synced: lyrics?.value.synced ?? false,
    ...(durationMs ? { durationMs } : {}),
    lines,
    sources: {
      ...(lyrics ? { lyrics: lyrics.sourceId } : {}),
      ...(chords ? { chords: chords.sourceId } : {}),
      ...(chords?.value.url ? { chordsUrl: chords.value.url } : {}),
      ...(lyrics && lyrics.sourceId === 'lrclib' && lyrics.value.id !== undefined ? { lyricsId: String(lyrics.value.id) } : {}),
    },
    ...(chords?.value.capo ? { capo: chords.value.capo } : {}),
    ...(chords?.value.key ? { key: chords.value.key } : {}),
  };

  if (deps.cache && isComplete(song)) {
    try {
      await deps.cache.set(key, song);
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
