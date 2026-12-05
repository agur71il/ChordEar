import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { SyncClock } from '@chordear/core'
import { SongScreen } from './SongScreen'
import { demoSong } from '../api/demo'
import type { SongData } from '../api/types'
import type { KeyMatchEvent } from '../hooks/useSongKey'

const chordsOfLine = (index: number) =>
  Array.from(screen.getAllByRole('listitem')[index]!.querySelectorAll('bdi')).map((b) => b.textContent)
const openKeyCapo = () => fireEvent.click(screen.getByRole('button', { name: /^טון / }))

const auto = (shift: number, confidence: number, source: KeyMatchEvent['source'] = 'auto'): KeyMatchEvent => ({
  shift,
  confidence,
  method: 'timed',
  source,
})

function setup(song: SongData = demoSong, extra: Partial<Parameters<typeof SongScreen>[0]> = {}) {
  const clock = new SyncClock(() => 0)
  clock.anchor(0)
  const onKeyOutcome = vi.fn()
  const props = { song, clock, onBack: () => {}, onKeyOutcome, ...extra }
  const view = render(<SongScreen {...props} />)
  const update = (more: Partial<Parameters<typeof SongScreen>[0]>) => view.rerender(<SongScreen {...props} {...more} />)
  return { update, onKeyOutcome }
}

describe('SongScreen key', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('starts at the capo the chord sheet was written for: same shapes, sounding key, capo shown', () => {
    setup({ ...demoSong, capo: 2 })
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
    const button = screen.getByRole('button', { name: /^טון / })
    expect(button).toHaveAccessibleName('טון Bm, קאפו 2')
    openKeyCapo()
    expect(screen.getByText('האקורדים כתובים לקאפו 2')).toBeInTheDocument()
  })

  it('applies a confident detection with an Undo notice', () => {
    const { update, onKeyOutcome } = setup()
    update({ keyMatch: auto(2, 0.5) })
    expect(chordsOfLine(0)).toEqual(['Bm', 'G'])
    expect(screen.getByText(/הטון הותאם .*\+2/)).toBeInTheDocument()
    expect(onKeyOutcome).toHaveBeenCalledWith('applied')
    fireEvent.click(screen.getByRole('button', { name: 'בטל' }))
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
    expect(onKeyOutcome).toHaveBeenCalledWith('undone')
  })

  it('measures the detection against the capo default (sheet for capo 2, audio matches +2 → nothing to do)', () => {
    const { update } = setup({ ...demoSong, capo: 2 })
    update({ keyMatch: auto(2, 0.9) })
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
    expect(screen.queryByText(/הטון הותאם/)).not.toBeInTheDocument()
  })

  it('only suggests a medium-confidence detection', () => {
    const { update } = setup()
    update({ keyMatch: auto(-1, 0.18) })
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
    expect(screen.getByText(/נשמע כמו .*−1/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'החל' }))
    expect(chordsOfLine(0)).toEqual(['Abm', 'E'])
  })

  it('ignores low confidence and automatic detections after the user changed the key', () => {
    const { update } = setup()
    update({ keyMatch: auto(3, 0.05) })
    expect(screen.queryByText(/נשמע כמו|הטון הותאם/)).not.toBeInTheDocument()
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
    openKeyCapo()
    fireEvent.click(screen.getByRole('button', { name: 'העלה טון' }))
    update({ keyMatch: auto(3, 0.9, 'resync') })
    expect(chordsOfLine(0)).toEqual(['Bbm', 'F#'])
  })

  it('"Detect key" asks the app to listen, and its result applies even after manual changes', () => {
    const onDetectKey = vi.fn()
    const { update } = setup(demoSong, { onDetectKey })
    openKeyCapo()
    fireEvent.click(screen.getByRole('button', { name: 'העלה טון' }))
    fireEvent.click(screen.getByRole('button', { name: 'זהה טון' }))
    expect(onDetectKey).toHaveBeenCalled()
    update({ onDetectKey, detectingKey: true })
    expect(screen.getByRole('button', { name: 'מאזין…' })).toBeDisabled()
    update({ onDetectKey, detectingKey: false, keyMatch: auto(-2, 0.2, 'manual') })
    expect(chordsOfLine(0)).toEqual(['Gm', 'Eb'])
  })

  it('tells the user when a manual detection is inconclusive', () => {
    const { update } = setup(demoSong, { onDetectKey: () => {} })
    update({ onDetectKey: () => {}, keyMatch: auto(4, 0.02, 'manual') })
    expect(screen.getByText(/לא הצלחנו לזהות את הטון/)).toBeInTheDocument()
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
  })
})
