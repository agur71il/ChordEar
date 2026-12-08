import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_COMMENT } from '../feedback/context'

interface Props {
  /** Sends the report (the comment may be empty). */
  onSubmit: (comment: string) => void
  onClose: () => void
}

/** "Report a problem" sheet: an optional comment; what happened recently is attached automatically. */
export function ReportProblemDialog({ onSubmit, onClose }: Props) {
  const { t } = useTranslation()
  const [comment, setComment] = useState('')
  const closeRef = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit(comment.trim())
  }

  return (
    <div className="backdrop sheet-backdrop" onClick={onClose}>
      <form
        className="rating-sheet general-feedback"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="sheet-header">
          <h2 id={`${id}-title`}>{t('reportProblem')}</h2>
          <button type="button" className="popover-close" ref={closeRef} onClick={onClose} aria-label={t('close')}>
            ✕
          </button>
        </div>
        <p className="note">{t('reportProblemIntro')}</p>
        <label className="comment-field">
          <span>{t('reportProblemComment')}</span>
          <textarea
            value={comment}
            maxLength={MAX_COMMENT}
            rows={4}
            dir="auto"
            placeholder={t('reportProblemPlaceholder')}
            onChange={(e) => setComment(e.target.value)}
          />
        </label>
        <p className="note small">{t('reportProblemPrivacy')}</p>
        <div className="sheet-actions">
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="submit" className="primary">
            {t('send')}
          </button>
        </div>
      </form>
    </div>
  )
}
