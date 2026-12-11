import type { SongData } from '../api/types'
import type { WavLevel } from '../audio/level'
import { isStandalone } from '../platform'

/** Rating categories, in dialog order. Must match RATING_KEYS in functions/src/feedback.ts. */
export const RATING_KEYS = ['detection', 'lyrics', 'sync', 'key', 'chords'] as const
export type RatingKey = (typeof RATING_KEYS)[number]
export type Ratings = Partial<Record<RatingKey, number>>

export interface RatingInput {
  ratings: Ratings
  comment: string
}

export type SongOrigin = 'mic' | 'search' | 'recent' | 'favorite'

/** How the song was identified by the microphone flow (App.listen). */
export interface RecognitionInfo {
  provider?: string
  offsetMs: number
  /** Which clip matched: '4s' / '7s' snapshot or the full '10s' clip. */
  snapshot: string
  /** Listening window (1 or 2). */
  attempt: number
  /** From tapping Listen to the match. */
  timeToMatchMs: number
  /** Number of /recognize calls in this listen. */
  recognizeCalls: number
  clip?: WavLevel
}

export interface ResyncInfo {
  /** New position − position before the re-sync (ms); null when the clock wasn't running. */
  driftMs: number | null
  /** Mic re-sync only: whether the clip matched the song. */
  matched?: boolean
}

/** Diagnostics about the song currently shown, owned by App and mutated as things happen. */
export interface SongSession {
  origin: SongOrigin
  recognition?: RecognitionInfo
  micResyncs: ResyncInfo[]
  /** Chord sources the user switched to via the ⋮ menu, in order. */
  chordSourcesTried: string[]
  /** Latest automatic / manual key detection (see audio/keyDetect.ts). */
  keyMatch?: KeyMatchInfo
  /** Genre from the recognizer or the store search (usage statistics only). */
  genre?: string
  /** Opened from a "Surprise me" draw. */
  surprise?: boolean
}

export interface KeyMatchInfo {
  /** Detected transposition of the sheet's chords (−6..+5). */
  shift: number
  confidence: number
  method: string
  frames: number
  /** Processing time of the last run (ms). */
  ms: number
  runs: number
  /** What triggered the last run: auto / resync / manual. */
  source: string
  /** What the screen did with it: applied / suggest / undone / accepted / same / unsure. */
  outcome?: string
}

export const newSession = (origin: SongOrigin, recognition?: RecognitionInfo): SongSession => ({
  origin,
  ...(recognition ? { recognition } : {}),
  micResyncs: [],
  chordSourcesTried: [],
})

/** What the song screen knows at rating time. */
export interface ScreenState {
  positionMs: number
  lineIndex: number
  paused: boolean
  transpose: number
  capo: number
  fontSize: number
  longPressResyncs: ResyncInfo[]
}

export interface AppInfo {
  version: string
  buildTime?: string
  gitSha?: string
  uiLang: string
  standalone: boolean
  platform: string
  userAgent: string
  screen: { w: number; h: number; dpr: number }
  viewport: { w: number; h: number }
  online: boolean
}

export interface FeedbackPayload {
  ratings: Ratings
  comment?: string
  song: {
    title: string
    artist: string
    lang: string
    durationMs?: number
    synced: boolean
    sources: { lyrics?: string; chords?: string }
    lineCount: number
    chordLineCount: number
  }
  context: {
    origin: SongOrigin
    recognition?: Omit<RecognitionInfo, 'clip'> & { clip?: WavLevel }
    keyMatch?: KeyMatchInfo
    playback: {
      positionMs: number
      lineIndex: number
      paused: boolean
      longPressResyncs: number
      longPressDriftMs: number[]
      micResyncs: number
      micResyncDriftMs: number[]
      micResyncMisses: number
    }
    settings: {
      transpose: number
      capo: number
      fontSize: number
      chordsSource?: string
      chordSourcesTried: string[]
      /** Capo / key the chord sheet states. */
      sheetCapo?: number
      sheetKey?: string
    }
    app: AppInfo
  }
  deviceId: string
  clientTs: string
}

const DEVICE_KEY = 'chordear.deviceId'
const MAX_LIST = 20
export const MAX_COMMENT = 1000

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/** Anonymous random id for this device (no personal data), so repeated reports can be grouped. */
export function deviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY)
    if (existing && /^[\w-]{1,64}$/.test(existing)) return existing
    const id = randomId()
    localStorage.setItem(DEVICE_KEY, id)
    return id
  } catch {
    return 'no-storage'
  }
}

const cap = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s)
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits

export function appInfo(uiLang: string): AppInfo {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  const uaPlatform = (nav as (Navigator & { userAgentData?: { platform?: string } }) | undefined)?.userAgentData?.platform
  const gitSha = import.meta.env.VITE_GIT_SHA || (typeof __GIT_SHA__ === 'string' ? __GIT_SHA__ : '')
  return {
    version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    ...(typeof __BUILD_TIME__ === 'string' ? { buildTime: __BUILD_TIME__ } : {}),
    ...(gitSha ? { gitSha: cap(gitSha, 40) } : {}),
    uiLang,
    standalone: isStandalone(),
    platform: cap(uaPlatform || nav?.platform || 'unknown', 40),
    userAgent: cap(nav?.userAgent ?? '', 400),
    screen: { w: window.screen?.width ?? 0, h: window.screen?.height ?? 0, dpr: round(window.devicePixelRatio || 1, 2) },
    viewport: { w: window.innerWidth, h: window.innerHeight },
    online: nav?.onLine ?? true,
  }
}

const drifts = (list: ResyncInfo[]) =>
  list.flatMap((r) => (r.driftMs === null ? [] : [Math.round(r.driftMs)])).slice(-MAX_LIST)

/** Everything sent with a rating; kept small (the server caps the body at 16 KB). */
export function buildFeedback(input: {
  rating: RatingInput
  song: SongData
  session: SongSession
  screen: ScreenState
  app: AppInfo
  deviceId: string
  now?: Date
}): FeedbackPayload {
  const { rating, song, session, screen, app } = input
  const ratings: Ratings = {}
  for (const key of RATING_KEYS) {
    const value = rating.ratings[key]
    if (value !== undefined && Number.isInteger(value) && value >= 1 && value <= 5) ratings[key] = value
  }
  const comment = cap(rating.comment.trim(), MAX_COMMENT)
  const recognition = session.recognition
  const micMatched = session.micResyncs.filter((r) => r.matched)
  return {
    ratings,
    ...(comment ? { comment } : {}),
    song: {
      title: cap(song.title, 200),
      artist: cap(song.artist, 200),
      lang: song.lang,
      ...(song.durationMs !== undefined ? { durationMs: Math.round(song.durationMs) } : {}),
      synced: song.synced,
      sources: {
        ...(song.sources.lyrics ? { lyrics: cap(song.sources.lyrics, 64) } : {}),
        ...(song.sources.chords ? { chords: cap(song.sources.chords, 64) } : {}),
      },
      lineCount: song.lines.length,
      chordLineCount: song.lines.filter((l) => l.segments.some((s) => s.chord)).length,
    },
    context: {
      origin: session.origin,
      ...(recognition
        ? {
            recognition: {
              ...(recognition.provider ? { provider: cap(recognition.provider, 40) } : {}),
              offsetMs: Math.round(recognition.offsetMs),
              snapshot: recognition.snapshot,
              attempt: recognition.attempt,
              timeToMatchMs: Math.round(recognition.timeToMatchMs),
              recognizeCalls: recognition.recognizeCalls,
              ...(recognition.clip
                ? {
                    clip: {
                      seconds: round(recognition.clip.seconds, 2),
                      rms: round(recognition.clip.rms, 4),
                      peak: round(recognition.clip.peak, 4),
                    },
                  }
                : {}),
            },
          }
        : {}),
      ...(session.keyMatch
        ? {
            keyMatch: {
              ...session.keyMatch,
              confidence: round(session.keyMatch.confidence, 3),
              method: cap(session.keyMatch.method, 20),
              source: cap(session.keyMatch.source, 20),
              ...(session.keyMatch.outcome ? { outcome: cap(session.keyMatch.outcome, 20) } : {}),
            },
          }
        : {}),
      playback: {
        positionMs: Math.round(screen.positionMs),
        lineIndex: screen.lineIndex,
        paused: screen.paused,
        longPressResyncs: screen.longPressResyncs.length,
        longPressDriftMs: drifts(screen.longPressResyncs),
        micResyncs: micMatched.length,
        micResyncDriftMs: drifts(micMatched),
        micResyncMisses: session.micResyncs.length - micMatched.length,
      },
      settings: {
        transpose: screen.transpose,
        capo: screen.capo,
        fontSize: screen.fontSize,
        ...(song.sources.chords ? { chordsSource: cap(song.sources.chords, 64) } : {}),
        chordSourcesTried: session.chordSourcesTried.slice(-MAX_LIST).map((s) => cap(s, 64)),
        ...(song.capo ? { sheetCapo: song.capo } : {}),
        ...(song.key ? { sheetKey: cap(song.key, 10) } : {}),
      },
      app,
    },
    deviceId: input.deviceId,
    clientTs: (input.now ?? new Date()).toISOString(),
  }
}
