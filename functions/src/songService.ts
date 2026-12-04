import {
  alignChordsToLyrics,
  detectLang,
  estimateLineTimes,
  lineText,
  parseChordPro,
  SourceRouter,
  type Lang,
  type SongQuery as SourceQuery,
  type TimedChordLine,
} from '@chordear/core';
import { createEchordsSource } from './adapters/chords/echords';
import { createNagnuSource } from './adapters/chords/nagnu';
import { createTab4uSource } from './adapters/chords/tab4u';
import type { ChordsResult } from './adapters/chords/types';
import { createUltimateGuitarSource } from './adapters/chords/ultimateGuitar';
import { createLrclibSource, type LyricsResult } from './adapters/lyrics/lrclib';
import { songCacheKey, type SongCache } from './cache';

/** Must match `SongData` in web/src/api/types.ts. */
export interface SongData {
  title: string;
  artist: string;
  lang: Lang;
  synced: boolean;
  durationMs?: number;
  lines: TimedChordLine[];
  /** Source ids (e.g. 'lrclib', 'tab4u'). */
  sources: { lyrics?: string; chords?: string };
}

export interface SongRequest {
  title: string;
  /** '' for a free-text manual search: `title` then holds the whole query and is passed to the sources as-is. */
  artist: string;
  durationMs?: number;
  /** Force one chords source (UI source switcher); other chord sources are not tried. */
  chordsSource?: string;
}

export interface SongServiceDeps {
  lyrics: SourceRouter<LyricsResult>;
  chords: SourceRouter<ChordsResult>;
  cache?: SongCache;
  /** Called when the cache fails; the request continues without it. */
  onCacheError?: (error: unknown) => void;
}

/** Priority order; SourceRouter moves sources covering the song's language to the front. */
export const CHORDS_SOURCE_IDS = ['tab4u', 'nagnu', 'ultimate-guitar', 'e-chords'] as const;

export const DEFAULT_LINE_MS = 4000;

export function createDefaultSongDeps(cache?: SongCache): SongServiceDeps {
  return {
    lyrics: new SourceRouter([createLrclibSource()]),
    chords: new SourceRouter([
      createTab4uSource(),
      createNagnuSource(),
      createUltimateGuitarSource(),
      createEchordsSource(),
    ]),
    ...(cache ? { cache } : {}),
  };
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
      if (cached) return cached;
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
  const [lyricsHit, chordsHit] = await Promise.all([
    deps.lyrics.first(sourceQuery),
    deps.chords.first(sourceQuery, query.chordsSource),
  ]);

  let lyricsResult = lyricsHit.result;
  const resolved = chordsHit.result?.value;
  if (!lyricsResult && !query.artist && resolved?.title && resolved.artist) {
    // Free-text search: retry lyrics with the title/artist the chord site resolved.
    lyricsResult = (await deps.lyrics.first({ ...sourceQuery, title: resolved.title, artist: resolved.artist })).result;
  }

  const lyrics = lyricsResult && lyricsResult.value.lines.length > 0 ? lyricsResult : null;
  const chords = chordsHit.result;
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
    },
  };

  if (deps.cache) {
    try {
      await deps.cache.set(key, song);
    } catch (error) {
      deps.onCacheError?.(error);
    }
  }
  return song;
}
