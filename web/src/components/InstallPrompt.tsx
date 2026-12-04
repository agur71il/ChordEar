import { useTranslation } from 'react-i18next'
import { useInstallPrompt } from '../hooks/useInstallPrompt'

/** "Install app" button (Chrome/Android) or a dismissible Add-to-Home-Screen hint (iOS Safari). */
export function InstallPrompt() {
  const { t } = useTranslation()
  const { canInstall, promptInstall, showIosHint, dismissIosHint } = useInstallPrompt()

  if (canInstall) {
    return (
      <button type="button" className="install-button" onClick={() => void promptInstall()}>
        {t('installApp')}
      </button>
    )
  }
  if (!showIosHint) return null
  return (
    <aside className="install-hint" aria-label={t('installApp')}>
      <p>{t('iosInstallHint')}</p>
      <button type="button" className="dismiss" onClick={dismissIosHint} aria-label={t('dismiss')}>
        ✕
      </button>
    </aside>
  )
}
