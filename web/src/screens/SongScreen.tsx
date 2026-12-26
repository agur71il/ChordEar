import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { detectDirection, displayChord, lineText, type SyncClock } from '@chordear/core'
import type { SongData } from '../api/types'
import { CHORD_SOURCES } from '../chordSources'
import { blockedSites } from '../siteStatus'

const NO_SITES: ReadonlySet<string> = new Set()
import { ChordDialog } from '../components/ChordDiagram'
import { ChordLine } from '../components/ChordLine'
import { KeyNotice } from '../components/KeyNotice'
import { RatingDialog } from '../components/RatingDialog'
import type { RatingInput, ResyncInfo, ScreenState } from '../feedback/context'
import { useCurrentLine } from '../hooks/useCurrentLine'
import { useFollowScroll } from '../hooks/useFollowScroll'
import { useLongPress } from '../hooks/useLongPress'
import { useSongKey, type KeyMatchEvent, type KeyOutcome } from '../hooks/useSongKey'
import { useWakeLock } from '../hooks/useWakeLock'
import { MicOnBanner } from '../components/MicOnBanner'
import { MusicPlayIcon } from '../components/MusicPlayIcon'
import { WarningIcon } from '../components/WarningIcon'

interface Props {
  song: SongData
  clock: SyncClock
  /** Back to the home screen: the ChordEar logo at the start of the song header (the app's top bar is not shown here). */
  onBack?: () => void
  /** "Report a problem" (⚠️ at the end of the song header). */
  onReport?: () => void
  onResync?: () => void
  resyncPhase?: 'recording' | 'recognizing'
  onChangeSource?: (sourceId: string) => void
  /** Transient message, e.g. when switching the chord source failed. */
  notice?: string
  /** Lyrics shown first while the chord sites are still asked: a "looking for chords…" banner. */
  chordsPending?: boolean
  favorite?: boolean
  onToggleFavorite?: () => void
  /** Sends a rating of this song together with the screen's state (position, transpose, …). */
  onRate?: (input: RatingInput, screen: ScreenState) => void
  /** This song was already rated on this device. */
  rated?: boolean
  /** Latest key detection for this song (new object per run); applied or suggested as a transpose. */
  keyMatch?: KeyMatchEvent
  /** What happened with a key detection (applied / suggested / undone …), for feedback diagnostics. */
  onKeyOutcome?: (outcome: KeyOutcome) => void
  /** "Detect key" in the key/capo popover: records a short clip and matches the key. */
  onDetectKey?: () => void
  /** A "Detect key" recording is in progress. */
  detectingKey?: boolean
  /** The microphone is recording (key detection, chord creation): shows the "mic on, keep quiet" banner. */
  micOn?: boolean
  /** ⋮ menu: "Wrong lyrics/chords? Find another" (the helper search). */
  onFindOther?: () => void
  /** ⋮ menu: play / stop the song (YouTube) in the background while the lyrics are shown. */
  playAlong?: { active: boolean; loading: boolean; onToggle: () => void; onChoose?: () => void }
  /** Create chords from the playing song (offered when no chord site had them). */
  generate?: { active: boolean; onToggle: () => void; onToggleTab?: () => void }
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
  onReport,
  onResync,
  resyncPhase,
  onChangeSource,
  notice,
  chordsPending = false,
  favorite = false,
  onToggleFavorite,
  onRate,
  rated = false,
  keyMatch,
  onKeyOutcome,
  onDetectKey,
  detectingKey = false,
  micOn = false,
  onFindOther,
  playAlong,
  generate,
}: Props) {
  const { t } = useTranslation()
  const {
    transpose,
    capo,
    setCapo,
    changeTranspose,
    notice: keyNotice,
    undo: undoKey,
    accept: acceptKey,
    dismiss: dismissKey,
  } = useSongKey(song, keyMatch, onKeyOutcome)
  const [fontSize, setFontSize] = useState(20)
  const [running, setRunning] = useState(clock.isRunning)
  // The clock can also stop / start on its own (e.g. driven by a background player that pauses or buffers).
  useEffect(() => {
    const id = setInterval(() => setRunning(clock.isRunning), 250)
    return () => clearInterval(id)
  }, [clock])
  const [openChord, setOpenChord] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  // Chord sites the server isn't asking now (red dot in the menu); read when the menu opens.
  const blocked = menuOpen ? blockedSites() : NO_SITES
  const [playerMenuOpen, setPlayerMenuOpen] = useState(false)
  const playerMenuRef = useRef<HTMLDivElement>(null)
  const [keyCapoOpen, setKeyCapoOpen] = useState(false)
  const [toast, setToast] = useState(0)
  const [rateOpen, setRateOpen] = useState(false)
  const [thanks, setThanks] = useState(0)
  const longPressResyncs = useRef<ResyncInfo[]>([])
  const closeRate = useCallback(() => setRateOpen(false), [])
  const closeChord = useCallback(() => setOpenChord(null), [])
  const hasChords = song.lines.some((line) => line.segments.some((s) => s.chord))
  const { index, positionMs } = useCurrentLine(clock, song.lines)
  const currentRef = useRef<HTMLLIElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLElement>(null)
  const keyCapoId = useId()
  const dir = detectDirection(song.lines.map((line) => lineText(line.segments)).join('\n'))
  const key = firstChord(song)
  const keyText = key ? displayChord(key, { transpose }) : String(transpose)
  useWakeLock()

  // The lyrics area visible between the sticky header and the footer (+ open key/capo popover).
  const lyricsViewport = useCallback(() => {
    const footer = footerRef.current
    const header = footer?.closest('main')?.querySelector('.song-header')
    const top = header ? header.getBoundingClientRect().bottom : 0
    const popover = footer?.querySelector('.keycapo-popover')
    let bottom = footer ? footer.getBoundingClientRect().top : window.innerHeight
    if (popover) bottom = Math.min(bottom, popover.getBoundingClientRect().top)
    return { top, bottom: bottom > top ? bottom : window.innerHeight }
  }, [])
  const { follow, resumeFollow, scrollToCurrent } = useFollowScroll(currentRef, lyricsViewport)

  // While following, re-centers on every line change and when the key/capo popover opens too (its scroll
  // padding keeps the line above it). After the user scrolls away it stays put until follow resumes.
  useEffect(() => {
    if (follow) scrollToCurrent()
  }, [index, keyCapoOpen, follow, scrollToCurrent])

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
    if (!menuOpen && !playerMenuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
      if (!playerMenuRef.current?.contains(e.target as Node)) setPlayerMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen, playerMenuOpen])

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

  useEffect(() => {
    if (!thanks) return
    const id = setTimeout(() => setThanks(0), TOAST_MS)
    return () => clearTimeout(id)
  }, [thanks])

  const submitRating = useCallback(
    (input: RatingInput) => {
      setRateOpen(false)
      onRate?.(input, {
        positionMs,
        lineIndex: index,
        paused: !clock.isRunning,
        transpose,
        capo,
        fontSize,
        longPressResyncs: longPressResyncs.current,
      })
      setThanks((n) => n + 1)
    },
    [onRate, positionMs, index, clock, transpose, capo, fontSize],
  )

  const syncToLine = useCallback(
    (i: number) => {
      const line = song.lines[i]
      if (!line) return
      longPressResyncs.current.push({ driftMs: clock.isRunning ? line.timeMs - clock.position() : null })
      clock.seek(line.timeMs)
      clock.resume()
      setRunning(true)
      navigator.vibrate?.(30)
      setToast((n) => n + 1)
      resumeFollow()
    },
    [clock, song.lines, resumeFollow],
  )
  const { bind, pressing } = useLongPress(syncToLine, { delayMs: LONG_PRESS_MS })

  const togglePlay = () => {
    if (clock.isRunning) clock.pause()
    else clock.resume()
    setRunning(clock.isRunning)
  }

  const syncLabel = !running ? t('paused') : song.synced ? t('synced') : t('autoScroll')
  const chordsName =
    song.sources.chords === 'generated'
      ? t('generatedSource')
      : (CHORD_SOURCES.find((s) => s.id === song.sources.chords)?.name ?? song.sources.chords)
  const lyricsName = song.sources.lyrics === 'lrclib' ? 'LRCLIB' : song.sources.lyrics

  return (
    <main className="screen song">
      <header className="song-header">
        {onBack && (
          <button type="button" className="logo-button song-logo" onClick={onBack} aria-label={t('logoHome')} title={t('logoHome')}>
            <img className="logo-icon" src="/pwa-icon.svg" width="32" height="32" alt="" />
            <span className="logo-text">{t('appName')}</span>
          </button>
        )}
        <div className="song-title" dir={dir}>
          <h1 title={song.title}>{song.title}</h1>
          <p className="song-byline">
            <span className="artist">{song.artist}</span>
            <span className={`badge sync ${running ? 'on' : 'off'}`}>{syncLabel}</span>
          </p>
          {(song.sources.chords || song.sources.lyrics) && (
            <p className="song-credit">
              {song.sources.chords && (
                <span>
                  {song.sources.chordsUrl ? (
                    <a href={song.sources.chordsUrl} target="_blank" rel="noopener noreferrer">
                      {t('creditChords', { name: chordsName })}
                    </a>
                  ) : (
                    t('creditChords', { name: chordsName })
                  )}
                </span>
              )}
              {song.sources.lyrics && <span>{t('creditLyrics', { name: lyricsName })}</span>}
            </p>
          )}
        </div>
        <div className="song-actions">
          {onRate && (
            <button
              type="button"
              className="rate-button"
              aria-label={t('rateSong')}
              aria-haspopup="dialog"
              onClick={() => setRateOpen(true)}
            >
              <span aria-hidden="true">{rated ? '★' : '☆'}</span>
            </button>
          )}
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
          {playAlong && (
            <div className="menu-wrap" ref={playerMenuRef}>
              <button
                type="button"
                className={`player-button${playAlong.active ? ' playing' : ''}`}
                aria-label={t('playerMenu')}
                aria-haspopup="menu"
                aria-expanded={playerMenuOpen}
                onClick={() => setPlayerMenuOpen((v) => !v)}
                onKeyDown={(e) => e.key === 'Escape' && setPlayerMenuOpen(false)}
              >
                <MusicPlayIcon />
              </button>
              {playerMenuOpen && (
                <div
                  className="menu"
                  role="menu"
                  aria-label={t('playerMenu')}
                  onKeyDown={(e) => e.key === 'Escape' && setPlayerMenuOpen(false)}
                >
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={playAlong.active}
                    className="menu-play-along"
                    disabled={playAlong.loading}
                    onClick={() => {
                      setPlayerMenuOpen(false)
                      playAlong.onToggle()
                    }}
                  >
                    <span aria-hidden="true">{playAlong.active ? '⏹ ' : '▶ '}</span>
                    {playAlong.loading ? t('playAlongLoading') : playAlong.active ? t('stopPlayAlong') : t('playAlong')}
                  </button>
                  {playAlong.onChoose && (
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-play-along"
                      onClick={() => {
                        setPlayerMenuOpen(false)
                        playAlong.onChoose?.()
                      }}
                    >
                      <span aria-hidden="true">🎬 </span>
                      {t('chooseVideoMenu')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {(onChangeSource || onRate || onFindOther) && (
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
                  {onChangeSource && <p className="menu-title">{t('chordsSource')}</p>}
                  {onChangeSource && CHORD_SOURCES.map((source) => {
                    const unavailable = blocked.has(source.id)
                    return (
                      <button
                        key={source.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={song.sources.chords === source.id}
                        title={unavailable ? t('sourceNotAsked') : undefined}
                        onClick={() => {
                          setMenuOpen(false)
                          onChangeSource(source.id)
                        }}
                      >
                        {source.name}
                        {unavailable && (
                          <>
                            <span className="source-dot" aria-hidden="true" />
                            <span className="visually-hidden">{` (${t('sourceNotAsked')})`}</span>
                          </>
                        )}
                      </button>
                    )
                  })}
                  {onRate && (
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-rate"
                      onClick={() => {
                        setMenuOpen(false)
                        setRateOpen(true)
                      }}
                    >
                      <span aria-hidden="true">⭐ </span>
                      {t('rate')}
                    </button>
                  )}
                  {onFindOther && (
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-rate menu-find-other"
                      onClick={() => {
                        setMenuOpen(false)
                        onFindOther()
                      }}
                    >
                      <span aria-hidden="true">🔎 </span>
                      {t('findOther')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {onReport && (
            <button type="button" className="report-button" onClick={onReport} aria-label={t('reportProblem')} title={t('reportProblem')}>
              <WarningIcon />
            </button>
          )}
        </div>
      </header>

      {micOn && <MicOnBanner />}
      {notice && (
        <p className="message" role="alert">
          {notice}
        </p>
      )}
      {chordsPending && (
        <p className="chords-pending" role="status">
          <span className="equalizer small" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          {t('chordsPending')}
        </p>
      )}
      {!hasChords && !chordsPending && (
        <p className="note">
          {song.sources.unavailable?.length
            ? t('chordSitesUnavailable', {
                names: song.sources.unavailable.map((id) => CHORD_SOURCES.find((s) => s.id === id)?.name ?? id).join(', '),
              })
            : t('noChords')}
        </p>
      )}
      {song.sources.chords === 'generated' && <p className="note">{t('generatedChordsNote')}</p>}
      {generate && (
        <div className="generate-actions">
          <button
            type="button"
            className={`generate-button${generate.active ? ' listening' : ''}`}
            aria-pressed={generate.active}
            onClick={generate.onToggle}
          >
            <span aria-hidden="true">{generate.active ? '⏹ ' : '🎧 '}</span>
            {generate.active ? t('generateStop') : hasChords ? t('generateMore') : t('generateChords')}
          </button>
          {generate.onToggleTab && !generate.active && (
            <button type="button" className="generate-button" onClick={generate.onToggleTab}>
              <span aria-hidden="true">🖥️ </span>
              {t('generateFromTab')}
            </button>
          )}
        </div>
      )}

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
      {rateOpen && <RatingDialog onSubmit={submitRating} onClose={closeRate} alreadyRated={rated} />}
      {thanks > 0 && (
        <p key={`thanks${thanks}`} className="toast" role="status">
          {t('feedbackThanks')}
        </p>
      )}

      {!follow && toast === 0 && (
        <button type="button" className="follow-pill" onClick={resumeFollow}>
          <span aria-hidden="true">⤓</span> {t('backToCurrentLine')}
        </button>
      )}

      {toast > 0 && (
        <p key={toast} className="toast" role="status">
          {t('syncedToLine')}
        </p>
      )}

      {keyNotice && (
        <KeyNotice notice={keyNotice} onUndo={undoKey} onApply={acceptKey} onDismiss={dismissKey} raised={!follow} />
      )}

      <footer className="song-footer" ref={footerRef}>
        <button type="button" onClick={togglePlay} aria-label={running ? t('pause') : t('play')}>
          {running ? '⏸' : '▶'}
        </button>
        <span className="time">
          <bdi dir="ltr">
            {formatTime(positionMs)}
            {song.durationMs ? <span className="time-total">{` / ${formatTime(song.durationMs)}`}</span> : null}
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
            <span className="keycapo-caret" aria-hidden="true">
              {keyCapoOpen ? '▼' : '▲'}
            </span>
            <bdi dir="ltr" className="keycapo-value">
              {keyText}
            </bdi>
            {/* Always shown – also at 0 – and labelled, so it can't be mistaken for anything else. */}
            <span className="capo-badge">
              <span className="capo-word">{t('capo')}</span> <span className="capo-number">{capo}</span>
            </span>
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
                <button type="button" onClick={() => changeTranspose(-1)} aria-label={t('transposeDown')}>
                  −
                </button>
                <output aria-label={t('key')}>
                  <bdi dir="ltr">{keyText}</bdi>
                </output>
                <button type="button" onClick={() => changeTranspose(1)} aria-label={t('transposeUp')}>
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
              {(onDetectKey || (song.capo ?? 0) > 0) && (
                <div className="control-row key-detect-row">
                  {(song.capo ?? 0) > 0 && <span className="sheet-capo">{t('sheetCapo', { capo: song.capo })}</span>}
                  {onDetectKey && (
                    <button type="button" className="detect-key" onClick={onDetectKey} disabled={detectingKey}>
                      <span aria-hidden="true">🎤 </span>
                      {detectingKey ? t('detectingKey') : t('detectKey')}
                    </button>
                  )}
                </div>
              )}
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
          <>
            <button
              type="button"
              className="resync"
              onClick={onResync}
              aria-label={t('resync')}
              aria-busy={resyncPhase !== undefined}
              disabled={resyncPhase !== undefined}
            >
              <span className="resync-icon" aria-hidden="true">
                🎤
                {resyncPhase === 'recording' && <span className="mic-on-dot" />}
              </span>{' '}
              <span className="label">{t('resync')}</span>
            </button>
            <span className="visually-hidden" aria-live="polite" aria-atomic="true">
              {resyncPhase === 'recording' ? t('micOnQuiet') : resyncPhase === 'recognizing' ? t('identifying') : ''}
            </span>
          </>
        )}
      </footer>
    </main>
  )
}
