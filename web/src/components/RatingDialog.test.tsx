import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RatingDialog } from './RatingDialog'

function setup(alreadyRated = false) {
  const onSubmit = vi.fn()
  const onClose = vi.fn()
  render(<RatingDialog onSubmit={onSubmit} onClose={onClose} alreadyRated={alreadyRated} />)
  return { onSubmit, onClose, user: userEvent.setup(), dialog: screen.getByRole('dialog', { name: 'דרג את איכות השיר' }) }
}

const group = (name: string) => screen.getByRole('radiogroup', { name })

describe('RatingDialog', () => {
  it('has five optional 1–5 radio groups, all "not rated" at first, and Send disabled', () => {
    const { dialog } = setup()
    expect(within(dialog).getAllByRole('radiogroup')).toHaveLength(5)
    for (const name of ['זיהוי השיר', 'מילים', 'סנכרון', 'טון', 'אקורדים']) {
      expect(within(group(name)).getAllByRole('radio')).toHaveLength(6)
      expect(within(group(name)).getByRole('radio', { name: 'ללא דירוג' })).toBeChecked()
    }
    expect(within(dialog).getByRole('button', { name: 'שלח' })).toBeDisabled()
  })

  it('sends only the categories that were rated, plus the trimmed comment', async () => {
    const { user, onSubmit } = setup()
    await user.click(within(group('מילים')).getByRole('radio', { name: '2 מתוך 5' }))
    await user.click(within(group('אקורדים')).getByRole('radio', { name: '5 מתוך 5' }))
    // Changing your mind back to "not rated" removes the category.
    await user.click(within(group('סנכרון')).getByRole('radio', { name: '3 מתוך 5' }))
    await user.click(within(group('סנכרון')).getByRole('radio', { name: 'ללא דירוג' }))
    await user.type(screen.getByRole('textbox', { name: 'הערה (לא חובה)' }), '  wrong key  ')
    await user.click(screen.getByRole('button', { name: 'שלח' }))
    expect(onSubmit).toHaveBeenCalledWith({ ratings: { lyrics: 2, chords: 5 }, comment: 'wrong key' })
  })

  it('can send a comment alone; the comment is capped at 1000 characters', async () => {
    const { user, onSubmit } = setup()
    const box = screen.getByRole('textbox', { name: 'הערה (לא חובה)' })
    expect(box).toHaveAttribute('maxLength', '1000')
    await user.type(box, 'wrong song')
    await user.click(screen.getByRole('button', { name: 'שלח' }))
    expect(onSubmit).toHaveBeenCalledWith({ ratings: {}, comment: 'wrong song' })
  })

  it('closes with Escape, ✕ and Cancel without sending', async () => {
    const { user, onClose, onSubmit } = setup()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'סגור' }))
    await user.click(screen.getByRole('button', { name: 'ביטול' }))
    expect(onClose).toHaveBeenCalledTimes(3)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('tells the user when the song was rated before', () => {
    setup(true)
    expect(screen.getByText('כבר דירגת את השיר – אפשר לדרג שוב.')).toBeInTheDocument()
  })
})
