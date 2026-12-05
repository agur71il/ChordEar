import { afterEach, describe, expect, it } from 'vitest'
import type { SongData } from './api/types'
import {
  MAX_CACHED_SONGS,
  SONG_CACHE_KEY,
  SONG_CACHE_MAX_AGE_MS,
  cachedSongCount,
  getCachedSong,
  saveCachedSong,
  songKey,
} from './songCache'

const song = (title: string, sources: SongData['sources'] = { lyrics: 'lrclib', chords: 'tab4u' }): SongData => ({
  title,
  artist: 'Artist',
  lang: 'en',
  synced: true,
  lines: [{ timeMs: 0, text: 'x', matched: true, segments: [{ chord: 'Am', text: 'x' }] }],
  sources,
})

describe('songCache', () => {
  afterEach(() => localStorage.removeItem(SONG_CACHE_KEY))

  it('returns the saved song by title + artist, case-insensitively', () => {
    saveCachedSong(song('Yellow'))
    expect(getCachedSong({ title: ' yellow ', artist: 'ARTIST' })?.title).toBe('Yellow')
    expect(getCachedSong({ title: 'Other', artist: 'Artist' })).toBeNull()
  })

  it('ignores copies missing lyrics or chords, and old copies', () => {
    saveCachedSong(song('No chords', { lyrics: 'lrclib' }))
    expect(getCachedSong({ title: 'No chords', artist: 'Artist' })).toBeNull()
    saveCachedSong(song('Old'), new Set(), 1000)
    expect(getCachedSong({ title: 'Old', artist: 'Artist' }, 1000 + SONG_CACHE_MAX_AGE_MS + 1)).toBeNull()
  })

  it('keeps the newest songs and never prunes favorites', () => {
    const favorite = songKey({ title: 'Song 0', artist: 'Artist' })
    for (let i = 0; i < MAX_CACHED_SONGS + 5; i++) saveCachedSong(song(`Song ${i}`), new Set([favorite]), i)
    expect(cachedSongCount()).toBe(MAX_CACHED_SONGS + 1)
    expect(getCachedSong({ title: 'Song 0', artist: 'Artist' }, 100)).not.toBeNull()
    expect(getCachedSong({ title: 'Song 1', artist: 'Artist' }, 100)).toBeNull()
    expect(getCachedSong({ title: `Song ${MAX_CACHED_SONGS + 4}`, artist: 'Artist' }, 100)).not.toBeNull()
  })

  it('survives corrupt storage', () => {
    localStorage.setItem(SONG_CACHE_KEY, 'not json')
    expect(getCachedSong({ title: 'Yellow', artist: 'Artist' })).toBeNull()
    saveCachedSong(song('Yellow'))
    expect(getCachedSong({ title: 'Yellow', artist: 'Artist' })).not.toBeNull()
  })
})
