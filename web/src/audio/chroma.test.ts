import { describe, expect, it } from 'vitest'
import type { TimedChordLine } from '@chordear/core'
import { computeChroma, decodeWav, fft } from './chroma'
import { detectKey, keyAction } from './keyDetect'
import { encodeWav16 } from './wav'
import type { SongData } from '../api/types'
import { renderChords } from '../test/synth'

const RATE = 16_000
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

function tones(freqs: number[], seconds: number, amp = 0.2): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE))
  for (let i = 0; i < out.length; i++) {
    for (const f of freqs) out[i]! += (amp * Math.sin((2 * Math.PI * f * i) / RATE)) / freqs.length
  }
  return out
}

const topPitchClasses = (chroma: ArrayLike<number>, n: number) =>
  [...Array.from(chroma).entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([pc]) => pc)
    .sort((a, b) => a - b)

/** Mean chroma over all frames. */
const average = (frames: { chroma: ArrayLike<number> }[]) =>
  Array.from({ length: 12 }, (_, i) => frames.reduce((s, f) => s + f.chroma[i]!, 0) / frames.length)

describe('fft', () => {
  it('puts a pure cosine in its bin', () => {
    const n = 64
    const re = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / n))
    const im = new Float64Array(n)
    fft(re, im)
    const mags = Array.from(re, (r, k) => Math.hypot(r, im[k]!))
    expect(mags[5]).toBeCloseTo(n / 2)
    expect(mags[59]).toBeCloseTo(n / 2)
    expect(mags[4]).toBeCloseTo(0)
  })
})

describe('computeChroma', () => {
  it('a 440 Hz sine is all A (pitch class 9)', () => {
    const frames = computeChroma({ samples: tones([440], 1), rate: RATE })
    expect(frames.length).toBeGreaterThan(5)
    const mean = average(frames)
    expect(topPitchClasses(mean, 1)).toEqual([9])
    expect(mean[9]).toBeGreaterThan(0.8)
  })

  it('a C major triad is C, E and G', () => {
    const frames = computeChroma({ samples: tones([hz(60), hz(64), hz(67)], 1), rate: RATE })
    expect(topPitchClasses(average(frames), 3)).toEqual([0, 4, 7])
  })

  it('places frames at song time and skips silence', () => {
    const samples = new Float32Array(RATE * 2)
    samples.set(tones([440], 1), RATE)
    const frames = computeChroma({ samples, rate: RATE }, 30_000)
    expect(frames[0]!.timeMs).toBeGreaterThan(30_000 + 700)
    expect(frames.every((f) => f.timeMs > 30_000 && f.timeMs < 32_000)).toBe(true)
  })
})

describe('decodeWav', () => {
  it('reads back what the recorder encodes', async () => {
    const pcm = decodeWav(await encodeWav16(tones([440], 0.1), RATE).arrayBuffer())
    expect(pcm?.rate).toBe(RATE)
    expect(pcm?.samples.length).toBe(1600)
  })

  it('rejects non-WAV data', () => {
    expect(decodeWav(new TextEncoder().encode('not a wav file at all, just some text here....').buffer)).toBeNull()
  })
})

const line = (timeMs: number, ...chords: string[]): TimedChordLine => ({
  timeMs,
  text: '',
  segments: chords.map((chord) => ({ chord, text: 'some lyric ' })),
  matched: true,
})
const SHEET = [
  line(0, 'G', 'D'),
  line(4000, 'Em', 'C'),
  line(8000, 'G', 'D/F#'),
  line(12000, 'Em7', 'C'),
  line(16000, 'Am', 'D7'),
  line(20000, 'G', 'D'),
]
const SONG: SongData = { title: 't', artist: 'a', lang: 'en', synced: true, durationMs: 24_000, lines: SHEET, sources: {} }

const renderSong = (shift: number, fromMs: number, seconds: number, noise: number) =>
  renderChords(SHEET, { shift, fromMs, seconds, noise, durationMs: 24_000 })

describe('key detection on synthetic audio', () => {
  it('finds a +2 transposition in a 10 s clip and is fast', () => {
    const samples = renderSong(2, 6000, 10, 0.05)
    const t0 = performance.now()
    const frames = computeChroma({ samples, rate: RATE }, 6000)
    const t1 = performance.now()
    const result = detectKey(frames, SONG, true)
    const t2 = performance.now()
    console.info(
      `key detection, 10 s clip: chroma ${(t1 - t0).toFixed(1)} ms + match ${(t2 - t1).toFixed(1)} ms ` +
        `(${frames.length} frames, shift ${result.bestShift}, confidence ${result.confidence.toFixed(2)})`,
    )
    expect(result).toMatchObject({ bestShift: 2, method: 'timed' })
    expect(result.confidence).toBeGreaterThanOrEqual(0.25)
    // Generous bound for slow CI machines; typically ~20–40 ms in Node.
    expect(t2 - t0).toBeLessThan(1000)
  })

  it('finds the transposition without timing (histogram) too', () => {
    const frames = computeChroma({ samples: renderSong(-3, 0, 24, 0.05), rate: RATE })
    expect(detectKey(frames, SONG, false)).toMatchObject({ bestShift: -3, method: 'histogram' })
  })

  it('does nothing with a test-tone microphone (440 Hz sine)', () => {
    const frames = computeChroma({ samples: tones([440], 10), rate: RATE }, 0)
    expect(detectKey(frames, SONG, true).confidence).toBe(0)
  })
})

describe('keyAction', () => {
  it.each([
    [{ bestShift: 2, confidence: 0.4 }, 0, { delta: 2, action: 'apply' }],
    [{ bestShift: 2, confidence: 0.15 }, 0, { delta: 2, action: 'suggest' }],
    [{ bestShift: 2, confidence: 0.05 }, 0, { delta: 2, action: 'none' }],
    [{ bestShift: 2, confidence: 0.9 }, 2, { delta: 0, action: 'none' }],
    // Capo-3 sheet shown at transpose 3, but the audio matches the shapes −2 → move down 5.
    [{ bestShift: -2, confidence: 0.9 }, 3, { delta: -5, action: 'apply' }],
    // The timing-free histogram needs more confidence to act on its own.
    [{ bestShift: 2, confidence: 0.3, method: 'histogram' as const }, 0, { delta: 2, action: 'suggest' }],
  ])('%j with transpose %i → %j', (detection, transpose, expected) => {
    expect(keyAction(detection, transpose)).toEqual(expected)
  })
})
