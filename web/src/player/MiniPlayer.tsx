import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { Video } from '../api/types'
import { EMBED_BLOCKED_ERRORS, createYouTubePlayer, type PlayerClockBridge, type YouTubePlayer } from './youtube'

const POLL_MS = 250

interface Props {
  video: Video
  /** The song screen's clock: follows the player once it's ready. */
  clock: PlayerClockBridge
  /** Start playing as soon as the player is ready (browsers without a recent tap may refuse). */
  autoplay?: boolean
  /** No playback possible (embedding disallowed by the owner, or the player failed): the clock runs on its own. */
  onUnavailable: (reason: 'blocked' | 'error', code?: number) => void
}

/** Compact YouTube player docked above the song footer; drives the clock (see PlayerClockBridge). */
export function MiniPlayer({ video, clock, autoplay = true, onUnavailable }: Props) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [ready, setReady] = useState(false)
  const stalled = useSyncExternalStore(
    (listener) => clock.subscribe(listener),
    () => clock.stalled,
  )
  const unavailable = useEffectEvent((code: number | undefined) =>
    onUnavailable(code !== undefined && EMBED_BLOCKED_ERRORS.includes(code) ? 'blocked' : 'error', code),
  )
  const shouldAutoplay = useEffectEvent(() => autoplay)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    // YouTube replaces this element with its iframe; React doesn't own it.
    const mount = document.createElement('div')
    host.appendChild(mount)
    let cancelled = false
    let player: YouTubePlayer | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    const fail = (code?: number) => {
      if (cancelled) return
      cancelled = true
      clearInterval(timer)
      clock.detach()
      unavailable(code)
    }
    createYouTubePlayer(mount, video.id, { onStateChange: () => clock.tick(), onError: fail })
      .then((p) => {
        if (cancelled) return p.destroy()
        player = p
        const wasRunning = clock.isRunning
        const position = clock.position()
        clock.attach(p)
        if (position > 500) clock.seek(position)
        if (shouldAutoplay() || wasRunning) clock.resume()
        timer = setInterval(() => clock.tick(), POLL_MS)
        setReady(true)
      })
      .catch((error: { code?: number }) => fail(error?.code))
    return () => {
      cancelled = true
      clearInterval(timer)
      clock.detach()
      try {
        player?.destroy()
      } catch {
        // Already gone.
      }
      host.replaceChildren()
    }
  }, [video.id, clock])

  return (
    <aside className={`mini-player${collapsed ? ' collapsed' : ''}`} aria-label={t('playerLabel')}>
      <div className="mini-player-video" ref={hostRef} />
      <div className="mini-player-info">
        <bdi dir="auto" className="mini-player-title" title={video.title}>
          {video.title}
        </bdi>
        {!ready && <span className="mini-player-status">{t('playerLoading')}</span>}
      </div>
      <button
        type="button"
        className="mini-player-toggle"
        aria-expanded={!collapsed}
        aria-label={collapsed ? t('expandPlayer') : t('collapsePlayer')}
        onClick={() => setCollapsed((v) => !v)}
      >
        <span aria-hidden="true">{collapsed ? '⤢' : '⤡'}</span>
      </button>
      {stalled && (
        <p className="mini-player-hint" role="status">
          {t('tapVideoToPlay')}
        </p>
      )}
    </aside>
  )
}
