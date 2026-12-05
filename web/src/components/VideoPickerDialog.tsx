import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Video } from '../api/types'
import { parseYouTubeId } from '../videoChoice'

interface Props {
  /** Loads the versions to choose from (best first). */
  load: () => Promise<Video[]>
  /** Video playing now, or the remembered choice. */
  currentId?: string
  onPick: (video: Video) => void
  onClose: () => void
  errorMessage: (error: unknown) => string
}

const formatDuration = (ms: number) => {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Bottom sheet: pick which YouTube version plays in the background, or paste a link. */
export function VideoPickerDialog({ load, currentId, onPick, onClose, errorMessage }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  const [state, setState] = useState<{ name: 'loading' } | { name: 'ready'; videos: Video[] } | { name: 'error'; message: string }>({
    name: 'loading',
  })
  const [selected, setSelected] = useState(currentId ?? '')
  const [link, setLink] = useState('')
  const linkId = link.trim() ? parseYouTubeId(link) : null

  useEffect(() => {
    let alive = true
    load().then(
      (videos) => {
        if (!alive) return
        setState({ name: 'ready', videos })
        setSelected((s) => s || videos[0]?.id || '')
      },
      (error: unknown) => alive && setState({ name: 'error', message: errorMessage(error) }),
    )
    return () => {
      alive = false
    }
  }, [load, errorMessage])

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const videos = state.name === 'ready' ? state.videos : []
  const pick = () => {
    if (link.trim()) {
      if (linkId) onPick({ provider: 'youtube', id: linkId, title: t('youtubeLinkVideo') })
      return
    }
    const video = videos.find((v) => v.id === selected)
    if (video) onPick(video)
  }
  const canPlay = link.trim() ? Boolean(linkId) : videos.some((v) => v.id === selected)

  return (
    <div className="backdrop sheet-backdrop" onClick={onClose}>
      <div
        className="rating-sheet helper-sheet video-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-header">
          <h2 id={`${id}-title`}>{t('chooseVideo')}</h2>
          <button type="button" className="popover-close" ref={closeRef} onClick={onClose} aria-label={t('close')}>
            ✕
          </button>
        </div>
        <p className="note">{t('chooseVideoIntro')}</p>

        {state.name === 'loading' && <p className="note">{t('searching')}</p>}
        {state.name === 'error' && (
          <p className="message" role="alert">
            {state.message}
          </p>
        )}
        {state.name === 'ready' && (
          <fieldset className="candidates" role="radiogroup" aria-labelledby={`${id}-list`}>
            <legend id={`${id}-list`}>{t('videoVersions')}</legend>
            {videos.map((v) => (
              <label key={v.id} className="candidate">
                <input
                  type="radio"
                  name={`${id}-video`}
                  value={v.id}
                  checked={!link.trim() && selected === v.id}
                  onChange={() => {
                    setSelected(v.id)
                    setLink('')
                  }}
                />
                <span className="candidate-text">
                  <bdi dir="auto" className="candidate-title">
                    {v.title}
                  </bdi>
                  {v.channel && (
                    <bdi dir="auto" className="candidate-artist">
                      {v.channel}
                    </bdi>
                  )}
                  {v.durationMs !== undefined && (
                    <bdi dir="ltr" className="candidate-meta">
                      {formatDuration(v.durationMs)}
                    </bdi>
                  )}
                  {currentId === v.id && <span className="badge">{t('currentVersion')}</span>}
                </span>
              </label>
            ))}
            {videos.length === 0 && <p className="note">{t('noVideoVersions')}</p>}
          </fieldset>
        )}

        <label className="comment-field">
          <span>{t('youtubeLink')}</span>
          <input
            type="url"
            dir="ltr"
            inputMode="url"
            value={link}
            placeholder="https://youtu.be/…"
            onChange={(e) => setLink(e.target.value)}
            aria-invalid={Boolean(link.trim()) && !linkId}
          />
        </label>
        {link.trim() !== '' && !linkId && <p className="note small">{t('youtubeLinkInvalid')}</p>}

        <div className="sheet-actions">
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="primary" disabled={!canPlay} onClick={pick}>
            {t('playThisVersion')}
          </button>
        </div>
      </div>
    </div>
  )
}
