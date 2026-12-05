import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_COMMENT } from '../feedback/context'
import { GENERAL_CATEGORIES, type GeneralCategory } from '../feedback/general'

interface Props {
  onSubmit: (input: { category: GeneralCategory; comment: string }) => void
  onClose: () => void
}

const CATEGORY_KEYS: Record<GeneralCategory, string> = {
  bug: 'feedbackBug',
  idea: 'feedbackIdea',
  'missing-song': 'feedbackMissingSong',
  other: 'feedbackOther',
}

/** Bottom sheet for a general comment (bug / idea / missing song / other). Escape / ✕ / backdrop close it. */
export function GeneralFeedbackDialog({ onSubmit, onClose }: Props) {
  const { t } = useTranslation()
  const [category, setCategory] = useState<GeneralCategory>('bug')
  const [comment, setComment] = useState('')
  const closeRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const canSend = comment.trim().length > 0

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
    if (canSend) onSubmit({ category, comment: comment.trim() })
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
          <h2 id={`${id}-title`}>{t('generalFeedback')}</h2>
          <button type="button" className="popover-close" ref={closeRef} onClick={onClose} aria-label={t('close')}>
            ✕
          </button>
        </div>
        <p className="note">{t('generalFeedbackIntro')}</p>
        <fieldset className="category-row" role="radiogroup" aria-labelledby={`${id}-category`}>
          <legend id={`${id}-category`}>{t('feedbackCategory')}</legend>
          {GENERAL_CATEGORIES.map((c) => (
            <label key={c} className={`chip${category === c ? ' on' : ''}`}>
              <input type="radio" name={`${id}-category`} value={c} checked={category === c} onChange={() => setCategory(c)} />
              {t(CATEGORY_KEYS[c])}
            </label>
          ))}
        </fieldset>
        <label className="comment-field">
          <span>{t('generalFeedbackText')}</span>
          <textarea
            value={comment}
            maxLength={MAX_COMMENT}
            rows={5}
            dir="auto"
            placeholder={t('generalFeedbackPlaceholder')}
            onChange={(e) => setComment(e.target.value)}
          />
        </label>
        <p className="note small">{t('generalFeedbackPrivacy')}</p>
        <div className="sheet-actions">
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="submit" className="primary" disabled={!canSend}>
            {t('send')}
          </button>
        </div>
      </form>
    </div>
  )
}
