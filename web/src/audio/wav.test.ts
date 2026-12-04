import { describe, expect, it } from 'vitest'
import { downsampleToMono, encodeWav16 } from './wav'

const ascii = (view: DataView, offset: number, length: number) =>
  String.fromCharCode(...new Uint8Array(view.buffer, offset, length))

const sine = (hz: number, rate: number, seconds: number) =>
  new Float32Array(Math.round(rate * seconds)).map((_, i) => Math.sin((2 * Math.PI * hz * i) / rate))

describe('encodeWav16', () => {
  it('writes a 16 kHz mono PCM16 header and little-endian samples', async () => {
    const blob = encodeWav16(new Float32Array([0, 0.5, -0.5, 1]), 16_000)
    expect(blob.type).toBe('audio/wav')
    expect(blob.size).toBe(44 + 8)
    const view = new DataView(await blob.arrayBuffer())
    expect(ascii(view, 0, 4)).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(36 + 8)
    expect(ascii(view, 8, 8)).toBe('WAVEfmt ')
    expect(view.getUint32(16, true)).toBe(16)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(16_000)
    expect(view.getUint32(28, true)).toBe(32_000)
    expect(view.getUint16(32, true)).toBe(2)
    expect(view.getUint16(34, true)).toBe(16)
    expect(ascii(view, 36, 4)).toBe('data')
    expect(view.getUint32(40, true)).toBe(8)
    expect([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([0, 16383, -16384, 32767])
  })

  it('clips out-of-range samples', async () => {
    const view = new DataView(await encodeWav16(new Float32Array([2, -3]), 8000).arrayBuffer())
    expect(view.getInt16(44, true)).toBe(32767)
    expect(view.getInt16(46, true)).toBe(-32768)
  })
})

describe('downsampleToMono', () => {
  it('averages channels', () => {
    expect(downsampleToMono([new Float32Array([1, 0.5]), new Float32Array([0, -0.5])], 16_000)).toEqual(
      new Float32Array([0.5, 0]),
    )
  })

  it.each([48_000, 44_100, 22_050, 16_000])('resamples %d Hz to 16 kHz with the right length', (rate) => {
    const out = downsampleToMono([sine(440, rate, 2)], rate)
    expect(out.length).toBe(Math.floor((rate * 2) / (rate / 16_000)))
    expect(Math.abs(out.length - 32_000)).toBeLessThanOrEqual(1)
  })

  it('keeps an in-band tone and attenuates content above the new Nyquist', () => {
    const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length)
    expect(rms(downsampleToMono([sine(440, 44_100, 1)], 44_100))).toBeGreaterThan(0.69)
    expect(rms(downsampleToMono([sine(15_000, 48_000, 1)], 48_000))).toBeLessThan(0.3)
  })

  it('upsamples by interpolation', () => {
    expect(downsampleToMono([new Float32Array([0, 1, 0, -1])], 8000, 16_000)).toEqual(
      new Float32Array([0, 0.5, 1, 0.5, 0, -0.5, -1, -1]),
    )
  })
})
