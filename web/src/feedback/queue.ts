import type { FeedbackPayload as SongFeedbackPayload } from './context'
import type { GeneralFeedbackPayload } from './general'
import type { ProblemReportPayload } from './report'

/** A song rating or a general comment – both go to POST /api/feedback. */
export type FeedbackPayload = SongFeedbackPayload | GeneralFeedbackPayload | ProblemReportPayload

export const QUEUE_KEY = 'chordear.feedbackQueue'
export const RATED_KEY = 'chordear.ratedSongs'
const MAX_QUEUE = 20
const MAX_RATED = 200
const MAX_TRIES = 10
const MAX_AGE_MS = 14 * 24 * 60 * 60_000
const TIMEOUT_MS = 15_000

/** 'ok' = stored, 'retry' = offline / server trouble (keep it queued), 'drop' = rejected for good (4xx). */
export type PostResult = 'ok' | 'retry' | 'drop'
export type PostFeedback = (payload: FeedbackPayload) => Promise<PostResult>

interface QueuedFeedback {
  id: string
  payload: FeedbackPayload
  queuedAt: number
  tries: number
}

/** POSTs to `/api/feedback` (works in demo mode too, so ratings of the demo build still arrive). */
export function createFeedbackPoster(baseUrl = '', fetchFn: typeof fetch = (...args) => fetch(...args)): PostFeedback {
  const url = `${baseUrl.replace(/\/+$/, '')}/api/feedback`
  return async (payload) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      if (res.ok) return 'ok'
      return res.status === 408 || res.status === 429 || res.status >= 500 ? 'retry' : 'drop'
    } catch {
      return 'retry'
    } finally {
      clearTimeout(timer)
    }
  }
}

function load(): QueuedFeedback[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter(
          (q): q is QueuedFeedback =>
            typeof q === 'object' &&
            q !== null &&
            typeof q.id === 'string' &&
            typeof q.payload === 'object' &&
            typeof q.queuedAt === 'number',
        )
      : []
  } catch {
    return []
  }
}

function save(queue: QueuedFeedback[]) {
  try {
    if (queue.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)))
    else localStorage.removeItem(QUEUE_KEY)
  } catch {
    // Storage full or disabled: the rating is lost, which is acceptable.
  }
}

export const queuedFeedback = (): FeedbackPayload[] => load().map((q) => q.payload)

export function enqueueFeedback(payload: FeedbackPayload, now = Date.now()) {
  save([...load(), { id: `${now}-${Math.random().toString(36).slice(2, 10)}`, payload, queuedAt: now, tries: 0 }])
}

/** Sends now; on a retryable failure keeps it in localStorage for {@link flushFeedbackQueue}. */
export async function submitFeedback(payload: FeedbackPayload, post: PostFeedback): Promise<'sent' | 'queued' | 'dropped'> {
  const result = await post(payload)
  if (result === 'retry') {
    enqueueFeedback(payload)
    return 'queued'
  }
  return result === 'ok' ? 'sent' : 'dropped'
}

let flushing: Promise<number> | null = null

/** Re-sends queued ratings (oldest first); returns how many were delivered. One flush at a time. */
export function flushFeedbackQueue(post: PostFeedback, now = Date.now()): Promise<number> {
  flushing ??= (async () => {
    let sent = 0
    const remaining: QueuedFeedback[] = []
    const all = load()
    const items = all.filter((q) => now - q.queuedAt < MAX_AGE_MS && q.tries < MAX_TRIES)
    for (const [i, item] of items.entries()) {
      const result = await post(item.payload)
      if (result === 'ok') sent++
      else if (result === 'retry') {
        remaining.push({ ...item, tries: item.tries + 1 })
        // Still offline / server down: keep the rest for the next attempt without hammering it.
        remaining.push(...items.slice(i + 1))
        break
      }
    }
    // Ratings queued while flushing are kept too.
    const added = load().filter((q) => !all.some((a) => a.id === q.id))
    save([...remaining, ...added])
    return sent
  })().finally(() => {
    flushing = null
  })
  return flushing
}

/** Flushes the queue now and whenever the browser comes back online; returns a cleanup function. */
export function startFeedbackRetry(post: PostFeedback): () => void {
  const flush = () => {
    if (load().length) void flushFeedbackQueue(post)
  }
  flush()
  window.addEventListener('online', flush)
  return () => window.removeEventListener('online', flush)
}

const songKey = (song: { title: string; artist: string }) =>
  `${song.artist.trim().toLowerCase()}|${song.title.trim().toLowerCase()}`

function loadRated(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RATED_KEY) ?? '{}')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {}
  } catch {
    return {}
  }
}

export const isSongRated = (song: { title: string; artist: string }) => songKey(song) in loadRated()

/** Remembers that this song was rated on this device (re-rating is still allowed). */
export function markSongRated(song: { title: string; artist: string }, now = Date.now()) {
  const entries = Object.entries({ ...loadRated(), [songKey(song)]: now })
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_RATED)
  try {
    localStorage.setItem(RATED_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Not important enough to surface.
  }
}
