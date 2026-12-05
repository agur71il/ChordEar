import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_COMMENT, RATING_KEYS, type RatingInput, type RatingKey, type Ratings } from '../feedback/context'

interface Props {
  onSubmit: (input: RatingInput) => void
  onClose: () => void
  /** This song was already rated on this device (shown as a note; rating again is allowed). */
  alreadyRated?: boolean
}

const LABEL_KEYS: Record<RatingKey, string> = {
  detection: 'ratingDetection',
  lyrics: 'ratingLyrics',
  sync: 'ratingSync',
  key: 'ratingKey',
  chords: 'ratingChords',
}

/** Bottom sheet with optional 1–5 star ratings per category and a comment. Escape / ✕ / backdrop close it. */
export function RatingDialog({ onSubmit, onClose, alreadyRated = false }: Props) {
  const { t } = useTranslation()
  const [ratings, setRatings] = useState<Ratings>({})
  const [comment, setComment] = useState('')
  const closeRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const canSend = Object.keys(ratings).length > 0 || comment.trim().length > 0

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const setRating = (key: RatingKey, value: number) =>
    setRatings((prev) => {
      const next = { ...prev }
      if (value > 0) next[key] = value
      else delete next[key]
      return next
    })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (canSend) onSubmit({ ratings, comment: comment.trim() })
  }

  return (
    <div className="backdrop sheet-backdrop" onClick={onClose}>
      <form
        className="rating-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="sheet-header">
          <h2 id={`${id}-title`}>{t('rateSong')}</h2>
          <button type="button" className="popover-close" ref={closeRef} onClick={onClose} aria-label={t('close')}>
            ✕
          </button>
        </div>
        <p className="note">{alreadyRated ? t('alreadyRated') : t('rateIntro')}</p>
        {RATING_KEYS.map((key) => {
          const value = ratings[key] ?? 0
          return (
            <fieldset key={key} className="rating-row" role="radiogroup" aria-labelledby={`${id}-${key}-label`}>
              <legend id={`${id}-${key}-label`}>{t(LABEL_KEYS[key])}</legend>
              <div className="stars" dir="ltr">
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <label
                    key={n}
                    className={n === 0 ? 'star not-rated' : `star${n <= value ? ' on' : ''}`}
                    title={n === 0 ? t('notRated') : t('starsOf5', { n })}
                  >
                    <input
                      type="radio"
                      name={`${id}-${key}`}
                      value={n}
                      checked={value === n}
                      onChange={() => setRating(key, n)}
                      aria-label={n === 0 ? t('notRated') : t('starsOf5', { n })}
                    />
                    <span aria-hidden="true">{n === 0 ? '—' : n <= value ? '★' : '☆'}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )
        })}
        <label className="comment-field">
          <span>{t('feedbackComment')}</span>
          <textarea
            value={comment}
            maxLength={MAX_COMMENT}
            rows={3}
            dir="auto"
            placeholder={t('commentPlaceholder')}
            onChange={(e) => setComment(e.target.value)}
          />
        </label>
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
