import { useTranslation } from 'react-i18next'
import { useInstallPrompt } from '../hooks/useInstallPrompt'

const HINT_KEYS = {
  ios: 'iosInstallHint',
  samsung: 'installHintSamsung',
  chrome: 'installHintChrome',
  firefox: 'installHintFirefox',
  android: 'installHintAndroid',
  desktop: 'installHintDesktop',
} as const

/** "Install app" button where the browser offers it, else the steps in the browser's menu (dismissible). */
export function InstallPrompt() {
  const { t, i18n } = useTranslation()
  const { canInstall, promptInstall, hint, failed, dismissHint } = useInstallPrompt({ uiLang: i18n.language })

  if (canInstall) {
    return (
      <button type="button" className="install-button" onClick={() => void promptInstall()}>
        {t('installApp')}
      </button>
    )
  }
  if (!hint) return null
  return (
    <aside className="install-hint" aria-label={t('installApp')} role={failed ? 'alert' : undefined}>
      <p>
        {failed && <strong>{t('installFailed')} </strong>}
        {t(HINT_KEYS[hint])}
      </p>
      <button type="button" className="dismiss" onClick={dismissHint} aria-label={t('dismiss')}>
        ✕
      </button>
    </aside>
  )
}
