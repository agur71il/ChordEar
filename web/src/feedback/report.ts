import type { SongData } from '../api/types'
import type { AppInfo, SongSession } from './context'
import { MAX_COMMENT } from './context'
import type { AppEvent } from './events'

/** What the user was looking at when reporting. */
export interface ReportSong {
  title: string
  artist: string
  lang: string
  durationMs?: number
  synced: boolean
  sources: { lyrics?: string; chords?: string }
  lineCount: number
  chordLineCount: number
}

/**
 * "Report a problem" (the ⚠️ button on every screen): an optional comment plus everything recent that helps debug,
 * without audio or personal data. Must match the 'report' kind in functions/src/feedback.ts.
 */
export interface ProblemReportPayload {
  kind: 'report'
  comment?: string
  ratings: Record<string, never>
  song?: ReportSong
  context: {
    /** Screen the report was sent from (home / listening / loading / search / song). */
    screen: string
    /** Message shown on the home screen (e.g. "song not found"), if any. */
    message?: string
    app: AppInfo
    /** Rolling log of the latest listens / song loads / errors on this device (feedback/events.ts). */
    events: AppEvent[]
    /** The song shown: where it came from, chord site URL and what the user changed. */
    songState?: {
      origin: string
      chordsUrl?: string
      unavailable?: string[]
      capo?: number
      key?: string
      chordSourcesTried: string[]
      provider?: string
      snapshot?: string
      micResyncs: number
      keyShift?: number
      keyOutcome?: string
    }
    lastSong?: { title: string; artist: string }
    counts: { recent: number; favorites: number; queuedRatings: number }
    storagePersisted?: boolean
    micPermission?: string
    debug: boolean
  }
  deviceId: string
  clientTs: string
}

const cap = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s)

export function reportSong(song: SongData): ReportSong {
  return {
    title: cap(song.title, 200) || '?',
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
  }
}

export function buildProblemReport(input: {
  comment: string
  screen: string
  message?: string
  song?: SongData
  session?: SongSession
  app: AppInfo
  events: AppEvent[]
  lastSong?: { title: string; artist: string }
  counts: { recent: number; favorites: number; queuedRatings: number }
  storagePersisted?: boolean
  micPermission?: string
  debug: boolean
  deviceId: string
  now?: Date
}): ProblemReportPayload {
  const comment = cap(input.comment.trim(), MAX_COMMENT)
  const { song, session } = input
  return {
    kind: 'report',
    ...(comment ? { comment } : {}),
    ratings: {},
    ...(song ? { song: reportSong(song) } : {}),
    context: {
      screen: input.screen,
      ...(input.message ? { message: cap(input.message, 300) } : {}),
      app: input.app,
      events: input.events.slice(-20),
      ...(song && session
        ? {
            songState: {
              origin: session.origin,
              ...(song.sources.chordsUrl ? { chordsUrl: cap(song.sources.chordsUrl, 300) } : {}),
              ...(song.sources.unavailable?.length ? { unavailable: song.sources.unavailable.slice(0, 10).map((s) => cap(s, 40)) } : {}),
              ...(song.capo ? { capo: song.capo } : {}),
              ...(song.key ? { key: cap(song.key, 10) } : {}),
              chordSourcesTried: session.chordSourcesTried.slice(-10).map((s) => cap(s, 40)),
              ...(session.recognition?.provider ? { provider: cap(session.recognition.provider, 40) } : {}),
              ...(session.recognition ? { snapshot: session.recognition.snapshot } : {}),
              micResyncs: session.micResyncs.length,
              ...(session.keyMatch ? { keyShift: session.keyMatch.shift } : {}),
              ...(session.keyMatch?.outcome ? { keyOutcome: cap(session.keyMatch.outcome, 20) } : {}),
            },
          }
        : {}),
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
