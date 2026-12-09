import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  title: string
  artist: string
  artworkUrl?: string
  onCancel?: () => void
}

/** Covers the search screen while a picked song is looked up: which song, what is being done, and a moving sign. */
export function OpeningSong({ title, artist, artworkUrl, onCancel }: Props) {
  const { t } = useTranslation()
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    if (!onCancel) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="opening-song" role="status" aria-live="polite">
      {artworkUrl ? (
        <img className="opening-artwork" src={artworkUrl} alt="" width={96} height={96} />
      ) : (
        <span className="opening-artwork placeholder" aria-hidden="true">
          🎵
        </span>
      )}
      <p className="opening-title">
        <bdi dir="auto">{title}</bdi>
      </p>
      {artist && (
        <p className="opening-artist">
          <bdi dir="auto">{artist}</bdi>
        </p>
      )}
      <div className="equalizer" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
      <p className="opening-status">{t('findingLyricsChords')}</p>
      {onCancel && (
        <button type="button" ref={cancelRef} onClick={onCancel}>
          {t('cancel')}
        </button>
      )}
    </div>
  )
}
