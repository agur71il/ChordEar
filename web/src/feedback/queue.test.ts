import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FeedbackPayload } from './context'
import {
  createFeedbackPoster,
  enqueueFeedback,
  flushFeedbackQueue,
  isSongRated,
  markSongRated,
  queuedFeedback,
  startFeedbackRetry,
  submitFeedback,
  type PostFeedback,
} from './queue'

const payload = (title: string) => ({ ratings: { lyrics: 3 }, song: { title }, clientTs: title }) as unknown as FeedbackPayload
const titles = () => queuedFeedback().map((p) => ('song' in p ? (p.song?.title ?? '') : ''))

describe('createFeedbackPoster', () => {
  it('POSTs JSON to /api/feedback and classifies the response', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response('{}', { status: 201 }))
    const post = createFeedbackPoster('https://api.example/', fetchFn)
    expect(await post(payload('a'))).toBe('ok')
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe('https://api.example/api/feedback')
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } })
    expect(JSON.parse(init!.body as string)).toEqual(payload('a'))

    for (const [status, expected] of [[429, 'retry'], [503, 'retry'], [400, 'drop'], [404, 'drop']] as const) {
      fetchFn.mockResolvedValueOnce(new Response('{}', { status }))
      expect(await post(payload('a'))).toBe(expected)
    }
    fetchFn.mockRejectedValueOnce(new TypeError('offline'))
    expect(await post(payload('a'))).toBe('retry')
  })
})

describe('feedback queue', () => {
  afterEach(() => vi.restoreAllMocks())

  it('queues a rating only when sending can be retried', async () => {
    expect(await submitFeedback(payload('sent'), async () => 'ok')).toBe('sent')
    expect(await submitFeedback(payload('bad'), async () => 'drop')).toBe('dropped')
    expect(await submitFeedback(payload('offline'), async () => 'retry')).toBe('queued')
    expect(titles()).toEqual(['offline'])
  })

  it('flushes oldest first and stops at the first retryable failure, keeping the rest', async () => {
    enqueueFeedback(payload('a'))
    enqueueFeedback(payload('b'))
    enqueueFeedback(payload('c'))
    const post = vi.fn<PostFeedback>().mockResolvedValueOnce('ok').mockResolvedValueOnce('retry')
    expect(await flushFeedbackQueue(post)).toBe(1)
    expect(post).toHaveBeenCalledTimes(2)
    expect(titles()).toEqual(['b', 'c'])

    expect(await flushFeedbackQueue(async () => 'ok')).toBe(2)
    expect(titles()).toEqual([])
  })

  it('drops ratings the server rejects and ones older than two weeks', async () => {
    enqueueFeedback(payload('old'), Date.now() - 15 * 24 * 60 * 60_000)
    enqueueFeedback(payload('rejected'))
    const post = vi.fn<PostFeedback>(async () => 'drop')
    expect(await flushFeedbackQueue(post)).toBe(0)
    expect(post).toHaveBeenCalledTimes(1)
    expect(titles()).toEqual([])
  })

  it('retries on app start and when the browser comes back online', async () => {
    enqueueFeedback(payload('a'))
    const post = vi.fn<PostFeedback>(async () => 'retry')
    const stop = startFeedbackRetry(post)
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(titles()).toEqual(['a']))

    post.mockResolvedValue('ok')
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(titles()).toEqual([]))
    expect(post).toHaveBeenCalledTimes(2)
    stop()
  })

  it('does nothing on start when the queue is empty', () => {
    const post = vi.fn<PostFeedback>()
    startFeedbackRetry(post)()
    expect(post).not.toHaveBeenCalled()
  })
})

describe('rated songs', () => {
  it('remembers rated songs per title + artist, ignoring case', () => {
    expect(isSongRated({ title: 'Yellow', artist: 'Coldplay' })).toBe(false)
    markSongRated({ title: 'Yellow', artist: 'Coldplay' })
    expect(isSongRated({ title: 'yellow ', artist: 'COLDPLAY' })).toBe(true)
    expect(isSongRated({ title: 'Yellow', artist: 'Other' })).toBe(false)
  })
})
