import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { displayChord, type SyncClock } from '@chordear/core'
import type { SongData } from '../api/types'
import { ChordLine } from '../components/ChordLine'
import { useCurrentLine } from '../hooks/useCurrentLine'

interface Props {
  song: SongData
  clock: SyncClock
  onBack: () => void
  onResync?: () => void
}

function firstChord(song: SongData): string | undefined {
  for (const line of song.lines) {
    const chord = line.segments.find((s) => s.chord)?.chord
    if (chord) return chord
  }
  return undefined
}

function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function SongScreen({ song, clock, onBack, onResync }: Props) {
  const { t } = useTranslation()
  const [transpose, setTranspose] = useState(0)
  const [capo, setCapo] = useState(0)
  const [fontSize, setFontSize] = useState(20)
  const [running, setRunning] = useState(clock.isRunning)
  const { index, positionMs } = useCurrentLine(clock, song.lines)
  const currentRef = useRef<HTMLLIElement>(null)
  const dir = song.lang === 'he' ? 'rtl' : 'ltr'
  const key = firstChord(song)

  useEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [index])

  const togglePlay = () => {
    if (clock.isRunning) clock.pause()
    else clock.resume()
    setRunning(clock.isRunning)
  }

  const syncLabel = !running ? t('paused') : song.synced ? t('synced') : t('autoScroll')

  return (
    <main className="screen song">
      <header className="song-header">
        <button type="button" onClick={onBack} aria-label={t('back')}>
          ←
        </button>
        <div className="song-title" dir={dir}>
          <h1>{song.title}</h1>
          <p>
            {song.artist}
            {song.sources.chords && <span className="badge">{t('source', { name: song.sources.chords })}</span>}
            <span className={`badge sync ${running ? 'on' : 'off'}`}>{syncLabel}</span>
          </p>
        </div>
      </header>

      <div className="controls">
        <span>
          {t('key')}:
          <button type="button" onClick={() => setTranspose((v) => v - 1)} aria-label={t('transposeDown')}>
            −
          </button>
          <output aria-label={t('key')}>
            <bdi dir="ltr">{key ? displayChord(key, { transpose }) : transpose}</bdi>
          </output>
          <button type="button" onClick={() => setTranspose((v) => v + 1)} aria-label={t('transposeUp')}>
            +
          </button>
        </span>
        <span>
          {t('capo')}:
          <button type="button" onClick={() => setCapo((v) => Math.max(0, v - 1))} aria-label={t('capoDown')}>
            −
          </button>
          <output aria-label={t('capo')}>{capo}</output>
          <button type="button" onClick={() => setCapo((v) => Math.min(11, v + 1))} aria-label={t('capoUp')}>
            +
          </button>
        </span>
      </div>

      <ol className="lyrics" dir={dir} style={{ fontSize }}>
        {song.lines.map((line, i) => (
          <li
            key={i}
            ref={i === index ? currentRef : undefined}
            className={i === index ? 'current' : i < index ? 'past' : undefined}
            aria-current={i === index ? 'true' : undefined}
          >
            <ChordLine segments={line.segments} transpose={transpose} capo={capo} />
          </li>
        ))}
      </ol>

      <footer className="song-footer">
        <button type="button" onClick={togglePlay} aria-label={running ? t('pause') : t('play')}>
          {running ? '⏸' : '▶'}
        </button>
        <span className="time">
          {formatTime(positionMs)}
          {song.durationMs ? ` / ${formatTime(song.durationMs)}` : ''}
        </span>
        {onResync && (
          <button type="button" onClick={onResync}>
            🎤 {t('resync')}
          </button>
        )}
        <button type="button" onClick={() => setFontSize((s) => Math.max(14, s - 2))} aria-label={t('fontSmaller')}>
          A−
        </button>
        <button type="button" onClick={() => setFontSize((s) => Math.min(40, s + 2))} aria-label={t('fontLarger')}>
          A+
        </button>
      </footer>
    </main>
  )
}
