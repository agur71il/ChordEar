import type { SongData } from './api/types'

/**
 * Local copies of songs that were opened, so a song from "recent" or "favorites" opens instantly (and offline)
 * instead of being looked up again. Kept in localStorage, newest first; favorites are never pruned.
 */
export const SONG_CACHE_KEY = 'chordear.songCache'
export const MAX_CACHED_SONGS = 40
/** Older copies are looked up again, so they pick up fixes in the sources and in our matching. */
export const SONG_CACHE_MAX_AGE_MS = 60 * 24 * 60 * 60_000
/** Bump when the server's line matching changes, so old copies are looked up again. */
export const SONG_CACHE_VERSION = 3

interface CachedSong {
  song: SongData
  savedAt: number
  v?: number
}

type Cache = Record<string, CachedSong>

export const songKey = (song: { title: string; artist: string }) =>
  `${song.artist.trim().toLowerCase()}|${song.title.trim().toLowerCase()}`

function load(): Cache {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SONG_CACHE_KEY) ?? '{}')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Cache) : {}
  } catch {
    return {}
  }
}

function isSongData(value: unknown): value is SongData {
  const s = value as SongData
  return (
    typeof s === 'object' &&
    s !== null &&
    typeof s.title === 'string' &&
    typeof s.artist === 'string' &&
    Array.isArray(s.lines) &&
    typeof s.sources === 'object'
  )
}

/** The saved copy of this song, if it is complete enough and not too old. */
export function getCachedSong(ref: { title: string; artist: string }, now = Date.now()): SongData | null {
  const entry = load()[songKey(ref)]
  if (!entry || entry.v !== SONG_CACHE_VERSION || !isSongData(entry.song) || now - entry.savedAt > SONG_CACHE_MAX_AGE_MS) return null
  // Missing lyrics or chords: look it up again, the sources may have it by now.
  if (!entry.song.sources.lyrics || !entry.song.sources.chords) return null
  return entry.song
}

/** Saves (or refreshes) a song; prunes the oldest copies that aren't favorites when over the limit / quota. */
export function saveCachedSong(song: SongData, protectedKeys: ReadonlySet<string> = new Set(), now = Date.now()) {
  const cache = load()
  cache[songKey(song)] = { song, savedAt: now, v: SONG_CACHE_VERSION }
  const byAge = Object.entries(cache).sort((a, b) => b[1].savedAt - a[1].savedAt)
  let keep = byAge.filter(([key], i) => i < MAX_CACHED_SONGS || protectedKeys.has(key))
  // Storage full: drop the oldest unprotected copies until it fits.
  for (;;) {
    try {
      localStorage.setItem(SONG_CACHE_KEY, JSON.stringify(Object.fromEntries(keep)))
      return
    } catch {
      const victim = keep.findLastIndex(([key]) => key !== songKey(song) && !protectedKeys.has(key))
      if (victim < 0) return
      keep = keep.filter((_, i) => i !== victim)
    }
  }
}

export function cachedSongCount(): number {
  return Object.keys(load()).length
}
