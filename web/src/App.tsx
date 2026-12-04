import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SyncClock } from '@chordear/core'
import type { Api, RecordFn, SongData } from './api/types'
import { MicError } from './hooks/recorder'
import { HomeScreen } from './screens/HomeScreen'
import { ListeningScreen } from './screens/ListeningScreen'
import { SongScreen } from './screens/SongScreen'

export const RECORD_MS = 10_000

type View =
  | { name: 'home'; message?: string }
  | { name: 'listening'; phase: 'recording' | 'identifying' }
  | { name: 'song'; song: SongData; clock: SyncClock }

interface Props {
  api: Api
  record: RecordFn
  now?: () => number
}

export default function App({ api, record, now = () => performance.now() }: Props) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState<View>({ name: 'home' })
  const abortRef = useRef<AbortController | null>(null)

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
      setView({ name: 'song', song, clock })
    } catch (error) {
      if (abort.signal.aborted) return
      const message =
        error instanceof MicError ? t(error.kind === 'denied' ? 'micDenied' : 'micUnsupported') : t('error')
      setView({ name: 'home', message })
    }
  }, [api, record, now, t])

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

  const search = useCallback(
    async (query: string) => {
      setView({ name: 'listening', phase: 'identifying' })
      try {
        const song = await api.getSong({ title: query, artist: '' })
        if (!song) return setView({ name: 'home', message: t('notFound') })
        const clock = new SyncClock(now)
        clock.seek(0)
        setView({ name: 'song', song, clock })
      } catch {
        setView({ name: 'home', message: t('error') })
      }
    },
    [api, now, t],
  )

  const cancel = useCallback(() => {
    abortRef.current?.abort()
    setView({ name: 'home' })
  }, [])

  const toggleLanguage = () => void i18n.changeLanguage(i18n.language === 'he' ? 'en' : 'he')

  const body = useMemo(() => {
    switch (view.name) {
      case 'home':
        return <HomeScreen onListen={listen} onSearch={search} message={view.message} />
      case 'listening':
        return <ListeningScreen durationMs={RECORD_MS} phase={view.phase} onCancel={cancel} />
      case 'song':
        return (
          <SongScreen
            song={view.song}
            clock={view.clock}
            onBack={() => setView({ name: 'home' })}
            onResync={() => void resync(view.song, view.clock)}
          />
        )
    }
  }, [view, listen, search, cancel, resync])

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
