import type { Api, Recognition, SongData, SongQuery } from './types'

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
      return readJson<SongData>(res)
    },
  }
}
