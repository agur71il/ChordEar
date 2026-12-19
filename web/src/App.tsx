import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SyncClock, attachDetectedChords, recognizeChords, type ChromaFrame } from '@chordear/core'
import type { Api, Recognition, RecordFn, Recording, SearchResult, SongData, SongQuery, Video } from './api/types'
import { trackScreen } from './analytics'
import { ApiError } from './api/http'
import { accumulate, chromaFromRecording, detectKey } from './audio/keyDetect'
import { isSilent, wavLevel } from './audio/level'
import { CHORD_SOURCES } from './chordSources'
import { DebugPanel } from './components/DebugPanel'
import { HelperSheet, type HelperQuery, type HelperReason } from './components/HelperSheet'
import { addDebugEntry, isDebugEnabled } from './debug'
import {
  appInfo,
  buildFeedback,
  deviceId,
  newSession,
  type RatingInput,
  type RecognitionInfo,
  type ScreenState,
  type SongOrigin,
  type SongSession,
} from './feedback/context'
import {
  createFeedbackPoster,
  isSongRated,
  markSongRated,
  queuedFeedback,
  startFeedbackRetry,
  submitFeedback,
  type PostFeedback,
} from './feedback/queue'
import {
  MicError,
  TabCaptureError,
  captureTabAudio,
  liveMicrophone,
  primeAudioContext,
  tabCaptureSupported,
  type LiveInput,
  type TabCapture,
} from './hooks/recorder'
import { TunerScreen } from './screens/TunerScreen'
import { recentEvents, recordEvent } from './feedback/events'
import { browserState, buildGeneralFeedback, type GeneralCategory } from './feedback/general'
import { buildProblemReport } from './feedback/report'
import { ReportProblemDialog } from './components/ReportProblemDialog'
import { GeneralFeedbackDialog } from './components/GeneralFeedbackDialog'
import { ChatIcon, HelpIcon } from './components/BubbleIcons'
import { HelpScreen } from './screens/HelpScreen'
import { WarningIcon } from './components/WarningIcon'
import { useFavorites, type FavoriteSong } from './hooks/useFavorites'
import { useRecentSongs, type RecentSong } from './hooks/useRecentSongs'
import type { KeyMatchEvent, KeyOutcome } from './hooks/useSongKey'
import { micErrorMessage } from './micHelp'
import { MiniPlayer } from './player/MiniPlayer'
import { PlayerClockBridge } from './player/youtube'
import { HomeScreen } from './screens/HomeScreen'
import { ListeningScreen } from './screens/ListeningScreen'
import { LoadingScreen } from './screens/LoadingScreen'
import { getCachedSong, saveCachedSong, songKey } from './songCache'
import { getVideoChoice, saveVideoChoice } from './videoChoice'
import { VideoPickerDialog } from './components/VideoPickerDialog'
import { SearchScreen, type SearchSnapshot } from './screens/SearchScreen'
import { SongScreen } from './screens/SongScreen'
import type { SongFields } from './searchQuery'
import { reportPlayer } from './stats/reports'
import { createUsagePoster, type PostUsage } from './stats/usage'
import { useUsageStats } from './stats/useUsageStats'

/** Short, non-personal label of an error for the diagnostics log. */
function errorKind(error: unknown): string {
  if (error instanceof MicError) return `mic-${error.kind}`
  if (error instanceof ApiError) return `api-${error.kind}`
  return error instanceof Error ? error.name : 'unknown'
}

export const RECORD_MS = 10_000
export const LISTEN_ATTEMPTS = 2
/** When to try recognizing the audio captured so far, before the full clip is recorded. */
const SNAPSHOT_AT_MS = [4_000, 7_000]
/** Versions of a song tried in a row when YouTube won't play them here (the first one included). */
const MAX_VIDEO_TRIES = 3
/** Length of the "Detect key" recording. */
export const KEY_DETECT_MS = 8_000
/** Mic chunk length while creating chords; each chunk refines the chords of everything heard so far. */
export const GENERATE_CHUNK_MS = 8_000

/** Runs work when the browser is idle (after the song screen has rendered). */
const whenIdle = (fn: () => void) =>
  typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 1_000 }) : setTimeout(fn, 0)

type View =
  | { name: 'home'; message?: string }
  | { name: 'listening'; phase: 'recording' | 'identifying'; attempt?: number }
  /** Opening a known song (recent, favorite, typed name): looking it up. */
  | { name: 'loading'; title: string; artist: string }
  /** How to use the app (? in the top bar). */
  | { name: 'help' }
  /** Guitar tuner (listens to the microphone). */
  | { name: 'tuner' }
  | {
      name: 'search'
      initial?: Partial<SongFields>
      autoRun?: boolean
      /** Opened from the home screen's "Surprise me": draw 5 songs right away. */
      autoSurprise?: boolean
      snapshot?: SearchSnapshot
      /** Id of the result being opened. */
      opening?: string
      message?: string
    }
  | {
      name: 'song'
      song: SongData
      clock: SyncClock
      notice?: string
      session: SongSession
      rated: boolean
      keyMatch?: KeyMatchEvent
      detectingKey?: boolean
      resyncPhase?: 'recording' | 'recognizing'
      /** Played in the background; the clock is then a PlayerClockBridge. */
      video?: Video
      /** Looking up a recording to play along (started from the song screen). */
      videoLoading?: boolean
      /** Versions that would not play here, in a row (another one is tried up to MAX_VIDEO_TRIES). */
      videoTries?: number
      /** Listening to the song to create chords (no chord site had them). */
      generating?: boolean
      /** What the chord creation listens to: the microphone or the tab's own sound. */
      generatingFrom?: 'mic' | 'tab'
      /** Lyrics shown first; the chord sites are still being asked (the chords are added when found). */
      chordsPending?: boolean
    }

/** Where the helper ("fix the song") search applies the picked version. */
type HelperTarget =
  | { kind: 'song'; session: SongSession }
  | { kind: 'recognized'; clock: SyncClock; session: SongSession; recording: Recording; offsetMs: number }
  | { kind: 'new'; play: boolean }

interface HelperState {
  query: HelperQuery
  reason?: HelperReason
  current?: SongData
  target: HelperTarget
}

const missingPart = (song: SongData): HelperReason | undefined =>
  !song.sources.lyrics ? 'noLyrics' : !song.sources.chords ? 'noChords' : undefined

const helperQuery = ({ title, artist, durationMs }: { title: string; artist: string; durationMs?: number }) =>
  durationMs === undefined ? { title, artist } : { title, artist, durationMs }

interface Props {
  api: Api
  record: RecordFn
  now?: () => number
  debug?: boolean
  /** Sends a rating to the backend (default: POST /api/feedback). */
  postFeedback?: PostFeedback
  /** Records this tab's own sound (desktop Chrome / Edge only; default: undefined elsewhere). */
  captureTab?: () => Promise<TabCapture>
  /** Live microphone for the guitar tuner (injectable for tests). */
  liveInput?: LiveInput
  /** Sends the anonymous usage report of a song view (default: sendBeacon to /api/stats). */
  postUsage?: PostUsage
}

const defaultPostFeedback = createFeedbackPoster(import.meta.env.VITE_API_BASE ?? '')
const defaultPostUsage = createUsagePoster(import.meta.env.VITE_API_BASE ?? '')

export default function App({
  api,
  record,
  now = () => performance.now(),
  debug = isDebugEnabled(),
  postFeedback = defaultPostFeedback,
  captureTab = tabCaptureSupported() ? captureTabAudio : undefined,
  liveInput = liveMicrophone,
  postUsage = defaultPostUsage,
}: Props) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState<View>({ name: 'home' })
  const viewRef = useRef(view)
  viewRef.current = view
  const abortRef = useRef<AbortController | null>(null)
  const { recent, add: addRecent, remove: removeRecent, replace: replaceRecent } = useRecentSongs()
  const {
    favorites,
    toggle: toggleFavorite,
    remove: removeFavorite,
    isFavorite,
    replace: replaceFavorites,
  } = useFavorites()
  const importSongs = useCallback(
    (songs: { favorites: FavoriteSong[]; recent: RecentSong[] }) => {
      replaceFavorites(songs.favorites)
      replaceRecent(songs.recent)
    },
    [replaceFavorites, replaceRecent],
  )

  const errorMessage = useCallback(
    (error: unknown) => {
      if (error instanceof MicError) return micErrorMessage(error.kind, t)
      if (error instanceof ApiError && error.kind === 'rate-limited') return t('rateLimited')
      if (error instanceof ApiError && error.kind === 'network') return t('networkError')
      return t('error')
    },
    [t],
  )

  const [helper, setHelper] = useState<HelperState | null>(null)
  const showSong = useCallback(
    (
      song: SongData,
      clock: SyncClock,
      session: SongSession,
      extra: { video?: Video; notice?: string; chordsPending?: boolean } = {},
      autoHelper = true,
    ) => {
      addRecent(song)
      recordEvent('song', {
        origin: session.origin,
        title: song.title,
        artist: song.artist,
        lyrics: song.sources.lyrics,
        chords: song.sources.chords,
        synced: song.synced,
        lines: song.lines.length,
        chordLines: song.lines.filter((l) => l.segments.some((s) => s.chord)).length,
        snapshot: session.recognition?.snapshot,
        matchMs: session.recognition ? Math.round(session.recognition.timeToMatchMs) : undefined,
        video: extra.video ? true : undefined,
      })
      setView({ name: 'song', song, clock, session, rated: isSongRated(song), ...extra })
      // Only chords or only lyrics: offer the helper search right away.
      const reason = missingPart(song)
      if (autoHelper && reason && api.candidates && (session.origin === 'mic' || session.origin === 'search')) {
        setHelper({ query: helperQuery(song), reason, current: song, target: { kind: 'song', session } })
      }
    },
    [addRecent, api],
  )

  // Keep a local copy of every song shown (incl. source changes) so recent/favorite songs reopen instantly.
  const shownSong = view.name === 'song' ? view.song : null
  useEffect(() => {
    if (shownSong) whenIdle(() => saveCachedSong(shownSong, new Set(favorites.map(songKey))))
  }, [shownSong, favorites])

  // Anonymous usage statistics of the song on screen (stats/usage.ts): sent when the user leaves it.
  useUsageStats(
    view.name === 'song'
      ? {
          session: view.session,
          song: view.song,
          clock: view.clock,
          video: Boolean(view.video),
          generating: Boolean(view.generating),
          rated: view.rated,
          chordsPending: Boolean(view.chordsPending),
        }
      : null,
    postUsage,
    i18n.language,
    now,
  )

  // Ratings that couldn't be sent (offline / server down) are retried on start and when back online.
  useEffect(() => startFeedbackRetry(postFeedback), [postFeedback])

  const rate = useCallback(
    (song: SongData, session: SongSession, rating: RatingInput, screen: ScreenState) => {
      const payload = buildFeedback({ rating, song, session, screen, app: appInfo(i18n.language), deviceId: deviceId() })
      markSongRated(song)
      setView((v) => (v.name === 'song' && v.session === session ? { ...v, rated: true } : v))
      void submitFeedback(payload, postFeedback)
    },
    [i18n, postFeedback],
  )

  // Short confirmations ("thanks for the feedback", "report sent") at the bottom of any screen.
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null)
  const showToast = useCallback((text: string) => setToast((prev) => ({ id: (prev?.id ?? 0) + 1, text })), [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(timer)
  }, [toast])

  const sendGeneralFeedback = useCallback(
    async ({ category, comment }: { category: GeneralCategory; comment: string }) => {
      const browser = await browserState()
      const last = recent[0]
      const payload = buildGeneralFeedback({
        category,
        comment,
        screen: viewRef.current.name,
        app: appInfo(i18n.language),
        events: recentEvents(),
        ...(last ? { lastSong: { title: last.title, artist: last.artist } } : {}),
        counts: { recent: recent.length, favorites: favorites.length, queuedRatings: queuedFeedback().length },
        ...browser,
        debug,
        deviceId: deviceId(),
      })
      showToast(t('feedbackThanks'))
      void submitFeedback(payload, postFeedback)
    },
    [i18n, recent, favorites, debug, postFeedback, showToast, t],
  )
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const openFeedback = useCallback(() => setFeedbackOpen(true), [])

  // "Report a problem" (⚠️ on every screen): the comment is optional, the recent context is attached.
  const [reportOpen, setReportOpen] = useState(false)
  const sendReport = useCallback(
    async (comment: string) => {
      setReportOpen(false)
      const v = viewRef.current
      const browser = await browserState()
      const last = recent[0]
      const payload = buildProblemReport({
        comment,
        screen: v.name,
        ...(v.name === 'home' && v.message ? { message: v.message } : {}),
        ...(v.name === 'song' ? { song: v.song, session: v.session } : {}),
        app: appInfo(i18n.language),
        events: recentEvents(),
        ...(last ? { lastSong: { title: last.title, artist: last.artist } } : {}),
        counts: { recent: recent.length, favorites: favorites.length, queuedRatings: queuedFeedback().length },
        ...browser,
        debug,
        deviceId: deviceId(),
      })
      recordEvent('report', { screen: v.name, comment: comment.length > 0 })
      showToast(t('reportProblemSent'))
      void submitFeedback(payload, postFeedback)
    },
    [i18n, recent, favorites, debug, postFeedback, showToast, t],
  )
  const openReport = useCallback(() => setReportOpen(true), [])
  const closeReport = useCallback(() => setReportOpen(false), [])

  // Key matching runs in the background after the song is shown, on the clip(s) the mic recorded; frames of all
  // recordings of the song are kept so every re-sync refines the result.
  const keyFramesRef = useRef(new WeakMap<SongSession, ChromaFrame[]>())
  const runKeyMatch = useCallback(
    (
      session: SongSession,
      song: SongData,
      source: KeyMatchEvent['source'],
      clip?: { recording: Recording; songStartMs: number; timed: boolean },
    ) => {
      // Only for the same song (sheet) still on screen: a shift is relative to the sheet's chords.
      const publish = (keyMatch: KeyMatchEvent | undefined) =>
        setView((v) =>
          v.name === 'song' && v.session === session
            ? {
                ...v,
                ...(keyMatch && v.song === song ? { keyMatch } : {}),
                ...(source === 'manual' ? { detectingKey: false } : {}),
              }
            : v,
        )
      whenIdle(async () => {
        try {
          const started = performance.now()
          let frames = keyFramesRef.current.get(session) ?? []
          keyFramesRef.current.set(session, frames)
          const clipFrames = clip ? await chromaFromRecording(clip.recording.blob, clip.songStartMs) : []
          // A clip without a trustworthy song position (e.g. paused, never synced) is matched on its own, untimed.
          const timed = clip ? clip.timed : true
          if (clip?.timed) accumulate(frames, clipFrames)
          else if (clip) frames = clipFrames
          const result = detectKey(frames, song, timed)
          const ms = Math.round(performance.now() - started)
          session.keyMatch = {
            shift: result.bestShift,
            confidence: result.confidence,
            method: result.method,
            frames: result.frames,
            ms,
            runs: (session.keyMatch?.runs ?? 0) + 1,
            source,
            ...(session.keyMatch?.outcome ? { outcome: session.keyMatch.outcome } : {}),
          }
          if (debug) {
            console.info(
              `key match (${source}): shift ${result.bestShift}, confidence ${result.confidence.toFixed(2)}, ` +
                `${result.method}, ${result.frames} frames, ${ms} ms`,
            )
          }
          const event: KeyMatchEvent = { shift: result.bestShift, confidence: result.confidence, method: result.method, source }
          publish(result.method === 'none' && source !== 'manual' ? undefined : event)
        } catch {
          publish(source === 'manual' ? { shift: 0, confidence: 0, method: 'none', source } : undefined)
        }
      })
    },
    [debug],
  )

  const keyOutcome = useCallback((session: SongSession, outcome: KeyOutcome) => {
    if (session.keyMatch) session.keyMatch.outcome = outcome
  }, [])

  const detectKeyNow = useCallback(
    async (song: SongData, clock: SyncClock, session: SongSession) => {
      const update = (next: Partial<Extract<View, { name: 'song' }>>) =>
        setView((v) => (v.name === 'song' && v.session === session ? { ...v, ...next } : v))
      update({ detectingKey: true })
      try {
        const recording = await record(KEY_DETECT_MS)
        // Song position when the recording started; only meaningful while the clock runs on a mic-synced song.
        const songStartMs = clock.position() - (now() - recording.startedAt)
        const anchored = session.origin === 'mic' || session.micResyncs.some((r) => r.matched)
        runKeyMatch(session, song, 'manual', { recording, songStartMs, timed: anchored && clock.isRunning })
      } catch (error) {
        update({ detectingKey: false, notice: errorMessage(error) })
      }
    },
    [record, now, runKeyMatch, errorMessage],
  )

  /**
   * Creates chords for a song no chord site has: while the song plays (the clock runs), records in chunks – from the
   * mic, or (desktop Chrome / Edge) from this tab's own sound, with no room noise – recognizes chords on everything
   * heard so far and places them on the lyric lines. Runs until stopped, the user leaves the song or the song ends.
   * The result is kept like any song (local cache) with source 'generated'.
   */
  const generateRef = useRef<{ session: SongSession; abort: AbortController } | null>(null)
  const toggleGenerate = useCallback(
    async (session: SongSession, mode: 'mic' | 'tab' = 'mic') => {
      const running = generateRef.current?.session === session ? generateRef.current.abort : null
      const current = () => {
        const v = viewRef.current
        return v.name === 'song' && v.session === session ? v : null
      }
      const update = (next: (v: Extract<View, { name: 'song' }>) => Partial<Extract<View, { name: 'song' }>>) =>
        setView((v) => (v.name === 'song' && v.session === session ? { ...v, ...next(v) } : v))
      if (running) {
        running.abort()
        return
      }
      const start = current()
      if (!start) return
      if (!start.clock.isRunning) return update(() => ({ notice: t('generateNeedsPlaying') }))
      // The share prompt must open within the tap (before any await).
      const tabCapture = mode === 'tab' && captureTab ? captureTab() : null
      generateRef.current?.abort.abort()
      const abort = new AbortController()
      generateRef.current = { session, abort }
      // The lines as found (no chords), so every pass places chords from scratch.
      const base = start.song.sources.chords === 'generated' ? start.song.lines.map((l) => ({ ...l, segments: [{ text: l.text }], matched: false })) : start.song.lines
      const frames: ChromaFrame[] = []
      let chunks = 0
      let tab: TabCapture | null = null
      update(() => ({ generating: true, generatingFrom: mode, notice: t(mode === 'tab' ? 'generateTabPrompt' : 'generateListening') }))
      recordEvent('generateChords', { outcome: 'start', mode, title: start.song.title })
      try {
        if (tabCapture) {
          tab = await tabCapture
          if (abort.signal.aborted) return
          update(() => ({ notice: t('generateTabListening') }))
        }
        const recordChunk = tab ? tab.record : (ms: number, signal?: AbortSignal) => record(ms, signal)
        while (!abort.signal.aborted) {
          const v = current()
          if (!v || !v.clock.isRunning) break
          if (v.song.durationMs !== undefined && v.clock.position() >= v.song.durationMs) break
          const recording = await recordChunk(GENERATE_CHUNK_MS, abort.signal)
          const after = current()
          if (!after) break
          const songStartMs = after.clock.position() - (now() - recording.startedAt)
          frames.push(...(await chromaFromRecording(recording.blob, songStartMs)))
          chunks++
          const chords = recognizeChords(frames)
          const lines = attachDetectedChords(base, chords)
          update((cur) => ({
            song: { ...cur.song, lines, sources: { ...cur.song.sources, chords: 'generated', unavailable: undefined } },
            notice: undefined,
          }))
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          update(() => ({
            notice: error instanceof TabCaptureError ? t(`tabCapture_${error.kind}`) : errorMessage(error),
          }))
        }
      } finally {
        tab?.stop()
        if (generateRef.current?.abort === abort) generateRef.current = null
        update(() => ({ generating: false, generatingFrom: undefined }))
        recordEvent('generateChords', { outcome: 'stop', mode, chunks })
      }
    },
    [record, captureTab, now, t, errorMessage],
  )
  // Leaving the song (or opening another) stops creating chords and frees the mic.
  const shownSession = view.name === 'song' ? view.session : null
  useEffect(() => {
    if (generateRef.current && generateRef.current.session !== shownSession) generateRef.current.abort.abort()
  }, [shownSession])

  const listen = useCallback(async () => {
    abortRef.current?.abort()
    const abort = new AbortController()
    abortRef.current = abort
    let heardSomething = false
    const listenStartedAt = now()
    let recognizeCalls = 0
    try {
      // Like the Shazam app: if the first window doesn't match, keep listening once more before giving up.
      for (let attempt = 1; attempt <= LISTEN_ATTEMPTS; attempt++) {
        setView({ name: 'listening', phase: 'recording', attempt })
        // Progressive recognition: send snapshots of the clip so far (one request at a time), then the full
        // clip; the first match stops this recording early.
        const recordingAbort = new AbortController()
        const stopRecording = () => recordingAbort.abort()
        abort.signal.addEventListener('abort', stopRecording)
        let found = null as { match: Recognition; recording: Recording; info: RecognitionInfo } | null
        let pending = null as Promise<void> | null
        const identify = async (recording: Recording, label: string) => {
          const level = await wavLevel(recording.blob).catch(() => null)
          if (!isSilent(level)) heardSomething = true
          let match: Recognition | null
          try {
            recognizeCalls++
            match = await api.recognize(recording.blob)
          } catch (error) {
            if (debug) addDebugEntry(recording.blob, level, `${label}: error: ${String(error)}`)
            throw error
          }
          if (debug) {
            addDebugEntry(
              recording.blob,
              level,
              `${label}: ${match ? `match: ${match.title} – ${match.artist} @ ${match.offsetMs} ms` : 'no match'}`,
            )
          }
          if (abort.signal.aborted || found || !match) return
          const info: RecognitionInfo = {
            offsetMs: match.offsetMs,
            snapshot: label,
            attempt,
            timeToMatchMs: now() - listenStartedAt,
            recognizeCalls,
            ...(match.provider ? { provider: match.provider } : {}),
            ...(level ? { clip: level } : {}),
          }
          found = { match, recording, info }
          recordingAbort.abort()
        }
        let snapshotIndex = 0
        const onSnapshot = (recording: Recording) => {
          const label = `${(SNAPSHOT_AT_MS[snapshotIndex++] ?? RECORD_MS) / 1000}s`
          if (pending || found || abort.signal.aborted) return
          // A failed snapshot isn't fatal: the full clip still goes.
          pending = identify(recording, label)
            .catch(() => {})
            .finally(() => {
              pending = null
            })
        }
        try {
          let recording: Recording | null = null
          try {
            recording = await record(RECORD_MS, recordingAbort.signal, { onSnapshot, snapshotAtMs: SNAPSHOT_AT_MS })
          } catch (error) {
            if (!found) throw error
          }
          if (pending) await pending
          if (abort.signal.aborted) return
          if (!found && recording) {
            if (attempt === 1) setView({ name: 'listening', phase: 'identifying', attempt })
            await identify(recording, `${RECORD_MS / 1000}s`)
            if (abort.signal.aborted) return
          }
        } finally {
          abort.signal.removeEventListener('abort', stopRecording)
        }
        if (!found) continue
        const { match, recording, info } = found

        // Recognized: say which song, and look up lyrics and chords. A quick lyrics-only request runs alongside the
        // full one, so the lyrics can start while the chord sites are still being asked.
        setView({ name: 'loading', title: match.title, artist: match.artist })
        const query: SongQuery = {
          title: match.title,
          artist: match.artist,
          ...(match.durationMs ? { durationMs: match.durationMs } : {}),
        }
        const full = api.getSong(query)
        full.catch(() => {})
        const quick = api.getSong({ ...query, lyricsOnly: true }).catch(() => null)
        const first = await Promise.race([
          full.then(
            (song) => ({ kind: 'full' as const, song }),
            () => ({ kind: 'full' as const, song: undefined }),
          ),
          quick.then((song) => ({ kind: 'quick' as const, song })),
        ])
        if (abort.signal.aborted) return
        const clock = new SyncClock(now)
        clock.anchorFromRecognition(match.offsetMs, recording.startedAt)
        // Calls made after the match (an in-flight snapshot) count too.
        const session = newSession('mic', { ...info, recognizeCalls })
        if (match.genre) session.genre = match.genre
        const lyricsFirst = first.kind === 'quick' ? first.song : null
        if (lyricsFirst?.sources.lyrics && lyricsFirst.lines.length > 0 && !lyricsFirst.sources.chords) {
          // Lyrics now; the chords are added to the playing song when the full request brings them.
          showSong(lyricsFirst, clock, session, { chordsPending: true }, false)
          recordEvent('chordsPending', { title: match.title })
          void full
            .catch(() => null)
            .then((song) => {
              const v = viewRef.current
              // Only if the same song is still on screen as it was shown (not switched by the user meanwhile).
              if (abort.signal.aborted || v.name !== 'song' || v.session !== session || v.song !== lyricsFirst) {
                return
              }
              const withChords = song?.sources.chords && song.sources.lyrics ? song : null
              recordEvent('chordsLater', { found: !!withChords, chords: song?.sources.chords })
              setView((cur) =>
                cur.name === 'song' && cur.session === session && cur.song === lyricsFirst
                  ? { ...cur, song: withChords ?? song ?? cur.song, chordsPending: false }
                  : cur,
              )
              if (withChords) {
                addRecent(withChords)
                runKeyMatch(session, withChords, 'auto', { recording, songStartMs: match.offsetMs, timed: true })
              }
            })
          return
        }
        // A cached complete song comes back on the quick request too; otherwise wait for the full one.
        const song = lyricsFirst?.sources.chords ? lyricsFirst : first.kind === 'full' && first.song !== undefined ? first.song : await full
        if (abort.signal.aborted) return
        if (!song) {
          recordEvent('listen', { outcome: 'no-song-data', title: match.title, artist: match.artist, snapshot: info.snapshot })
          if (!api.candidates) {
            return setView({ name: 'home', message: t('noSongData', { title: match.title, artist: match.artist }) })
          }
          // Keep the recognition's sync for whatever version the user picks in the helper search.
          setView({ name: 'home', message: t('noSongData', { title: match.title, artist: match.artist }) })
          return setHelper({
            query: helperQuery(match),
            reason: 'notFound',
            target: { kind: 'recognized', clock, session, recording, offsetMs: match.offsetMs },
          })
        }

        // Straight to the song, even with lyrics or chords missing (the ⋮ menu offers the helper search).
        showSong(song, clock, session, {}, false)
        // The clip that matched starts at match.offsetMs in the song: check the sheet's key against it.
        return runKeyMatch(session, song, 'auto', { recording, songStartMs: match.offsetMs, timed: true })
      }
      recordEvent('listen', { outcome: heardSomething ? 'no-match' : 'silent', calls: recognizeCalls })
      setView({ name: 'home', message: heardSomething ? t('notFound') : t('micSilent') })
    } catch (error) {
      if (abort.signal.aborted) return
      recordEvent('listen', { outcome: 'error', error: errorKind(error) })
      setView({ name: 'home', message: errorMessage(error) })
    }
  }, [api, record, now, t, showSong, errorMessage, debug, runKeyMatch, addRecent])

  const resync = useCallback(
    async (song: SongData, clock: SyncClock, session: SongSession) => {
      const current = () => {
        const v = viewRef.current
        return v.name === 'song' && v.session === session ? v : null
      }
      const start = current()
      if (!start || start.resyncPhase) return
      const update = (next: Partial<Extract<View, { name: 'song' }>>) =>
        setView((v) => (v.name === 'song' && v.session === session ? { ...v, ...next } : v))
      update({ resyncPhase: 'recording', notice: undefined })
      try {
        const recording = await record(5_000)
        if (!current()) return
        update({ resyncPhase: 'recognizing' })
        const match = await api.recognize(recording.blob)
        if (!current()) return
        if (match && match.title === song.title) {
          session.micResyncs.push({ driftMs: clock.anchorFromRecognition(match.offsetMs, recording.startedAt), matched: true })
          runKeyMatch(session, song, 'resync', { recording, songStartMs: match.offsetMs, timed: true })
        } else {
          session.micResyncs.push({ driftMs: null, matched: false })
        }
      } catch (error) {
        recordEvent('resync', { outcome: 'error', error: errorKind(error) })
        update({ notice: errorMessage(error) })
      } finally {
        update({ resyncPhase: undefined })
      }
    },
    [api, record, runKeyMatch, errorMessage],
  )

  const openQuery = useCallback(
    async (query: SongQuery, origin: SongOrigin) => {
      abortRef.current?.abort()
      const abort = new AbortController()
      abortRef.current = abort
      setView({ name: 'loading', title: query.title, artist: query.artist })
      try {
        const song = await api.getSong(query)
        if (abort.signal.aborted) return
        if (!song) {
          recordEvent('open', { outcome: 'not-found', origin, title: query.title, artist: query.artist })
          return setView({ name: 'home', message: t('notFound') })
        }
        const clock = new SyncClock(now)
        clock.seek(0)
        showSong(song, clock, newSession(origin))
      } catch (error) {
        if (abort.signal.aborted) return
        recordEvent('open', { outcome: 'error', origin, error: errorKind(error), title: query.title })
        setView({ name: 'home', message: errorMessage(error) })
      }
    },
    [api, now, t, showSong, errorMessage],
  )

  /** The version of the song stored on this device, else the server's (a YouTube search only the first time ever). */
  const lookupVideo = useCallback(
    (song: { title: string; artist: string; durationMs?: number }): Promise<Video | null> => {
      const stored = getVideoChoice(song)
      if (stored) return Promise.resolve(stored)
      return api.video ? api.video(helperQuery(song)).catch(() => null) : Promise.resolve(null)
    },
    [api],
  )

  /** Opens a song found by the search (or the helper search), optionally playing it in the background. */
  const startSong = useCallback(
    async (
      song: SongData,
      play: boolean,
      signal: AbortSignal,
      videoLookup?: Promise<Video | null>,
      found?: Pick<SearchResult, 'genre' | 'source'>,
    ) => {
      const video = play && api.video ? await (videoLookup ?? lookupVideo(song)) : null
      if (signal.aborted) return
      if (video) saveVideoChoice(song, video)
      const clock = play ? new PlayerClockBridge(now) : new SyncClock(now)
      clock.seek(0)
      const session = newSession('search')
      if (found?.genre) session.genre = found.genre
      if (found?.source === 'surprise') session.surprise = true
      showSong(song, clock, session, play ? (video ? { video } : { notice: t('noVideo') }) : {})
    },
    [api, now, t, showSong, lookupVideo],
  )

  const search = useCallback(() => {
    abortRef.current?.abort()
    setView({ name: 'search' })
  }, [])

  const surpriseMe = useCallback(() => {
    abortRef.current?.abort()
    setView({ name: 'search', autoSurprise: true })
  }, [])

  const openTuner = useCallback(() => {
    abortRef.current?.abort()
    // Inside the tap: iOS only lets the audio start from a user gesture.
    primeAudioContext()
    setView({ name: 'tuner' })
  }, [])

  const openHelp = useCallback(() => {
    abortRef.current?.abort()
    setView({ name: 'help' })
  }, [])

  const openResult = useCallback(
    async (result: SearchResult, play: boolean) => {
      abortRef.current?.abort()
      const abort = new AbortController()
      abortRef.current = abort
      const update = (next: Partial<Extract<View, { name: 'search' }>>) =>
        setView((v) => (v.name === 'search' ? { ...v, ...next } : v))
      update({ opening: result.id, message: undefined })
      const query = helperQuery(result)
      try {
        // The video lookup runs alongside the song lookup.
        const videoLookup = play && api.video ? lookupVideo(result) : undefined
        const song = await api.getSong(query)
        if (abort.signal.aborted) return
        if (!song) {
          update({ opening: undefined })
          return setHelper({ query, reason: 'notFound', target: { kind: 'new', play } })
        }
        await startSong(song, play, abort.signal, videoLookup, result)
      } catch (error) {
        if (abort.signal.aborted) return
        update({ opening: undefined, message: errorMessage(error) })
      }
    },
    [api, startSong, errorMessage, lookupVideo],
  )

  const cancelOpen = useCallback(() => {
    abortRef.current?.abort()
    setView((v) => (v.name === 'search' ? { ...v, opening: undefined } : v))
  }, [])

  const closeHelper = useCallback(() => setHelper(null), [])

  const saveSearchSnapshot = useCallback((snapshot: SearchSnapshot) => {
    setView((v) => (v.name === 'search' ? { ...v, snapshot } : v))
  }, [])

  const applyHelper = useCallback(
    (state: HelperState, song: SongData) => {
      setHelper(null)
      const { target } = state
      if (target.kind === 'song') {
        const parts = [
          song.sources.chords
            ? t('helperSourceChords', { name: CHORD_SOURCES.find((s) => s.id === song.sources.chords)?.name ?? song.sources.chords })
            : null,
          song.sources.lyrics ? t('helperSourceLyrics', { name: song.sources.lyrics }) : null,
        ].filter(Boolean)
        addRecent(song)
        // Same clock: the sync (recognition / player / long-press) carries over to the new version.
        setView((v) =>
          v.name === 'song' && v.session === target.session
            ? { ...v, song, notice: parts.length ? t('helperApplied', { sources: parts.join(', ') }) : undefined }
            : v,
        )
        if (keyFramesRef.current.get(target.session)?.length) runKeyMatch(target.session, song, 'auto')
      } else if (target.kind === 'recognized') {
        showSong(song, target.clock, target.session, {}, false)
        runKeyMatch(target.session, song, 'auto', {
          recording: target.recording,
          songStartMs: target.offsetMs,
          timed: true,
        })
      } else {
        abortRef.current?.abort()
        const abort = new AbortController()
        abortRef.current = abort
        void startSong(song, target.play, abort.signal)
      }
    },
    [t, addRecent, runKeyMatch, showSong, startSong],
  )

  const helperNewSearch = useCallback((fields: SongFields) => {
    setHelper(null)
    abortRef.current?.abort()
    setView({ name: 'search', initial: fields, autoRun: true })
  }, [])

  const findOther = useCallback(
    (song: SongData, session: SongSession) =>
      setHelper({ query: helperQuery(song), current: song, target: { kind: 'song', session } }),
    [],
  )

  /**
   * Plays `video` in the background from the current position (replacing a video already playing).
   * The player (MiniPlayer) seeks to this position and starts playing once it is ready.
   */
  const playVideo = useCallback(
    (song: SongData, clock: SyncClock, session: SongSession, video: Video, outcome: 'found' | 'chosen' | 'picked' | 'fallback') => {
      recordEvent('playAlong', { outcome, title: song.title, videoId: video.id })
      setView((v) => {
        if (v.name !== 'song' || v.session !== session || v.clock !== clock) return v
        const bridge = new PlayerClockBridge(now)
        bridge.seek(clock.position())
        if (!clock.isRunning) bridge.pause()
        return { ...v, clock: bridge, video, videoLoading: false, notice: undefined, ...(outcome === 'fallback' ? {} : { videoTries: undefined }) }
      })
    },
    [now],
  )

  /** Videos that would not play here this session, so another version is tried instead. */
  const failedVideos = useRef(new Set<string>())
  /**
   * The video can't play here (the owner allows no embedding, or the player failed): try the next version of the
   * song (up to MAX_VIDEO_TRIES; a version that plays is remembered for the song), else the chords follow the clock.
   * Each failure is logged with its error code.
   */
  const playerUnavailable = useCallback(
    async (session: SongSession, reason: 'blocked' | 'error', code?: number) => {
      const current = viewRef.current
      if (current.name !== 'song' || current.session !== session || !current.video) return
      const { song, video: failed } = current
      failedVideos.current.add(failed.id)
      reportPlayer(reason, { videoId: failed.id, title: song.title, ...(code !== undefined ? { code } : {}) }, i18n.language)
      const giveUp = () =>
        setView((v) =>
          v.name === 'song' && v.session === session
            ? { ...v, video: undefined, notice: t(reason === 'blocked' ? 'videoBlocked' : 'videoError') }
            : v,
        )
      // The server picks the next version and keeps it for the song instead of the one that failed.
      const replacement = api.video
        ? await api.video({ ...helperQuery(song), exclude: [...failedVideos.current].slice(-10) }).catch(() => null)
        : null
      const others = replacement && !failedVideos.current.has(replacement.id) ? [replacement] : []
      const v = viewRef.current
      if (v.name !== 'song' || v.session !== session) return
      const triesForSong = (current.videoTries ?? 0) + 1
      const next = triesForSong < MAX_VIDEO_TRIES ? others[0] : undefined
      if (!next) {
        reportPlayer('none-left', { videoId: failed.id, title: song.title }, i18n.language)
        return giveUp()
      }
      reportPlayer('switched', { videoId: next.id, title: song.title }, i18n.language)
      saveVideoChoice(song, next)
      playVideo(song, v.clock, session, next, 'fallback')
      setView((w) => (w.name === 'song' && w.session === session ? { ...w, videoTries: triesForSong, notice: t('videoSwitched') } : w))
    },
    [api, t, i18n, playVideo],
  )

  /**
   * Starts / stops background playback of the song on the song screen (whatever opened it: mic, search, recent).
   * The player takes over from the current position, so a mic-synced song keeps its place.
   */
  const togglePlayAlong = useCallback(
    async (song: SongData, clock: SyncClock, session: SongSession, active: boolean) => {
      const sameSong = (v: View): v is Extract<View, { name: 'song' }> => v.name === 'song' && v.session === session
      if (active) {
        const plain = new SyncClock(now)
        plain.seek(clock.position())
        if (!clock.isRunning) plain.pause()
        recordEvent('playAlong', { outcome: 'stopped', title: song.title })
        return setView((v) => (sameSong(v) ? { ...v, clock: plain, video: undefined, videoTries: undefined } : v))
      }
      if (!api.video) return
      const chosen = getVideoChoice(song)
      if (chosen) return playVideo(song, clock, session, chosen, 'chosen')
      setView((v) => (sameSong(v) ? { ...v, videoLoading: true, notice: undefined } : v))
      const video = await api.video(helperQuery(song)).catch(() => null)
      if (!video) {
        recordEvent('playAlong', { outcome: 'no-video', title: song.title })
        return setView((v) => (sameSong(v) && v.clock === clock ? { ...v, videoLoading: false, notice: t('noVideo') } : v))
      }
      saveVideoChoice(song, video)
      playVideo(song, clock, session, video, 'found')
    },
    [api, now, t, playVideo],
  )

  const [videoPicker, setVideoPicker] = useState<{ song: SongData; clock: SyncClock; session: SongSession } | null>(null)
  const pickVideo = useCallback(
    (video: Video) => {
      if (!videoPicker) return
      const { song, clock, session } = videoPicker
      setVideoPicker(null)
      saveVideoChoice(song, video)
      playVideo(song, clock, session, video, 'picked')
    },
    [videoPicker, playVideo],
  )
  const closeVideoPicker = useCallback(() => setVideoPicker(null), [])
  const loadVideos = useCallback(
    () => (videoPicker && api.videos ? api.videos(helperQuery(videoPicker.song)) : Promise.resolve([])),
    [api, videoPicker],
  )

  const openSaved = useCallback(
    ({ title, artist, durationMs }: RecentSong, origin: SongOrigin) => {
      const cached = getCachedSong({ title, artist })
      if (!cached) return void openQuery(durationMs === undefined ? { title, artist } : { title, artist, durationMs }, origin)
      abortRef.current?.abort()
      recordEvent('open', { outcome: 'cache', origin, title, artist })
      const clock = new SyncClock(now)
      clock.seek(0)
      showSong(cached, clock, newSession(origin))
    },
    [openQuery, now, showSong],
  )
  const openRecent = useCallback((song: RecentSong) => openSaved(song, 'recent'), [openSaved])
  const openFavorite = useCallback((song: RecentSong) => openSaved(song, 'favorite'), [openSaved])

  const changeSource = useCallback(
    async (song: SongData, clock: SyncClock, session: SongSession, chordsSource: string) => {
      const name = CHORD_SOURCES.find((s) => s.id === chordsSource)?.name ?? chordsSource
      session.chordSourcesTried.push(chordsSource)
      // Only touch the view if the user is still on this song.
      const update = (next: (v: Extract<View, { name: 'song' }>) => View) =>
        setView((v) => (v.name === 'song' && v.clock === clock ? next(v) : v))
      update((v) => ({ ...v, notice: undefined }))
      try {
        const query: SongQuery = { title: song.title, artist: song.artist, chordsSource }
        if (song.durationMs !== undefined) query.durationMs = song.durationMs
        const next = await api.getSong(query)
        if (next) {
          update((v) => ({ ...v, song: next, notice: undefined }))
          // Check the new sheet's key against what the mic already heard.
          if (keyFramesRef.current.get(session)?.length) runKeyMatch(session, next, 'auto')
        } else update((v) => ({ ...v, notice: t('sourceUnavailable', { name }) }))
      } catch (error) {
        update((v) => ({ ...v, notice: errorMessage(error) }))
      }
    },
    [api, t, errorMessage, runKeyMatch],
  )

  /** Back to the home screen from anywhere (cancels listening/loading). */
  const goHome = useCallback(() => {
    abortRef.current?.abort()
    setHelper(null)
    setVideoPicker(null)
    setView({ name: 'home' })
  }, [])

  const [navigationId] = useState(() => crypto.randomUUID())
  const navigationRef = useRef<{ entries: View[]; index: number; goingHome: boolean }>({
    entries: [],
    index: 0,
    goingHome: false,
  })
  const screen = view.name
  useEffect(() => {
    trackScreen(screen)
  }, [screen])
  useLayoutEffect(() => {
    const navigation = navigationRef.current
    const previous = navigation.entries[navigation.index]
    if (!previous) {
      navigation.entries = [view]
      window.history.replaceState({ chordear: navigationId, index: 0 }, '')
      return
    }
    const sameScreen = previous.name === view.name &&
      (previous.name !== 'song' || view.name !== 'song' || previous.session === view.session)
    if (sameScreen) {
      navigation.entries[navigation.index] = view
      return
    }
    if (previous.name === 'song') previous.clock.pause()
    if (view.name === 'home') {
      const distance = navigation.index
      navigation.entries[0] = view
      navigation.index = 0
      navigation.goingHome = distance > 0
      if (distance > 0) window.history.go(-distance)
      return
    }
    // Recording/loading are temporary screens, not destinations to replay with Back.
    const replace = previous.name === 'listening' || previous.name === 'loading'
    if (!replace) navigation.index++
    navigation.entries.splice(navigation.index, navigation.entries.length, view)
    const state = { chordear: navigationId, index: navigation.index }
    if (replace) window.history.replaceState(state, '')
    else window.history.pushState(state, '')
  }, [view, navigationId])
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const navigation = navigationRef.current
      if (navigation.goingHome) {
        navigation.goingHome = false
        return
      }
      const state: unknown = event.state
      if (!state || typeof state !== 'object' || !('chordear' in state) ||
        state.chordear !== navigationId || !('index' in state) || typeof state.index !== 'number') return
      const saved = navigation.entries[state.index]
      if (!saved) return
      abortRef.current?.abort()
      setHelper(null)
      setVideoPicker(null)
      const leaving = viewRef.current
      if (leaving.name === 'song') leaving.clock.pause()
      navigation.index = state.index
      if (saved.name === 'search') setView({ ...saved, opening: undefined })
      else if (saved.name === 'song') {
        setView({
          ...saved,
          resyncPhase: undefined,
          detectingKey: false,
          generating: false,
          videoLoading: false,
        })
      } else if (saved.name === 'listening' || saved.name === 'loading') setView({ name: 'home' })
      else setView(saved)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [navigationId])

  const toggleLanguage = () => void i18n.changeLanguage(i18n.language === 'he' ? 'en' : 'he')

  const body = useMemo(() => {
    switch (view.name) {
      case 'home':
        return (
          <HomeScreen
            onListen={listen}
            onSearch={search}
            message={view.message}
            recent={recent}
            onOpenRecent={openRecent}
            onRemoveRecent={removeRecent}
            favorites={favorites}
            onOpenFavorite={openFavorite}
            onRemoveFavorite={removeFavorite}
            onToggleFavorite={toggleFavorite}
            onImportSongs={importSongs}
            onSurprise={surpriseMe}
            onTuner={openTuner}
          />
        )
      case 'listening':
        return (
          <ListeningScreen
            key={view.attempt ?? 1}
            durationMs={RECORD_MS}
            phase={view.phase}
            attempt={view.attempt ?? 1}
            onCancel={goHome}
          />
        )
      case 'loading':
        return <LoadingScreen title={view.title} artist={view.artist} onCancel={goHome} />
      case 'help':
        return <HelpScreen onClose={goHome} />
      case 'tuner':
        return <TunerScreen input={liveInput} onClose={goHome} />
      case 'search':
        return (
          <SearchScreen
            key={`${view.autoSurprise ? 'surprise' : ''}\u0000${view.initial?.title ?? ''}\u0000${view.initial?.artist ?? ''}`}
            search={(query) => (api.search ? api.search(query) : Promise.resolve([]))}
            fetchSurprise={api.surprise ? (query) => api.surprise!(query) : undefined}
            initial={view.initial}
            snapshot={view.snapshot}
            onSnapshot={saveSearchSnapshot}
            autoRun={view.autoRun}
            autoSurprise={view.autoSurprise}
            opening={view.opening}
            onCancelOpen={cancelOpen}
            message={view.message}
            onOpen={(result) => void openResult(result, false)}
            onHelper={
              api.candidates
                ? (fields) => setHelper({ query: fields, target: { kind: 'new', play: false } })
                : undefined
            }
            onBack={goHome}
            errorMessage={errorMessage}
          />
        )
      case 'song':
        return (
          <SongScreen
            song={view.song}
            clock={view.clock}
            onBack={goHome}
            onReport={openReport}
            notice={view.notice}
            chordsPending={view.chordsPending}
            onResync={() => void resync(view.song, view.clock, view.session)}
            resyncPhase={view.resyncPhase}
            onChangeSource={(id) => void changeSource(view.song, view.clock, view.session, id)}
            favorite={isFavorite(view.song)}
            onToggleFavorite={() => toggleFavorite(view.song)}
            onRate={(rating, screen) => rate(view.song, view.session, rating, screen)}
            rated={view.rated}
            keyMatch={view.keyMatch}
            onKeyOutcome={(outcome) => keyOutcome(view.session, outcome)}
            onDetectKey={() => void detectKeyNow(view.song, view.clock, view.session)}
            detectingKey={view.detectingKey ?? false}
            micOn={(view.generating && view.generatingFrom === 'mic') || (view.detectingKey ?? false)}
            onFindOther={api.candidates ? () => findOther(view.song, view.session) : undefined}
            generate={
              !view.song.sources.chords || view.song.sources.chords === 'generated'
                ? {
                    active: view.generating ?? false,
                    onToggle: () => void toggleGenerate(view.session),
                    // The song's sound is in this tab only while it plays in the background.
                    onToggleTab:
                      captureTab && view.video ? () => void toggleGenerate(view.session, 'tab') : undefined,
                  }
                : undefined
            }
            playAlong={
              api.video
                ? {
                    active: Boolean(view.video),
                    loading: view.videoLoading ?? false,
                    onToggle: () => void togglePlayAlong(view.song, view.clock, view.session, Boolean(view.video)),
                    onChoose: api.videos
                      ? () => setVideoPicker({ song: view.song, clock: view.clock, session: view.session })
                      : undefined,
                  }
                : undefined
            }
          />
        )
    }
  }, [view, api, listen, search, goHome, resync, recent, openRecent, removeRecent, openFavorite, changeSource, favorites, removeFavorite, isFavorite, toggleFavorite, importSongs, rate, keyOutcome, detectKeyNow, openResult, errorMessage, findOther, togglePlayAlong, toggleGenerate, captureTab, openReport, cancelOpen, surpriseMe, openTuner, liveInput, saveSearchSnapshot])

  return (
    <div className="app">
      {/* The song page has its own header row with the logo, actions and ⚠️ (SongScreen). */}
      {view.name !== 'song' && (
        <nav className="topbar">
          <h1 className="logo">
            <button type="button" className="logo-button" onClick={goHome} aria-label={t('logoHome')}>
              <img className="logo-icon" src="/pwa-icon.svg" width="32" height="32" alt="" />
              <span className="logo-text">{t('appName')}</span>
            </button>
          </h1>
          <div className="topbar-actions">
            <button
              type="button"
              className="report-button bubble-button"
              onClick={openFeedback}
              aria-label={t('generalFeedbackButton')}
              title={t('generalFeedbackButton')}
            >
              <ChatIcon />
            </button>
            <button
              type="button"
              className="report-button bubble-button"
              onClick={openHelp}
              aria-label={t('help')}
              title={t('help')}
              aria-pressed={view.name === 'help'}
            >
              <HelpIcon />
            </button>
            <button
              type="button"
              className="report-button"
              onClick={openReport}
              aria-label={t('reportProblem')}
              title={t('reportProblem')}
            >
              <WarningIcon />
            </button>
            <button type="button" className="lang" onClick={toggleLanguage} aria-label={t('switchLanguage')}>
              <span className="lang-long">{t('switchLanguage')}</span>
              <span className="lang-short" aria-hidden="true">
                {t('switchLanguageShort')}
              </span>
            </button>
          </div>
        </nav>
      )}
      {body}
      {view.name === 'song' && view.video && view.clock instanceof PlayerClockBridge && (
        <MiniPlayer
          key={view.video.id}
          video={view.video}
          clock={view.clock}
          onUnavailable={(reason, code) => void playerUnavailable(view.session, reason, code)}
        />
      )}
      {helper && (
        <HelperSheet
          api={api}
          initial={helper.query}
          current={helper.current}
          reason={helper.reason}
          onApply={(song) => applyHelper(helper, song)}
          onClose={closeHelper}
          onNewSearch={helperNewSearch}
          errorMessage={errorMessage}
        />
      )}
      {videoPicker && view.name === 'song' && view.session === videoPicker.session && (
        <VideoPickerDialog
          load={loadVideos}
          currentId={view.video?.id ?? getVideoChoice(videoPicker.song)?.id}
          onPick={pickVideo}
          onClose={closeVideoPicker}
          errorMessage={errorMessage}
        />
      )}
      {debug && view.name === 'home' && <DebugPanel />}
      {reportOpen && <ReportProblemDialog onSubmit={(comment) => void sendReport(comment)} onClose={closeReport} />}
      {feedbackOpen && (
        <GeneralFeedbackDialog
          onClose={() => setFeedbackOpen(false)}
          onSubmit={(input) => {
            setFeedbackOpen(false)
            void sendGeneralFeedback(input)
          }}
        />
      )}
      {toast && (
        <p key={toast.id} className="toast" role="status">
          {toast.text}
        </p>
      )}
    </div>
  )
}
