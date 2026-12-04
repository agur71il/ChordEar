import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SyncClock } from '@chordear/core'
import type { Api, RecordFn, SongData, SongQuery } from './api/types'
import { ApiError } from './api/http'
import { CHORD_SOURCES } from './chordSources'
import { MicError } from './hooks/recorder'
import { useRecentSongs, type RecentSong } from './hooks/useRecentSongs'
import { micErrorMessage } from './micHelp'
import { HomeScreen } from './screens/HomeScreen'
import { ListeningScreen } from './screens/ListeningScreen'
import { SongScreen } from './screens/SongScreen'

export const RECORD_MS = 10_000

type View =
  | { name: 'home'; message?: string }
  | { name: 'listening'; phase: 'recording' | 'identifying' }
  | { name: 'song'; song: SongData; clock: SyncClock; notice?: string }

interface Props {
  api: Api
  record: RecordFn
  now?: () => number
}

export default function App({ api, record, now = () => performance.now() }: Props) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState<View>({ name: 'home' })
  const abortRef = useRef<AbortController | null>(null)
  const { recent, add: addRecent } = useRecentSongs()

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
    setView({ name: 'listening', phase: 'recording' })
    try {
      const recording = await record(RECORD_MS, abort.signal)
      setView({ name: 'listening', phase: 'identifying' })
      const match = await api.recognize(recording.blob)
      if (abort.signal.aborted) return
      if (!match) return setView({ name: 'home', message: t('notFound') })

      const song = await api.getSong(match)
      if (abort.signal.aborted) return
      if (!song) return setView({ name: 'home', message: t('notFound') })

      const clock = new SyncClock(now)
      clock.anchorFromRecognition(match.offsetMs, recording.startedAt)
      showSong(song, clock)
    } catch (error) {
      if (abort.signal.aborted) return
      setView({ name: 'home', message: errorMessage(error) })
    }
  }, [api, record, now, t, showSong, errorMessage])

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

  const cancel = useCallback(() => {
    abortRef.current?.abort()
    setView({ name: 'home' })
  }, [])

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
          />
        )
      case 'listening':
        return <ListeningScreen durationMs={RECORD_MS} phase={view.phase} onCancel={cancel} />
      case 'song':
        return (
          <SongScreen
            song={view.song}
            clock={view.clock}
            notice={view.notice}
            onBack={() => setView({ name: 'home' })}
            onResync={() => void resync(view.song, view.clock)}
            onChangeSource={(id) => void changeSource(view.song, view.clock, id)}
          />
        )
    }
  }, [view, listen, search, cancel, resync, recent, openRecent, changeSource])

  return (
    <div className="app">
      <nav className="topbar">
        <h1 className="logo">🎸 {t('appName')}</h1>
        <button type="button" className="lang" onClick={toggleLanguage}>
          {t('switchLanguage')}
        </button>
      </nav>
      {body}
    </div>
  )
}
