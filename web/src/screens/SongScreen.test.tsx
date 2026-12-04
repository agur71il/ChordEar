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
})
