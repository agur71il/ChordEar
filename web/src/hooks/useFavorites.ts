import { useCallback, useState } from 'react'
import type { Lang } from '@chordear/core'

export interface FavoriteSong {
  title: string
  artist: string
  durationMs?: number
  lang?: Lang
  /** Date.now() when the song was added. */
  addedAt: number
}

export type SongRef = Pick<FavoriteSong, 'title' | 'artist'> & Partial<Pick<FavoriteSong, 'durationMs' | 'lang'>>

export const FAVORITES_KEY = 'chordear.favorites'

const normalize = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

export const sameFavorite = (a: SongRef, b: SongRef) =>
  normalize(a.title) === normalize(b.title) && normalize(a.artist) === normalize(b.artist)

function isFavorite(value: unknown): value is FavoriteSong {
  const v = value as FavoriteSong
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.title === 'string' &&
    typeof v.artist === 'string' &&
    typeof v.addedAt === 'number' &&
    (v.durationMs === undefined || typeof v.durationMs === 'number') &&
    (v.lang === undefined || typeof v.lang === 'string')
  )
}

export function loadFavorites(): FavoriteSong[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isFavorite).filter((s, i, all) => all.findIndex((o) => sameFavorite(o, s)) === i)
  } catch {
    return []
  }
}

/** Adds the song (newest first) or removes it if it is already a favorite. */
export function toggleFavorite(list: FavoriteSong[], song: SongRef, now = Date.now()): FavoriteSong[] {
  if (list.some((s) => sameFavorite(s, song))) return list.filter((s) => !sameFavorite(s, song))
  const entry: FavoriteSong = { title: song.title, artist: song.artist, addedAt: now }
  if (song.durationMs !== undefined) entry.durationMs = song.durationMs
  if (song.lang !== undefined) entry.lang = song.lang
  return [entry, ...list]
}

function save(list: FavoriteSong[]) {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(list))
  } catch {
    // Storage may be full or disabled (private mode); keep the in-memory list.
  }
}

/** Songs the user marked with ❤️, newest first, persisted in localStorage. */
export function useFavorites() {
  const [favorites, setFavorites] = useState<FavoriteSong[]>(loadFavorites)

  const update = useCallback((change: (prev: FavoriteSong[]) => FavoriteSong[]) => {
    setFavorites((prev) => {
      const next = change(prev)
      save(next)
      return next
    })
  }, [])

  const toggle = useCallback((song: SongRef) => update((prev) => toggleFavorite(prev, song)), [update])
  const remove = useCallback((song: SongRef) => update((prev) => prev.filter((s) => !sameFavorite(s, song))), [update])
  const isFavorite = useCallback((song: SongRef) => favorites.some((s) => sameFavorite(s, song)), [favorites])

  return { favorites, toggle, remove, isFavorite }
}
