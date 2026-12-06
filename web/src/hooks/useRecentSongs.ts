import { useCallback, useState } from 'react'

export interface RecentSong {
  title: string
  artist: string
  durationMs?: number
}

export const RECENT_KEY = 'chordear.recentSongs'
export const MAX_RECENT = 10

export const sameSong = (a: RecentSong, b: RecentSong) =>
  a.title.trim().toLowerCase() === b.title.trim().toLowerCase() &&
  a.artist.trim().toLowerCase() === b.artist.trim().toLowerCase()

export function isRecentSong(value: unknown): value is RecentSong {
  const v = value as RecentSong
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.title === 'string' &&
    typeof v.artist === 'string' &&
    (v.durationMs === undefined || typeof v.durationMs === 'number')
  )
}

export function loadRecentSongs(): RecentSong[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isRecentSong).slice(0, MAX_RECENT) : []
  } catch {
    return []
  }
}

/** Adds a song to the front of the list, removing older duplicates. */
export function addRecentSong(list: RecentSong[], song: RecentSong): RecentSong[] {
  const entry: RecentSong = { title: song.title, artist: song.artist }
  if (song.durationMs !== undefined) entry.durationMs = song.durationMs
  return [entry, ...list.filter((s) => !sameSong(s, entry))].slice(0, MAX_RECENT)
}

/** The last opened songs, newest first, persisted in localStorage. */
export function useRecentSongs() {
  const [recent, setRecent] = useState<RecentSong[]>(loadRecentSongs)

  const update = useCallback((change: (prev: RecentSong[]) => RecentSong[]) => {
    setRecent((prev) => {
      const next = change(prev)
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next))
      } catch {
        // Storage may be full or disabled (private mode); keep the in-memory list.
      }
      return next
    })
  }, [])

  const add = useCallback((song: RecentSong) => update((prev) => addRecentSong(prev, song)), [update])
  const remove = useCallback((song: RecentSong) => update((prev) => prev.filter((s) => !sameSong(s, song))), [update])
  const replace = useCallback((list: RecentSong[]) => update(() => list.slice(0, MAX_RECENT)), [update])

  return { recent, add, remove, replace }
}
