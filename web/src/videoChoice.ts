import type { Video } from './api/types'
import { songKey } from './songCache'

/**
 * The YouTube version per song – picked by the user, or found when the user asked to play along – used again the
 * next time it plays, without asking the server (each YouTube search costs a hundredth of the free daily quota).
 */
export const VIDEO_CHOICE_KEY = 'chordear.videoChoice'
const MAX_CHOICES = 500

type Choices = Record<string, Video & { savedAt: number }>

function load(): Choices {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(VIDEO_CHOICE_KEY) ?? '{}')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Choices) : {}
  } catch {
    return {}
  }
}

export function getVideoChoice(song: { title: string; artist: string }): Video | null {
  const entry = load()[songKey(song)]
  if (!entry || entry.provider !== 'youtube' || typeof entry.id !== 'string' || typeof entry.title !== 'string') return null
  return { provider: 'youtube', id: entry.id, title: entry.title, ...(entry.channel ? { channel: entry.channel } : {}), ...(entry.durationMs ? { durationMs: entry.durationMs } : {}) }
}

export function saveVideoChoice(song: { title: string; artist: string }, video: Video, now = Date.now()) {
  const choices = load()
  choices[songKey(song)] = { ...video, savedAt: now }
  const kept = Object.entries(choices)
    .sort((a, b) => b[1].savedAt - a[1].savedAt)
    .slice(0, MAX_CHOICES)
  try {
    localStorage.setItem(VIDEO_CHOICE_KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch {
    // Storage full: the choice just isn't remembered.
  }
}

/** YouTube video id from a pasted link (watch?v=, youtu.be/, shorts/, embed/, music.youtube) or a bare id. */
export function parseYouTubeId(text: string): string | null {
  const s = text.trim()
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '')
  let id: string | null = null
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? null
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v') ?? /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(url.pathname)?.[1] ?? null
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
}
