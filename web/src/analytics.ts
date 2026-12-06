/**
 * Google Analytics for Firebase. Active only in production builds served from a real host (not localhost, so
 * unit and e2e tests never send anything) and only when the build has the web app config (`VITE_FIREBASE_*`).
 * The SDK is loaded lazily; events logged before it is ready are queued.
 */
import type { Analytics } from 'firebase/analytics'

export type AnalyticsValue = string | number | boolean
type Params = Record<string, AnalyticsValue | undefined>

// Google Analytics limits: event/param names ≤ 40 chars, string values ≤ 100 chars, ≤ 25 params per event.
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/
const MAX_VALUE = 100
const MAX_PARAMS = 25
const MAX_QUEUE = 50

let analytics: Analytics | null = null
let logEvent: typeof import('firebase/analytics').logEvent | null = null
let queue: Array<[string, Record<string, string | number>]> | null = []

function firebaseConfig() {
  const env = import.meta.env
  const config = {
    apiKey: env.VITE_FIREBASE_API_KEY,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
    measurementId: env.VITE_FIREBASE_MEASUREMENT_ID,
  }
  return Object.values(config).every(Boolean) ? (config as Record<keyof typeof config, string>) : null
}

const isLocalHost = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]'

export function toParams(params: Params): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || !NAME.test(key) || Object.keys(out).length >= MAX_PARAMS) continue
    out[key] = typeof value === 'string' ? value.slice(0, MAX_VALUE) : typeof value === 'boolean' ? String(value) : value
  }
  return out
}

/** Starts Analytics if this build/host should report; safe to call once at startup. */
export async function initAnalytics(): Promise<void> {
  const config = firebaseConfig()
  if (!import.meta.env.PROD || !config || isLocalHost(window.location.hostname)) {
    queue = null
    return
  }
  try {
    const [{ initializeApp }, sdk] = await Promise.all([import('firebase/app'), import('firebase/analytics')])
    if (!(await sdk.isSupported())) throw new Error('Analytics not supported')
    analytics = sdk.getAnalytics(initializeApp(config))
    sdk.setUserProperties(analytics, { app_version: __APP_VERSION__ })
    logEvent = sdk.logEvent
    const pending = queue ?? []
    queue = null
    for (const [name, params] of pending) logEvent(analytics, name, params)
  } catch {
    // Analytics is optional (offline, blocked by an ad blocker, unsupported browser).
    queue = null
  }
}

/** Logs an Analytics event (no-op when Analytics is off). */
export function trackEvent(name: string, params: Params = {}) {
  if (!NAME.test(name)) return
  const clean = toParams(params)
  if (analytics && logEvent) logEvent(analytics, name, clean)
  else if (queue && queue.length < MAX_QUEUE) queue.push([name, clean])
}

/** Logs a screen view (the app is a single page, so screens aren't separate URLs). */
export function trackScreen(screen: string) {
  trackEvent('screen_view', { firebase_screen: screen, firebase_screen_class: screen })
}
