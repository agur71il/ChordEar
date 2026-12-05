import { useTranslation } from 'react-i18next'

interface Props {
  title: string
  artist: string
  onCancel: () => void
}

/** Shown while a known song (recent, favorite, typed name) is looked up. */
export function LoadingScreen({ title, artist, onCancel }: Props) {
  const { t } = useTranslation()
  return (
    <main className="screen listening" aria-live="polite">
      <button type="button" className="close" onClick={onCancel} aria-label={t('cancel')}>
        ✕
      </button>
      <div className="pulse" aria-hidden="true">
        🎸
      </div>
      <p className="status">{t('locatingSong')}</p>
      <p className="hint">
        <bdi dir="auto">{title}</bdi>
        {artist && (
          <>
            {' – '}
            <bdi dir="auto">{artist}</bdi>
          </>
        )}
      </p>
    </main>
  )
}
