import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { demoCandidates, demoSong } from '../api/demo'
import type { Api } from '../api/types'
import { HelperSheet } from './HelperSheet'

function setup(overrides: Partial<Pick<Api, 'getSong' | 'candidates'>> = {}) {
  const api = {
    getSong: vi.fn<Api['getSong']>(async () => demoSong),
    candidates: vi.fn<NonNullable<Api['candidates']>>(async () => demoCandidates),
    ...overrides,
  }
  const onApply = vi.fn()
  const onClose = vi.fn()
  const onNewSearch = vi.fn()
  render(
    <HelperSheet
      api={api}
      initial={{ title: 'Song', artist: 'Artist', durationMs: 200_000 }}
      reason="noLyrics"
      onApply={onApply}
      onClose={onClose}
      onNewSearch={onNewSearch}
      errorMessage={() => 'error'}
    />,
  )
  return { api, onApply, onClose, onNewSearch, user: userEvent.setup() }
}

describe('HelperSheet', () => {
  it('lists chord sheets and lyrics and applies the picks', async () => {
    const { api, onApply, user } = setup()
    expect(screen.getByRole('dialog', { name: 'חיפוש מילים / אקורדים אחרים' })).toHaveAccessibleDescription(
      /מצאנו אקורדים אבל לא מילים/,
    )
    expect(api.candidates).toHaveBeenCalledWith({ title: 'Song', artist: 'Artist' })

    const chords = await screen.findByRole('radiogroup', { name: 'דפי אקורדים' })
    const lyrics = screen.getByRole('radiogroup', { name: 'מילים' })
    const apply = screen.getByRole('button', { name: 'החל' })
    expect(apply).toBeDisabled()

    await user.click(within(chords).getByRole('radio', { name: /Nagnu/ }))
    await user.click(within(lyrics).getAllByRole('radio', { name: /מסונכרן/ })[0]!)
    expect(within(lyrics).getByText('✓ מסונכרן')).toBeInTheDocument()
    await user.click(apply)

    expect(api.getSong).toHaveBeenCalledWith({
      title: 'Song',
      artist: 'Artist',
      durationMs: 200_000,
      chordsId: 'demo-nagnu',
      lyricsId: 'demo-lrclib-1',
    })
    expect(onApply).toHaveBeenCalledWith(demoSong)
  })

  it('searches again with corrected names (and can apply them without picks)', async () => {
    const { api, user } = setup()
    await screen.findByRole('radiogroup', { name: 'דפי אקורדים' })
    const title = screen.getByRole('textbox', { name: 'שיר' })
    await user.clear(title)
    await user.type(title, 'Other{Enter}')
    expect(api.candidates).toHaveBeenLastCalledWith({ title: 'Other', artist: 'Artist' })
    await screen.findByRole('radiogroup', { name: 'דפי אקורדים' })
    await user.click(screen.getByRole('button', { name: 'החל' }))
    // Different song names: the recognized duration no longer applies.
    expect(api.getSong).toHaveBeenCalledWith({ title: 'Other', artist: 'Artist' })
  })

  it('says so when the picked version could not be loaded', async () => {
    const { onApply, user } = setup({ getSong: vi.fn(async () => null) })
    await user.click(await screen.findByRole('radio', { name: /Tab4U/ }))
    await user.click(screen.getByRole('button', { name: 'החל' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('לא הצלחנו לטעון את הגרסה הזו')
    expect(onApply).not.toHaveBeenCalled()
  })

  it('closes with Escape and goes to the new-song search', async () => {
    const { onClose, onNewSearch, user } = setup()
    expect(screen.getByRole('button', { name: 'סגור' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'חפש שיר אחר' }))
    expect(onNewSearch).toHaveBeenCalledWith({ title: 'Song', artist: 'Artist' })
  })
})
