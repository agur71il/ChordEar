import { useTranslation } from 'react-i18next'

/** Shown whenever the microphone is recording: tells the user it is on and asks for quiet. */
export function MicOnBanner() {
  const { t } = useTranslation()
  return (
    <p className="mic-on-banner" role="status">
      <span className="mic-on-dot" aria-hidden="true" />
      <span aria-hidden="true">🎙️ </span>
      {t('micOnQuiet')}
    </p>
  )
}
