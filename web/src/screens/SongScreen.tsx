import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { displayChord, type SyncClock } from '@chordear/core'
import type { SongData } from '../api/types'
import { CHORD_SOURCES } from '../chordSources'
import { ChordDialog } from '../components/ChordDiagram'
import { ChordLine } from '../components/ChordLine'
import { useCurrentLine } from '../hooks/useCurrentLine'
import { useLongPress } from '../hooks/useLongPress'
import { useWakeLock } from '../hooks/useWakeLock'

interface Props {
  song: SongData
  clock: SyncClock
  /** Back to the home screen. */
  onBack: () => void
  onResync?: () => void
  onChangeSource?: (sourceId: string) => void
  /** Transient message, e.g. when switching the chord source failed. */
  notice?: string
  favorite?: boolean
  onToggleFavorite?: () => void
}

export const LONG_PRESS_MS = 600
const TOAST_MS = 2_000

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

export function SongScreen({
  song,
  clock,
  onBack,
  onResync,
  onChangeSource,
  notice,
  favorite = false,
  onToggleFavorite,
}: Props) {
  const { t } = useTranslation()
  const [transpose, setTranspose] = useState(0)
  const [capo, setCapo] = useState(0)
  const [fontSize, setFontSize] = useState(20)
  const [running, setRunning] = useState(clock.isRunning)
  const [openChord, setOpenChord] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [keyCapoOpen, setKeyCapoOpen] = useState(false)
  const [toast, setToast] = useState(0)
  const closeChord = useCallback(() => setOpenChord(null), [])
  const hasChords = song.lines.some((line) => line.segments.some((s) => s.chord))
  const { index, positionMs } = useCurrentLine(clock, song.lines)
  const currentRef = useRef<HTMLLIElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLElement>(null)
  const keyCapoId = useId()
  const dir = song.lang === 'he' ? 'rtl' : 'ltr'
  const key = firstChord(song)
  const keyText = key ? displayChord(key, { transpose }) : String(transpose)
  useWakeLock()

  // Re-centers when the key/capo popover opens too (its scroll padding keeps the line above it).
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    currentRef.current?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
  }, [index, keyCapoOpen])

  // The space the sticky footer (+ open popover) covers depends on screen size and how the popover wraps,
  // so measure it and expose it as --bottom-cover for scroll padding and the lyrics' end margin.
  useEffect(() => {
    const footer = footerRef.current
    if (!footer) return
    const root = document.documentElement
    const update = () => {
      const popover = footer.querySelector<HTMLElement>('.keycapo-popover')
      const footerTop = footer.getBoundingClientRect().top
      const top = popover ? Math.min(footerTop, popover.getBoundingClientRect().top) : footerTop
      const cover = Math.max(0, Math.ceil(window.innerHeight - top))
      root.style.setProperty('--bottom-cover', `${cover}px`)
    }
    update()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : undefined
    observer?.observe(footer)
    const popover = footer.querySelector('.keycapo-popover')
    if (popover) observer?.observe(popover)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      root.style.removeProperty('--bottom-cover')
    }
  }, [keyCapoOpen])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

  // The key/capo popover is non-modal: it stays open while the song plays and scrolls (a scroll gesture
  // produces no click), and closes on a tap outside the footer (play / re-sync keep it open) or Escape.
  useEffect(() => {
    if (!keyCapoOpen) return
    const onClick = (e: MouseEvent) => {
      if (!footerRef.current?.contains(e.target as Node)) setKeyCapoOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setKeyCapoOpen(false)
    document.addEventListener('click', onClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [keyCapoOpen])

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(0), TOAST_MS)
    return () => clearTimeout(id)
  }, [toast])

  const syncToLine = useCallback(
    (i: number) => {
      const line = song.lines[i]
      if (!line) return
      clock.seek(line.timeMs)
      clock.resume()
      setRunning(true)
      navigator.vibrate?.(30)
      setToast((n) => n + 1)
    },
    [clock, song.lines],
  )
  const { bind, pressing } = useLongPress(syncToLine, { delayMs: LONG_PRESS_MS })

  const togglePlay = () => {
    if (clock.isRunning) clock.pause()
    else clock.resume()
    setRunning(clock.isRunning)
  }

  const syncLabel = !running ? t('paused') : song.synced ? t('synced') : t('autoScroll')

  return (
    <main className="screen song">
      <header className="song-header">
        <button type="button" className="back-button" onClick={onBack} aria-label={t('home')}>
          <span aria-hidden="true">←</span>
        </button>
        <div className="song-title" dir={dir}>
          <h1 title={song.title}>{song.title}</h1>
          <p>
            <span className="artist">{song.artist}</span>
            {song.sources.chords && (
              <span className="badge source">{t('source', { name: song.sources.chords })}</span>
            )}
            <span className={`badge sync ${running ? 'on' : 'off'}`}>{syncLabel}</span>
          </p>
        </div>
        {onToggleFavorite && (
          <button
            type="button"
            className="favorite-button"
            aria-label={t('favorite')}
            aria-pressed={favorite}
            onClick={onToggleFavorite}
          >
            <span aria-hidden="true">{favorite ? '❤️' : '🤍'}</span>
          </button>
        )}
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

      {notice && (
        <p className="message" role="alert">
          {notice}
        </p>
      )}
      {!hasChords && <p className="note">{t('noChords')}</p>}

      <ol className="lyrics" dir={dir} style={{ fontSize, ['--hold-ms' as string]: `${LONG_PRESS_MS}ms` }}>
        {song.lines.map((line, i) => (
          <li
            key={i}
            ref={i === index ? currentRef : undefined}
            className={
              [i === index ? 'current' : i < index ? 'past' : '', pressing === i ? 'holding' : '']
                .filter(Boolean)
                .join(' ') || undefined
            }
            aria-current={i === index ? 'true' : undefined}
            tabIndex={0}
            aria-description={t('lineHint')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault()
                syncToLine(i)
              }
            }}
            {...bind(i)}
          >
            <ChordLine segments={line.segments} transpose={transpose} capo={capo} onChordClick={setOpenChord} />
          </li>
        ))}
      </ol>

      {openChord && <ChordDialog chord={openChord} onClose={closeChord} />}

      {toast > 0 && (
        <p key={toast} className="toast" role="status">
          {t('syncedToLine')}
        </p>
      )}

      <footer className="song-footer" ref={footerRef}>
        <button type="button" onClick={togglePlay} aria-label={running ? t('pause') : t('play')}>
          {running ? '⏸' : '▶'}
        </button>
        <span className="time">
          <bdi dir="ltr">
            {formatTime(positionMs)}
            {song.durationMs ? ` / ${formatTime(song.durationMs)}` : ''}
          </bdi>
        </span>
        <div className="keycapo-wrap">
          <button
            type="button"
            className="keycapo-button"
            aria-label={t('keyCapoButton', { key: keyText, capo })}
            aria-haspopup="dialog"
            aria-expanded={keyCapoOpen}
            aria-controls={keyCapoOpen ? keyCapoId : undefined}
            onClick={() => setKeyCapoOpen((v) => !v)}
          >
            <span className="keycapo-icon" aria-hidden="true">
              ♯♭
            </span>
            <bdi dir="ltr" className="keycapo-value">
              {keyText}
              {capo > 0 && (
                <span className="capo-label">
                  {' · '}
                  <bdi dir="auto" className="capo-word">
                    {t('capo')}{' '}
                  </bdi>
                  {capo}
                </span>
              )}
            </bdi>
          </button>
          {keyCapoOpen && (
            <div id={keyCapoId} className="keycapo-popover" role="dialog" aria-label={t('keyCapo')}>
              <button
                type="button"
                className="popover-close"
                onClick={() => setKeyCapoOpen(false)}
                aria-label={t('close')}
              >
                ✕
              </button>
              <div className="control-row">
                <span className="control-label">{t('key')}</span>
                <button type="button" onClick={() => setTranspose((v) => v - 1)} aria-label={t('transposeDown')}>
                  −
                </button>
                <output aria-label={t('key')}>
                  <bdi dir="ltr">{keyText}</bdi>
                </output>
                <button type="button" onClick={() => setTranspose((v) => v + 1)} aria-label={t('transposeUp')}>
                  +
                </button>
              </div>
              <div className="control-row">
                <span className="control-label">{t('capo')}</span>
                <button type="button" onClick={() => setCapo((v) => Math.max(0, v - 1))} aria-label={t('capoDown')}>
                  −
                </button>
                <output aria-label={t('capo')}>{capo}</output>
                <button type="button" onClick={() => setCapo((v) => Math.min(11, v + 1))} aria-label={t('capoUp')}>
                  +
                </button>
              </div>
              <div className="control-row">
                <span className="control-label">{t('textSize')}</span>
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.max(14, s - 2))}
                  aria-label={t('fontSmaller')}
                >
                  <bdi dir="ltr">A−</bdi>
                </button>
                <output aria-label={t('textSize')}>{fontSize}</output>
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.min(40, s + 2))}
                  aria-label={t('fontLarger')}
                >
                  <bdi dir="ltr">A+</bdi>
                </button>
              </div>
            </div>
          )}
        </div>
        {onResync && (
          <button type="button" className="resync" onClick={onResync} aria-label={t('resync')}>
            🎤 <span className="label">{t('resync')}</span>
          </button>
        )}
      </footer>
    </main>
  )
}
