import type { SearchQuery } from './api/types'

export interface SongFields {
  title: string
  artist: string
}

const HEBREW = /[\u0590-\u05FF]/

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
