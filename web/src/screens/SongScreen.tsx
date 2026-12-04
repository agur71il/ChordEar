import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { displayChord, type SyncClock } from '@chordear/core'
import type { SongData } from '../api/types'
import { CHORD_SOURCES } from '../chordSources'
import { ChordDialog } from '../components/ChordDiagram'
import { ChordLine } from '../components/ChordLine'
import { useCurrentLine } from '../hooks/useCurrentLine'
import { useWakeLock } from '../hooks/useWakeLock'

interface Props {
  song: SongData
  clock: SyncClock
  onBack: () => void
  onResync?: () => void
  onChangeSource?: (sourceId: string) => void
  /** Transient message, e.g. when switching the chord source failed. */
  notice?: string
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

export function SongScreen({ song, clock, onBack, onResync, onChangeSource, notice }: Props) {
  const { t } = useTranslation()
  const [transpose, setTranspose] = useState(0)
  const [capo, setCapo] = useState(0)
  const [fontSize, setFontSize] = useState(20)
  const [running, setRunning] = useState(clock.isRunning)
  const [openChord, setOpenChord] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const closeChord = useCallback(() => setOpenChord(null), [])
  const hasChords = song.lines.some((line) => line.segments.some((s) => s.chord))
  const { index, positionMs } = useCurrentLine(clock, song.lines)
  const currentRef = useRef<HTMLLIElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const dir = song.lang === 'he' ? 'rtl' : 'ltr'
  const key = firstChord(song)
  useWakeLock()

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    currentRef.current?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
  }, [index])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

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
        {onChangeSource && (
          <div className="menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="menu-button"
              aria-label={t('moreOptions')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              onKeyDown={(e) => e.key === 'Escape' && setMenuOpen(false)}
            >
              ⋮
            </button>
            {menuOpen && (
              <div
                className="menu"
                role="menu"
                aria-label={t('chordsSource')}
                onKeyDown={(e) => e.key === 'Escape' && setMenuOpen(false)}
              >
                <p className="menu-title">{t('chordsSource')}</p>
                {CHORD_SOURCES.map((source) => (
                  <button
                    key={source.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={song.sources.chords === source.id}
                    onClick={() => {
                      setMenuOpen(false)
                      onChangeSource(source.id)
                    }}
                  >
                    {source.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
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

      {notice && (
        <p className="message" role="alert">
          {notice}
        </p>
      )}
      {!hasChords && <p className="note">{t('noChords')}</p>}

      <ol className="lyrics" dir={dir} style={{ fontSize }}>
        {song.lines.map((line, i) => (
          <li
            key={i}
            ref={i === index ? currentRef : undefined}
            className={i === index ? 'current' : i < index ? 'past' : undefined}
            aria-current={i === index ? 'true' : undefined}
          >
            <ChordLine segments={line.segments} transpose={transpose} capo={capo} onChordClick={setOpenChord} />
          </li>
        ))}
      </ol>

      {openChord && <ChordDialog chord={openChord} onClose={closeChord} />}

      <footer className="song-footer">
        <button type="button" onClick={togglePlay} aria-label={running ? t('pause') : t('play')}>
          {running ? '⏸' : '▶'}
        </button>
        <span className="time">
          <bdi dir="ltr">
            {formatTime(positionMs)}
            {song.durationMs ? ` / ${formatTime(song.durationMs)}` : ''}
          </bdi>
        </span>
        {onResync && (
          <button type="button" className="resync" onClick={onResync} aria-label={t('resync')}>
            🎤 <span className="label">{t('resync')}</span>
          </button>
        )}
        <button type="button" onClick={() => setFontSize((s) => Math.max(14, s - 2))} aria-label={t('fontSmaller')}>
          <bdi dir="ltr">A−</bdi>
        </button>
        <button type="button" onClick={() => setFontSize((s) => Math.min(40, s + 2))} aria-label={t('fontLarger')}>
          <bdi dir="ltr">A+</bdi>
        </button>
      </footer>
    </main>
  )
}
