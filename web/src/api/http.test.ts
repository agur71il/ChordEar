import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createHttpApi } from './http'
import { demoSong } from './demo'
import { BLOCKED_SITES_TTL_MS, blockedSites, saveBlockedSites } from '../siteStatus'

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

  it('keeps the chord sites the server is not asking apart from the song', async () => {
    const api = createHttpApi('', mockFetch(async () => json({ ...demoSong, blockedSites: ['tab4u', 'nagnu'] })))
    await expect(api.getSong({ title: 'x', artist: '' })).resolves.toEqual(demoSong)
    expect([...blockedSites()]).toEqual(['tab4u', 'nagnu'])
    // A later answer without the list: no site is blocked any more.
    await createHttpApi('', mockFetch(async () => json(demoSong))).getSong({ title: 'x', artist: '' })
    expect(blockedSites().size).toBe(0)
    // An old answer is not trusted.
    saveBlockedSites(['tab4u'], Date.now() - BLOCKED_SITES_TTL_MS - 1)
    expect(blockedSites().size).toBe(0)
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

  it('posts search, candidates and video queries and unwraps their results', async () => {
    const result = { id: '1', title: 'T', artist: 'A', lang: 'en', source: 'itunes' }
    const video = { provider: 'youtube', id: 'abc', title: 'T' }
    const fetchFn = mockFetch(async (url) =>
      url.endsWith('/search')
        ? json({ results: [result] })
        : url.endsWith('/candidates')
          ? json({ chords: [{ id: 'c1' }] })
          : json({ video, videos: [video] }),
    )
    const api = createHttpApi('', fetchFn)

    await expect(api.search!({ title: 'T', artist: 'A', lang: 'en' })).resolves.toEqual([result])
    await expect(api.candidates!({ title: 'T', artist: 'A' })).resolves.toEqual({ lyrics: [], chords: [{ id: 'c1' }] })
    await expect(api.video!({ title: 'T', artist: 'A', durationMs: 1 })).resolves.toEqual(video)
    await expect(api.videos!({ title: 'T', artist: 'A' })).resolves.toEqual([video])
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(['/api/search', '/api/candidates', '/api/video', '/api/video'])
    expect(JSON.parse(fetchFn.mock.calls[2]![1]!.body as string)).toEqual({ title: 'T', artist: 'A', durationMs: 1, device: expect.stringMatching(/^[\w-]+$/) })
    expect(JSON.parse(fetchFn.mock.calls[3]![1]!.body as string)).toEqual({ title: 'T', artist: 'A', list: true, device: expect.stringMatching(/^[\w-]+$/) })
  })

  it('maps search / video errors like the other endpoints', async () => {
    const api = createHttpApi('', mockFetch(async () => json({ error: 'x' }, 429)))
    await expect(api.search!({ query: 'x' })).rejects.toMatchObject({ kind: 'rate-limited' })
    const notFound = createHttpApi('', mockFetch(async () => json({ error: 'x' }, 404)))
    await expect(notFound.video!({ title: 'x', artist: '' })).resolves.toBeNull()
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
