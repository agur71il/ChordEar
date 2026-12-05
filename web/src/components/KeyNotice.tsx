import { useTranslation } from 'react-i18next'
import type { KeyNotice as Notice } from '../hooks/useSongKey'

interface Props {
  notice: Notice
  onUndo: () => void
  onApply: () => void
  onDismiss: () => void
  /** Lift above the "back to current line" pill. */
  raised?: boolean
}

const formatShift = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')

/** "Key adjusted +2 to match the recording · Undo" / "Sounds like +2 · Apply" after a key detection. */
export function KeyNotice({ notice, onUndo, onApply, onDismiss, raised = false }: Props) {
  const { t } = useTranslation()
  const shift = formatShift(notice.delta)
  const bdiShift = { shift: `\u2066${shift}\u2069` }
  return (
    <div className={`key-notice${raised ? ' raised' : ''}`} role="status">
      <span className="key-notice-text">
        {notice.kind === 'applied' && t('keyAdjusted', bdiShift)}
        {notice.kind === 'suggest' && t('keySuggest', bdiShift)}
        {notice.kind === 'same' && t('keySame')}
        {notice.kind === 'unsure' && t('keyUnsure')}
      </span>
      {notice.kind === 'applied' && (
        <button type="button" className="key-notice-action" onClick={onUndo}>
          {t('keyUndo')}
        </button>
      )}
      {notice.kind === 'suggest' && (
        <button type="button" className="key-notice-action" onClick={onApply}>
          {t('keyApply')}
        </button>
      )}
      <button type="button" className="key-notice-close" onClick={onDismiss} aria-label={t('dismiss')}>
        ✕
      </button>
    </div>
  )
}
