import type { SearchQuery } from './api/types'

export const PLAY_ALONG_KEY = 'chordear.playAlong'

export interface SongFields {
  title: string
  artist: string
}

const HEBREW = /[\u0590-\u05FF]/

/** "Play the song while showing chords" – the last choice is remembered. */
export function loadPlayAlong(): boolean {
  try {
    return localStorage.getItem(PLAY_ALONG_KEY) === '1'
  } catch {
    return false
  }
}

export function savePlayAlong(on: boolean) {
  try {
    localStorage.setItem(PLAY_ALONG_KEY, on ? '1' : '0')
  } catch {
    // Private mode: just don't remember.
  }
}

/** `/api/search` payload: free text when only the song field is filled (it may hold "song artist"). */
export function searchQueryFor({ title, artist }: SongFields): SearchQuery {
  const t = title.trim()
  const a = artist.trim()
  const lang = HEBREW.test(`${t} ${a}`) ? 'he' : 'en'
  if (t && a) return { title: t, artist: a, lang }
  if (t) return { query: t, lang }
  // The backend needs a query or a title: an artist alone is searched as free text.
  return { query: a, lang }
}
