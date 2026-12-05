import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MicOnBanner } from '../components/MicOnBanner'

interface Props {
  durationMs: number
  phase: 'recording' | 'identifying'
  attempt?: number
  onCancel: () => void
}

export function ListeningScreen({ durationMs, phase, attempt = 1, onCancel }: Props) {
  const { t } = useTranslation()
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(durationMs / 1000))

  useEffect(() => {
    if (phase !== 'recording') return
    const id = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(id)
  }, [phase])

  return (
    <main className="screen listening" aria-live="polite">
      <button type="button" className="close" onClick={onCancel} aria-label={t('cancel')}>
        ✕
      </button>
      <div className="pulse" aria-hidden="true">
        🎤
      </div>
      <p className="status">{phase === 'recording' ? t('listening', { seconds: secondsLeft }) : t('identifying')}</p>
      <p className="hint">{attempt > 1 ? t('stillListening') : t('holdNear')}</p>
      {phase === 'recording' && <MicOnBanner />}
    </main>
  )
}
