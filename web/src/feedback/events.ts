import { trackEvent } from '../analytics'

/**
 * A small rolling log of what happened recently on this device (listen results, song loads, errors), sent with
 * general comments so a report like "it didn't find my song" can be debugged later. No audio, no personal data.
 */
export const EVENTS_KEY = 'chordear.events'
const MAX_EVENTS = 20
const MAX_TEXT = 120

export type EventValue = string | number | boolean
export interface AppEvent {
  /** Seconds since the epoch (compact). */
  t: number
  type: string
  [key: string]: EventValue
}

const cap = (v: EventValue): EventValue => (typeof v === 'string' && v.length > MAX_TEXT ? v.slice(0, MAX_TEXT) : v)

export function recentEvents(): AppEvent[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(EVENTS_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((e): e is AppEvent => typeof e === 'object' && e !== null && typeof e.type === 'string')
      : []
  } catch {
    return []
  }
}

/** Appends an event (also sent to Analytics); keeps the last {@link MAX_EVENTS}. Values must be short scalars. */
export function recordEvent(type: string, data: Record<string, EventValue | undefined> = {}, now = Date.now()) {
  trackEvent(type, data)
  const event: AppEvent = { t: Math.round(now / 1000), type: String(cap(type)) }
  for (const [key, value] of Object.entries(data)) {
    // Keys must stay valid for the server's context validation.
    if (value !== undefined && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) event[key] = cap(value)
  }
  try {
    localStorage.setItem(EVENTS_KEY, JSON.stringify([...recentEvents(), event].slice(-MAX_EVENTS)))
  } catch {
    // Diagnostics only.
  }
}
