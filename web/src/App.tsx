import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SyncClock } from '@chordear/core'
import type { Api, Recognition, RecordFn, Recording, SongData, SongQuery } from './api/types'
import { ApiError } from './api/http'
import { isSilent, wavLevel } from './audio/level'
import { CHORD_SOURCES } from './chordSources'
import { DebugPanel } from './components/DebugPanel'
import { addDebugEntry, isDebugEnabled } from './debug'
import { MicError } from './hooks/recorder'
import { useFavorites } from './hooks/useFavorites'
import { useRecentSongs, type RecentSong } from './hooks/useRecentSongs'
import { micErrorMessage } from './micHelp'
import { HomeScreen } from './screens/HomeScreen'
import { ListeningScreen } from './screens/ListeningScreen'
import { SongScreen } from './screens/SongScreen'

export const RECORD_MS = 10_000
export const LISTEN_ATTEMPTS = 2
/** When to try recognizing the audio captured so far, before the full clip is recorded. */
const SNAPSHOT_AT_MS = [4_000, 7_000]

type View =
  | { name: 'home'; message?: string }
  | { name: 'listening'; phase: 'recording' | 'identifying'; attempt?: number }
  | { name: 'song'; song: SongData; clock: SyncClock; notice?: string }

interface Props {
  api: Api
  record: RecordFn
  now?: () => number
  debug?: boolean
}

export default function App({ api, record, now = () => performance.now(), debug = isDebugEnabled() }: Props) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState<View>({ name: 'home' })
  const abortRef = useRef<AbortController | null>(null)
  const { recent, add: addRecent } = useRecentSongs()
  const { favorites, toggle: toggleFavorite, remove: removeFavorite, isFavorite } = useFavorites()

  const errorMessage = useCallback(
    (error: unknown) => {
      if (error instanceof MicError) return micErrorMessage(error.kind, t)
      if (error instanceof ApiError && error.kind === 'rate-limited') return t('rateLimited')
      if (error instanceof ApiError && error.kind === 'network') return t('networkError')
      return t('error')
    },
    [t],
  )

  const showSong = useCallback(
    (song: SongData, clock: SyncClock) => {
      addRecent(song)
      setView({ name: 'song', song, clock })
    },
    [addRecent],
  )

  const listen = useCallback(async () => {
    abortRef.current?.abort()
    const abort = new AbortController()
    abortRef.current = abort
    let heardSomething = false
    try {
      // Like the Shazam app: if the first window doesn't match, keep listening once more before giving up.
      for (let attempt = 1; attempt <= LISTEN_ATTEMPTS; attempt++) {
        setView({ name: 'listening', phase: 'recording', attempt })
        // Progressive recognition: send snapshots of the clip so far (one request at a time), then the full
        // clip; the first match stops this recording early.
        const recordingAbort = new AbortController()
        const stopRecording = () => recordingAbort.abort()
        abort.signal.addEventListener('abort', stopRecording)
        let found = null as { match: Recognition; recording: Recording } | null
        let pending = null as Promise<void> | null
        const identify = async (recording: Recording, label: string) => {
          const level = await wavLevel(recording.blob).catch(() => null)
          if (!isSilent(level)) heardSomething = true
          let match: Recognition | null
          try {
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
          found = { match, recording }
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
        const { match, recording } = found

        setView({ name: 'listening', phase: 'identifying', attempt })
        const song = await api.getSong(match)
        if (abort.signal.aborted) return
        if (!song) return setView({ name: 'home', message: t('noSongData', { title: match.title, artist: match.artist }) })

        const clock = new SyncClock(now)
        clock.anchorFromRecognition(match.offsetMs, recording.startedAt)
        return showSong(song, clock)
      }
      setView({ name: 'home', message: heardSomething ? t('notFound') : t('micSilent') })
    } catch (error) {
      if (abort.signal.aborted) return
      setView({ name: 'home', message: errorMessage(error) })
    }
  }, [api, record, now, t, showSong, errorMessage, debug])

  const resync = useCallback(
    async (song: SongData, clock: SyncClock) => {
      try {
        const recording = await record(5_000)
        const match = await api.recognize(recording.blob)
        if (match && match.title === song.title) clock.anchorFromRecognition(match.offsetMs, recording.startedAt)
      } catch {
        // Keep the current position if re-sync fails.
      }
    },
    [api, record],
  )

  const openQuery = useCallback(
    async (query: SongQuery) => {
      abortRef.current?.abort()
      const abort = new AbortController()
      abortRef.current = abort
      setView({ name: 'listening', phase: 'identifying' })
      try {
        const song = await api.getSong(query)
        if (abort.signal.aborted) return
        if (!song) return setView({ name: 'home', message: t('notFound') })
        const clock = new SyncClock(now)
        clock.seek(0)
        showSong(song, clock)
      } catch (error) {
        if (abort.signal.aborted) return
        setView({ name: 'home', message: errorMessage(error) })
      }
    },
    [api, now, t, showSong, errorMessage],
  )

  const search = useCallback((query: string) => void openQuery({ title: query, artist: '' }), [openQuery])

  const openRecent = useCallback(
    ({ title, artist, durationMs }: RecentSong) =>
      void openQuery(durationMs === undefined ? { title, artist } : { title, artist, durationMs }),
    [openQuery],
  )

  const changeSource = useCallback(
    async (song: SongData, clock: SyncClock, chordsSource: string) => {
      const name = CHORD_SOURCES.find((s) => s.id === chordsSource)?.name ?? chordsSource
      // Only touch the view if the user is still on this song.
      const update = (next: (v: Extract<View, { name: 'song' }>) => View) =>
        setView((v) => (v.name === 'song' && v.clock === clock ? next(v) : v))
      update((v) => ({ ...v, notice: undefined }))
      try {
        const query: SongQuery = { title: song.title, artist: song.artist, chordsSource }
        if (song.durationMs !== undefined) query.durationMs = song.durationMs
        const next = await api.getSong(query)
        if (next) update(() => ({ name: 'song', song: next, clock }))
        else update((v) => ({ ...v, notice: t('sourceUnavailable', { name }) }))
      } catch (error) {
        update((v) => ({ ...v, notice: errorMessage(error) }))
      }
    },
    [api, t, errorMessage],
  )

  /** Back to the home screen from anywhere (cancels listening/loading). */
  const goHome = useCallback(() => {
    abortRef.current?.abort()
    setView({ name: 'home' })
  }, [])

  // Browser / Android Back: leaving home pushes one history entry (same URL, so ?demo/?debug stay), and
  // popping it returns home. Going home in-app pops our entry so Back doesn't need an extra press.
  const awayRef = useRef(false)
  const onHome = view.name === 'home'
  useEffect(() => {
    if (!onHome && !awayRef.current) {
      awayRef.current = true
      window.history.pushState({ chordear: 'away' }, '')
    } else if (onHome && awayRef.current) {
      awayRef.current = false
      if ((window.history.state as { chordear?: string } | null)?.chordear === 'away') window.history.back()
    }
  }, [onHome])
  useEffect(() => {
    const onPopState = () => {
      if (!awayRef.current) return
      awayRef.current = false
      goHome()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [goHome])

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
            favorites={favorites}
            onOpenFavorite={openRecent}
            onRemoveFavorite={removeFavorite}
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
      case 'song':
        return (
          <SongScreen
            song={view.song}
            clock={view.clock}
            notice={view.notice}
            onBack={goHome}
            onResync={() => void resync(view.song, view.clock)}
            onChangeSource={(id) => void changeSource(view.song, view.clock, id)}
            favorite={isFavorite(view.song)}
            onToggleFavorite={() => toggleFavorite(view.song)}
          />
        )
    }
  }, [view, listen, search, goHome, resync, recent, openRecent, changeSource, favorites, removeFavorite, isFavorite, toggleFavorite])

  return (
    <div className="app">
      <nav className="topbar">
        <h1 className="logo">
          <button type="button" className="logo-button" onClick={goHome} aria-label={t('logoHome')}>
            <span aria-hidden="true">🎸 </span>
            {t('appName')}
          </button>
        </h1>
        <button type="button" className="lang" onClick={toggleLanguage}>
          {t('switchLanguage')}
        </button>
      </nav>
      {body}
      {debug && view.name === 'home' && <DebugPanel />}
    </div>
  )
}
