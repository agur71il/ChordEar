import { favoriteEntry, isFavoriteSong, sameFavorite, type FavoriteSong } from './hooks/useFavorites'
import { addRecentSong, isRecentSong, MAX_RECENT, type RecentSong } from './hooks/useRecentSongs'
import { isIos } from './platform'

/** Exported file format (`chordear-songs-YYYY-MM-DD.json`). */
export interface SongsBackup {
  app: 'chordear'
  kind: 'songs'
  version: 1
  exportedAt: string
  favorites: FavoriteSong[]
  recent: RecentSong[]
}

export interface SavedSongs {
  favorites: FavoriteSong[]
  recent: RecentSong[]
}

export class InvalidBackupError extends Error {
  constructor() {
    super('Not a ChordEar songs file')
    this.name = 'InvalidBackupError'
  }
}

export function buildBackup({ favorites, recent }: SavedSongs, now = new Date()): SongsBackup {
  return { app: 'chordear', kind: 'songs', version: 1, exportedAt: now.toISOString(), favorites, recent }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** `chordear-songs-YYYY-MM-DD.json` (local date). */
export function backupFileName(now = new Date()) {
  return `chordear-songs-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`
}

/** Parses and validates an exported file; invalid songs are skipped. Throws `InvalidBackupError`. */
export function parseBackup(text: string): SavedSongs {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new InvalidBackupError()
  }
  const d = data as Partial<SongsBackup> | null
  if (
    typeof d !== 'object' ||
    d === null ||
    d.app !== 'chordear' ||
    d.version !== 1 ||
    (!Array.isArray(d.favorites) && !Array.isArray(d.recent))
  ) {
    throw new InvalidBackupError()
  }
  const favorites = (Array.isArray(d.favorites) ? (d.favorites as unknown[]) : [])
    .filter(isFavoriteSong)
    .map((s) => favoriteEntry(s, s.addedAt))
  const recent = (Array.isArray(d.recent) ? (d.recent as unknown[]) : []).filter(isRecentSong)
  return { favorites, recent }
}

/**
 * Merges imported songs into the current lists without duplicates. Favorites are kept newest first;
 * existing recent songs stay on top, imported ones fill the rest of the list.
 * `imported` = number of distinct songs that were not saved before.
 */
export function mergeSongs(current: SavedSongs, incoming: SavedSongs): SavedSongs & { imported: number } {
  const newSongs: { title: string; artist: string }[] = []
  const countNew = (song: { title: string; artist: string }) => {
    if (!newSongs.some((s) => sameFavorite(s, song))) newSongs.push(song)
  }

  const favorites = [...current.favorites]
  for (const song of incoming.favorites) {
    if (favorites.some((s) => sameFavorite(s, song))) continue
    favorites.push(favoriteEntry(song, song.addedAt))
    countNew(song)
  }
  favorites.sort((a, b) => b.addedAt - a.addedAt)

  let recent = [...current.recent]
  for (const song of incoming.recent) {
    if (recent.length >= MAX_RECENT) break
    if (recent.some((s) => sameFavorite(s, song))) continue
    // addRecentSong strips unknown fields; append (not prepend) so the user's own history stays on top.
    recent = [...recent, ...addRecentSong([], song)]
    if (!current.favorites.some((s) => sameFavorite(s, song))) countNew(song)
  }

  return { favorites, recent, imported: newSongs.length }
}

/**
 * Saves the backup file: on iOS via the share sheet ("Save to Files") when supported, otherwise as a
 * download. Returns false if the user cancelled sharing.
 */
export async function saveBackupFile(backup: SongsBackup, now = new Date()): Promise<boolean> {
  const name = backupFileName(now)
  const json = JSON.stringify(backup, null, 2)
  if (isIos() && typeof File === 'function' && navigator.canShare) {
    const file = new File([json], name, { type: 'application/json' })
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name })
        return true
      } catch (error) {
        if ((error as Error).name === 'AbortError') return false
        // Fall back to a download.
      }
    }
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
  return true
}
