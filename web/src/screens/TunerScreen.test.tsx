import { describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LiveInput } from '../hooks/recorder'
import { MicError } from '../hooks/recorder'
import { TunerScreen } from './TunerScreen'

const RATE = 48_000

function pluck(hz: number): Float32Array {
  const harmonics = [0.35, 1, 0.7, 0.45, 0.3]
  return Float32Array.from({ length: 4096 }, (_, i) =>
    harmonics.reduce((v, amp, h) => v + 0.3 * amp * Math.sin(2 * Math.PI * hz * (h + 1) * (i / RATE)), 0),
  )
}

function fakeMic() {
  const mic = { send: (() => {}) as (samples: Float32Array) => void, stopped: false }
  const input: LiveInput = vi.fn(async (onFrame) => {
    mic.send = (samples) => act(() => onFrame(samples, RATE))
    return () => {
      mic.stopped = true
    }
  })
  return { mic, input }
}

const status = () => document.querySelector<HTMLElement>('.tuner-display')!
const announced = () => screen.getAllByRole('status').find((el) => el.classList.contains('visually-hidden'))!

describe('TunerScreen', () => {
  it('shows the note, how far off the nearest string is, and when it is in tune', async () => {
    const { mic, input } = fakeMic()
    const { unmount } = render(<TunerScreen input={input} onClose={() => {}} />)
    await waitFor(() => expect(announced()).toHaveTextContent('נגן מיתר…'))
    expect(screen.getByText(/המיקרופון פועל – רק לכיוון/)).toBeInTheDocument()

    // The A string, 30 cents sharp.
    for (let i = 0; i < 3; i++) mic.send(pluck(110 * 2 ** (30 / 1200)))
    expect(status()).toHaveTextContent('A2')
    expect(status()).toHaveTextContent(/גבוה ב-(29|30|31) סנט – שחרר מעט את המיתר/)
    expect(screen.getByRole('button', { name: 'מיתר 5 – A' })).toHaveClass('on')
    // Screen readers hear the state, not every cent.
    expect(announced()).toHaveTextContent('גבוה מדי – מיתר 5 (A): לשחרר')
    expect(status()).not.toHaveAttribute('aria-live')

    // Low E, a bit flat, then right on (the needle glides there over a moment).
    for (let i = 0; i < 5; i++) mic.send(pluck(80))
    expect(status()).toHaveTextContent(/נמוך ב-\d+ סנט – הדק מעט את המיתר/)
    mic.send(pluck(82.41))
    expect(status()).not.toHaveClass('in-tune')
    for (let i = 0; i < 12; i++) mic.send(pluck(82.41))
    expect(status()).toHaveTextContent('מכוון ✓ (מיתר 6 – E)')
    expect(status()).toHaveClass('in-tune')

    unmount()
    expect(mic.stopped).toBe(true)
  })

  it('strings start grey, turn green once tuned and stay green when played again, and go grey after a clear drift', async () => {
    const { mic, input } = fakeMic()
    render(<TunerScreen input={input} onClose={() => {}} />)
    await waitFor(() => expect(announced()).toHaveTextContent('נגן מיתר…'))
    // Each string rings for a moment (about 6 readings; a second is about 15).
    const play = (samples: Float32Array, frames = 6) => {
      for (let i = 0; i < frames; i++) mic.send(samples)
    }
    const row = (number: number, name: string) => screen.getByRole('button', { name: `מיתר ${number} – ${name}` })
    for (const [n, name] of [[6, 'E'], [5, 'A'], [1, 'E']] as const) expect(row(n, name)).toHaveClass('idle')

    // Low E in tune: green and vibrating while played …
    play(pluck(82.41))
    expect(row(6, 'E')).toHaveClass('in-tune', 'on')
    expect(row(6, 'E').querySelectorAll('.wave')).toHaveLength(2)
    // … and still green while another string is played out of tune.
    play(pluck(104))
    expect(row(5, 'A')).toHaveClass('off', 'on')
    expect(row(6, 'E')).toHaveClass('tuned')
    expect(row(6, 'E').querySelector('.wave')).toBeNull()
    // A string that stayed off is grey once another one is played.
    play(pluck(196))
    expect(row(5, 'A')).toHaveClass('idle')

    // The tuned low E played again, a little sharp (as a fresh pluck is): it stays green.
    play(pluck(82.41 * 2 ** (10 / 1200)), 20)
    expect(row(6, 'E')).toHaveClass('in-tune', 'on')
    play(pluck(196))
    expect(row(6, 'E')).toHaveClass('tuned')

    // Clearly flat for a short moment: still green; for about a second: back to grey.
    play(pluck(79), 4)
    play(pluck(196))
    expect(row(6, 'E')).toHaveClass('tuned')
    play(pluck(79), 15)
    play(pluck(196))
    expect(row(6, 'E')).toHaveClass('idle')
    expect(screen.queryByText('הגיטרה מכוונת 🎸')).not.toBeInTheDocument()

    for (const s of [82.41, 110, 146.83, 196, 246.94, 329.63]) play(pluck(s))
    expect(screen.getByText('הגיטרה מכוונת 🎸')).toBeInTheDocument()
  })

  it('a tapped string is the target even when another one is closer', async () => {
    const { mic, input } = fakeMic()
    render(<TunerScreen input={input} onClose={() => {}} />)
    await waitFor(() => expect(announced()).toHaveTextContent('נגן מיתר…'))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'מיתר 4 – D' }))
    expect(screen.getByRole('button', { name: 'מיתר 4 – D' })).toHaveAttribute('aria-pressed', 'true')
    // An A (110 Hz) is far below D (146.8 Hz): tighten.
    for (let i = 0; i < 3; i++) mic.send(pluck(110))
    expect(status()).toHaveTextContent(/נמוך ב-\d+ סנט/)
    await user.click(screen.getByRole('button', { name: 'אוטומטי' }))
    for (let i = 0; i < 3; i++) mic.send(pluck(110))
    expect(status()).toHaveTextContent('מכוון ✓ (מיתר 5 – A)')
  })

  it('a lone reading of another string (rung along by the played one) neither moves the needle nor lights that string', async () => {
    const { mic, input } = fakeMic()
    render(<TunerScreen input={input} onClose={() => {}} />)
    await waitFor(() => expect(announced()).toHaveTextContent('נגן מיתר…'))
    const row = (number: number, name: string) => screen.getByRole('button', { name: `מיתר ${number} – ${name}` })
    const highE = pluck(329.63)
    for (let i = 0; i < 6; i++) mic.send(highE)
    expect(row(1, 'E')).toHaveClass('in-tune', 'on')

    // The open A and low E ring along: now and then a frame reads A2 (E4 ÷ 3) or E2 (E4 ÷ 4), both "in tune".
    for (const slip of [pluck(110), pluck(82.41), pluck(110), pluck(110), pluck(82.41)]) {
      mic.send(slip)
      expect(status()).toHaveTextContent('E4')
      mic.send(highE)
    }
    expect(row(5, 'A')).toHaveClass('idle')
    expect(row(6, 'E')).toHaveClass('idle')
    expect(row(1, 'E')).toHaveClass('in-tune', 'on')

    // Really playing the A: it takes over after a moment.
    for (let i = 0; i < 5; i++) mic.send(pluck(110))
    expect(status()).toHaveTextContent('E4')
    for (let i = 0; i < 6; i++) mic.send(pluck(110))
    expect(status()).toHaveTextContent('A2')
    expect(row(5, 'A')).toHaveClass('in-tune', 'on')
    expect(row(1, 'E')).toHaveClass('tuned')
  })

  it('explains when the microphone is not allowed', async () => {
    const input: LiveInput = vi.fn(async () => Promise.reject(new MicError('denied')))
    render(<TunerScreen input={input} onClose={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/מיקרופון/)
  })
})
