import { describe, expect, it } from 'vitest'
import { encodeWav16 } from './wav'
import { isSilent, wavLevel } from './level'

const tone = (amplitude: number, seconds = 1, rate = 16_000) =>
  Float32Array.from({ length: seconds * rate }, (_, i) => amplitude * Math.sin((2 * Math.PI * 440 * i) / rate))

describe('wavLevel', () => {
  it('measures duration, RMS and peak of a WAV', async () => {
    const level = (await wavLevel(encodeWav16(tone(0.5, 2), 16_000)))!
    expect(level.seconds).toBeCloseTo(2, 3)
    expect(level.peak).toBeCloseTo(0.5, 2)
    expect(level.rms).toBeCloseTo(0.5 / Math.SQRT2, 2)
  })

  it('returns null for non-WAV data', async () => {
    expect(await wavLevel(new Blob(['not audio']))).toBeNull()
  })
})

describe('isSilent', () => {
  it('flags near-silence but not quiet music', async () => {
    expect(isSilent(await wavLevel(encodeWav16(new Float32Array(16_000), 16_000)))).toBe(true)
    expect(isSilent(await wavLevel(encodeWav16(tone(0.0005), 16_000)))).toBe(true)
    expect(isSilent(await wavLevel(encodeWav16(tone(0.02), 16_000)))).toBe(false)
    expect(isSilent(null)).toBe(false)
  })
})
