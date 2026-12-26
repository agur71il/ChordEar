import type {
  Api,
  Candidates,
  CandidatesQuery,
  Recognition,
  SearchQuery,
  SearchResult,
  SongData,
  SongQuery,
  Video,
} from './types'
import { deviceId } from '../feedback/context'
import { saveBlockedSites } from '../siteStatus'

export type ApiErrorKind = 'rate-limited' | 'server' | 'network'

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status?: number

  constructor(kind: ApiErrorKind, status?: number) {
    super(status ? `API error: ${kind} (${status})` : `API error: ${kind}`)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
  }
}

export const API_TIMEOUT_MS = 20_000

type FetchFn = typeof fetch

/** Client for the ChordEar backend (`/api/**`, same origin by default). */
export function createHttpApi(baseUrl = '', fetchFn: FetchFn = fetch, timeoutMs = API_TIMEOUT_MS): Api {
  const base = baseUrl.replace(/\/+$/, '')

  async function post(path: string, init: { body: BodyInit; contentType: string }): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetchFn(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': init.contentType },
        body: init.body,
        signal: controller.signal,
      })
    } catch {
      throw new ApiError('network')
    } finally {
      clearTimeout(timer)
    }
  }

  async function readJson<T>(res: Response): Promise<T> {
    try {
      return (await res.json()) as T
    } catch {
      throw new ApiError('server', res.status)
    }
  }

  const postJson = (path: string, body: unknown) =>
    post(path, { body: JSON.stringify(body), contentType: 'application/json' })

  function check(res: Response) {
    if (res.status === 429) throw new ApiError('rate-limited', 429)
    if (!res.ok) throw new ApiError('server', res.status)
  }

  return {
    async recognize(audio: Blob): Promise<Recognition | null> {
      const res = await post('/api/recognize', {
        body: audio,
        contentType: audio.type || 'application/octet-stream',
      })
      check(res)
      const data = await readJson<{ match?: Recognition | null }>(res)
      return data.match ?? null
    },

    async getSong(query: SongQuery): Promise<SongData | null> {
      const res = await post('/api/song', { body: JSON.stringify(query), contentType: 'application/json' })
      if (res.status === 404) return null
      check(res)
      // The server's list of chord sites it isn't asking now: kept apart, so saved songs don't carry an old list.
      const { blockedSites, ...song } = await readJson<SongData & { blockedSites?: unknown }>(res)
      saveBlockedSites(blockedSites)
      return song
    },

    async search(query: SearchQuery): Promise<SearchResult[]> {
      const res = await postJson('/api/search', query)
      if (res.status === 404) return []
      check(res)
      const data = await readJson<{ results?: SearchResult[] }>(res)
      return Array.isArray(data.results) ? data.results : []
    },

    async candidates(query: CandidatesQuery): Promise<Candidates> {
      const res = await postJson('/api/candidates', query)
      if (res.status === 404) return { lyrics: [], chords: [] }
      check(res)
      const data = await readJson<Partial<Candidates>>(res)
      return {
        lyrics: Array.isArray(data.lyrics) ? data.lyrics : [],
        chords: Array.isArray(data.chords) ? data.chords : [],
      }
    },

    async video(query: CandidatesQuery & { exclude?: string[] }): Promise<Video | null> {
      // The random device id shows in the statistics who asked YouTube (no personal data).
      const res = await postJson('/api/video', { ...query, device: deviceId() })
      if (res.status === 404) return null
      check(res)
      const data = await readJson<{ video?: Video | null }>(res)
      return data.video ?? null
    },

    async videos(query: CandidatesQuery): Promise<Video[]> {
      const res = await postJson('/api/video', { ...query, list: true, device: deviceId() })
      if (res.status === 404) return []
      check(res)
      const data = await readJson<{ videos?: Video[] }>(res)
      return Array.isArray(data.videos) ? data.videos : []
    },

    async surprise(query: { lang: 'he' | 'en'; exclude: string[] }): Promise<SearchResult[]> {
      const res = await postJson('/api/surprise', query)
      check(res)
      const data = await readJson<{ results?: SearchResult[] }>(res)
      return Array.isArray(data.results) ? data.results : []
    },
  }
}
