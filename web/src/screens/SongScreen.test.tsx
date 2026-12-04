import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { SyncClock } from '@chordear/core'
import { SongScreen } from './SongScreen'
import { demoSong } from '../api/demo'

let t = 0
const now = () => t

function renderSong(position = 0) {
  const clock = new SyncClock(now)
  clock.anchor(position)
  render(<SongScreen song={demoSong} clock={clock} onBack={() => {}} />)
  return clock
}

const chordsOfLine = (index: number) =>
  Array.from(screen.getAllByRole('listitem')[index]!.querySelectorAll('bdi')).map((b) => b.textContent)

describe('SongScreen', () => {
  beforeEach(() => {
    t = 0
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('renders chords above lyrics in an RTL list with LTR chord names', () => {
    renderSong()
    expect(screen.getByRole('list')).toHaveAttribute('dir', 'rtl')
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
    expect(screen.getAllByRole('listitem')[0]!.querySelector('bdi')).toHaveAttribute('dir', 'ltr')
  })

  it('uses the chorus chords for the repeated chorus line', () => {
    renderSong()
    expect(chordsOfLine(4)).toEqual(['C', 'G/B'])
    expect(chordsOfLine(6)).toEqual(['C', 'G/B'])
  })

  it('transposes all chords and shows the new key', () => {
    renderSong()
    fireEvent.click(screen.getByRole('button', { name: 'העלה טון' }))
    fireEvent.click(screen.getByRole('button', { name: 'העלה טון' }))
    expect(chordsOfLine(0)).toEqual(['Bm', 'G'])
    expect(chordsOfLine(4)).toEqual(['D', 'A/C#'])
    expect(within(screen.getByRole('status', { name: 'טון' })).getByText('Bm')).toBeInTheDocument()
  })

  it('applies capo shapes and clamps capo at 0', () => {
    renderSong()
    fireEvent.click(screen.getByRole('button', { name: 'הורד קאפו' }))
    expect(screen.getByRole('status', { name: 'קאפו' })).toHaveTextContent('0')
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' }))
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' }))
    expect(chordsOfLine(0)).toEqual(['Gm', 'Eb'])
  })

  it('moves the highlight as the song plays and dims past lines', () => {
    renderSong(2_500)
    const items = () => screen.getAllByRole('listitem')
    expect(items()[0]).toHaveAttribute('aria-current', 'true')

    act(() => {
      t = 4_000 // 2.5s + 4s = 6.5s -> second line
      vi.advanceTimersByTime(200)
    })
    expect(items()[1]).toHaveAttribute('aria-current', 'true')
    expect(items()[0]).toHaveClass('past')
    expect(items()[2]).not.toHaveClass('past')
  })

  it('pauses and resumes the clock', () => {
    const clock = renderSong(1_000)
    fireEvent.click(screen.getByRole('button', { name: 'השהה' }))
    expect(clock.isRunning).toBe(false)
    expect(screen.getByText('מושהה')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'נגן' }))
    expect(clock.isRunning).toBe(true)
  })

  it('opens a diagram for the displayed chord and closes it with Escape', () => {
    renderSong()
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' }))
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' })) // Am -> Gm shape
    fireEvent.click(within(screen.getAllByRole('listitem')[0]!).getByRole('button', { name: 'Gm' }))

    const dialog = screen.getByRole('dialog', { name: 'אקורד Gm' })
    expect(within(dialog).getByRole('img', { name: 'אקורד Gm' })).toBeInTheDocument()
    expect(dialog.querySelector('.barre')).not.toBeNull()
    expect(within(dialog).getByRole('button', { name: 'סגור' })).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows "no diagram" for unknown chords and closes from the button', () => {
    const song = {
      ...demoSong,
      lines: [{ timeMs: 0, text: 'x', matched: true, segments: [{ chord: 'Cdim', text: 'x' }] }],
    }
    render(<SongScreen song={song} clock={new SyncClock(now)} onBack={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cdim' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('אין תרשים לאקורד הזה')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'סגור' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('switches the chord source from the ⋮ menu', () => {
    const onChangeSource = vi.fn()
    const song = { ...demoSong, sources: { chords: 'tab4u' } }
    render(<SongScreen song={song} clock={new SyncClock(now)} onBack={() => {}} onChangeSource={onChangeSource} />)

    const menuButton = screen.getByRole('button', { name: 'אפשרויות נוספות' })
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(menuButton)
    const menu = screen.getByRole('menu', { name: 'מקור האקורדים' })
    const items = within(menu).getAllByRole('menuitemradio')
    expect(items.map((i) => i.textContent)).toEqual(['Tab4U', 'Nagnu', 'Ultimate Guitar', 'E-Chords'])
    expect(within(menu).getByRole('menuitemradio', { name: 'Tab4U' })).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Ultimate Guitar' }))
    expect(onChangeSource).toHaveBeenCalledWith('ultimate-guitar')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('closes the ⋮ menu on a tap outside it', () => {
    render(<SongScreen song={demoSong} clock={new SyncClock(now)} onBack={() => {}} onChangeSource={() => {}} />)
    const menuButton = screen.getByRole('button', { name: 'אפשרויות נוספות' })
    fireEvent.click(menuButton)
    fireEvent.pointerDown(screen.getByRole('menu'))
    expect(screen.getByRole('menu')).toBeInTheDocument()

    fireEvent.pointerDown(screen.getByRole('list'))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows a note when the song has no chords', () => {
    const song = {
      ...demoSong,
      lines: demoSong.lines.map((l) => ({ ...l, segments: [{ text: l.text }] })),
    }
    render(<SongScreen song={song} clock={new SyncClock(now)} onBack={() => {}} />)
    expect(screen.getByText('לא נמצאו אקורדים לשיר הזה.')).toBeInTheDocument()
  })

  it('does not show the no-chords note when chords exist', () => {
    renderSong()
    expect(screen.queryByText('לא נמצאו אקורדים לשיר הזה.')).not.toBeInTheDocument()
  })
})
