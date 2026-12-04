import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createHttpApi } from './http'
import { demoSong } from './demo'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function mockFetch(impl: (url: string, init: RequestInit) => Promise<Response>) {
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => impl(String(input), init ?? {}))
}

describe('createHttpApi', () => {
  afterEach(() => vi.useRealTimers())

  it('posts raw audio with its content type and returns the match', async () => {
    const match = { title: 'T', artist: 'A', offsetMs: 1234 }
    const fetchFn = mockFetch(async () => json({ match }))
    const api = createHttpApi('https://api.example.com/', fetchFn)
    const audio = new Blob(['abc'], { type: 'audio/webm' })

    await expect(api.recognize(audio)).resolves.toEqual(match)
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe('https://api.example.com/api/recognize')
    expect(init).toMatchObject({ method: 'POST', body: audio, headers: { 'Content-Type': 'audio/webm' } })
    expect(init!.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns null when nothing was recognized', async () => {
    const api = createHttpApi('', mockFetch(async () => json({ match: null })))
    await expect(api.recognize(new Blob(['x']))).resolves.toBeNull()
  })

  it('posts the song query as JSON to a same-origin path', async () => {
    const fetchFn = mockFetch(async () => json(demoSong))
    const api = createHttpApi('', fetchFn)
    const query = { title: 'T', artist: 'A', durationMs: 1000, chordsSource: 'tab4u' }

    await expect(api.getSong(query)).resolves.toEqual(demoSong)
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe('/api/song')
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } })
    expect(JSON.parse(init!.body as string)).toEqual(query)
  })

  it('maps 404 to null', async () => {
    const api = createHttpApi('', mockFetch(async () => json({ error: 'not-found' }, 404)))
    await expect(api.getSong({ title: 'x', artist: '' })).resolves.toBeNull()
  })

  it.each([
    [429, 'rate-limited'],
    [413, 'server'],
    [500, 'server'],
  ])('maps HTTP %i to ApiError(%s)', async (status, kind) => {
    const api = createHttpApi('', mockFetch(async () => json({ error: 'x' }, status)))
    await expect(api.recognize(new Blob(['x']))).rejects.toMatchObject({ name: 'ApiError', kind })
    await expect(api.getSong({ title: 'x', artist: '' })).rejects.toBeInstanceOf(ApiError)
  })

  it('maps malformed JSON to a server error', async () => {
    const api = createHttpApi('', mockFetch(async () => new Response('<html>', { status: 200 })))
    await expect(api.getSong({ title: 'x', artist: '' })).rejects.toMatchObject({ kind: 'server' })
  })

  it('maps fetch failures to a network error', async () => {
    const api = createHttpApi('', mockFetch(async () => Promise.reject(new TypeError('Failed to fetch'))))
    await expect(api.recognize(new Blob(['x']))).rejects.toMatchObject({ kind: 'network' })
  })

  it('aborts after 20 seconds and reports a network error', async () => {
    vi.useFakeTimers()
    const fetchFn = mockFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const api = createHttpApi('', fetchFn)
    const result = api.getSong({ title: 'x', artist: '' })
    const assertion = expect(result).rejects.toMatchObject({ kind: 'network' })

    await vi.advanceTimersByTimeAsync(19_999)
    expect(fetchFn.mock.calls[0]![1]!.signal!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await assertion
  })
})
