import type { AppInfo } from './context'
import { MAX_COMMENT } from './context'
import type { AppEvent } from './events'

/** Must match GENERAL_CATEGORIES in functions/src/feedback.ts. */
export const GENERAL_CATEGORIES = ['bug', 'idea', 'missing-song', 'other'] as const
export type GeneralCategory = (typeof GENERAL_CATEGORIES)[number]

export interface GeneralFeedbackPayload {
  kind: 'general'
  category: GeneralCategory
  comment: string
  context: {
    /** Screen the comment was written from. */
    screen: string
    app: AppInfo
    /** Rolling log of the latest listens / song loads / errors on this device (feedback/events.ts). */
    events: AppEvent[]
    /** The song opened most recently, if any. */
    lastSong?: { title: string; artist: string }
    counts: { recent: number; favorites: number; queuedRatings: number }
    /** Browser storage protection, microphone permission and debug mode, when known. */
    storagePersisted?: boolean
    micPermission?: string
    debug: boolean
  }
  ratings: Record<string, never>
  deviceId: string
  clientTs: string
}

const cap = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s)

export function buildGeneralFeedback(input: {
  category: GeneralCategory
  comment: string
  screen: string
  app: AppInfo
  events: AppEvent[]
  lastSong?: { title: string; artist: string }
  counts: { recent: number; favorites: number; queuedRatings: number }
  storagePersisted?: boolean
  micPermission?: string
  debug: boolean
  deviceId: string
  now?: Date
}): GeneralFeedbackPayload {
  return {
    kind: 'general',
    category: input.category,
    comment: cap(input.comment.trim(), MAX_COMMENT),
    ratings: {},
    context: {
      screen: input.screen,
      app: input.app,
      events: input.events.slice(-20),
      ...(input.lastSong ? { lastSong: { title: cap(input.lastSong.title, 200), artist: cap(input.lastSong.artist, 200) } } : {}),
      counts: input.counts,
      ...(input.storagePersisted !== undefined ? { storagePersisted: input.storagePersisted } : {}),
      ...(input.micPermission ? { micPermission: cap(input.micPermission, 20) } : {}),
      debug: input.debug,
    },
    deviceId: input.deviceId,
    clientTs: (input.now ?? new Date()).toISOString(),
  }
}

/** Best effort, never throws: storage persistence and microphone permission state. */
export async function browserState(): Promise<{ storagePersisted?: boolean; micPermission?: string }> {
  const state: { storagePersisted?: boolean; micPermission?: string } = {}
  try {
    if (navigator.storage?.persisted) state.storagePersisted = await navigator.storage.persisted()
  } catch {
    // ignore
  }
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' as PermissionName })
    if (status) state.micPermission = status.state
  } catch {
    // Safari doesn't support querying the microphone permission.
  }
  return state
}
