import { useTranslation } from 'react-i18next'
import { useAppUpdate } from '../appUpdate'

/** "New version available – Update" banner, shown when a new service worker is waiting. */
export function UpdateBanner() {
  const { t } = useTranslation()
  const { needRefresh, update, dismiss } = useAppUpdate()
  if (!needRefresh) return null
  return (
    <aside className="update-banner" role="status" aria-label={t('updateAvailable')}>
      <p>{t('updateAvailable')}</p>
      <button type="button" className="update-button" onClick={update}>
        {t('update')}
      </button>
      <button type="button" className="dismiss" onClick={dismiss} aria-label={t('dismiss')}>
        ✕
      </button>
    </aside>
  )
}
