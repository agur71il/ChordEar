import { useTranslation } from 'react-i18next'

/** Shown whenever the microphone is recording: tells the user it is on and asks for quiet (or `text`). */
export function MicOnBanner({ text }: { text?: string }) {
  const { t } = useTranslation()
  return (
    <p className="mic-on-banner" role="status">
      <span className="mic-on-dot" aria-hidden="true" />
      <span aria-hidden="true">🎙️ </span>
      {text ?? t('micOnQuiet')}
    </p>
  )
}
