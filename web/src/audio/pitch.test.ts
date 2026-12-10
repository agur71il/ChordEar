import { describe, expect, it } from 'vitest'
import { detectPitch, nearestNote, nearestString, STANDARD_TUNING } from './pitch'

const RATE = 48_000
const FRAME = 4096

/** A plucked-string-like tone: harmonics with a weaker fundamental, so a naive detector jumps an octave. */
function tone(hz: number, harmonics: number[] = [1], rate = RATE, length = FRAME, phase = 0.3): Float32Array {
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    let v = 0
    harmonics.forEach((amp, h) => (v += amp * Math.sin(2 * Math.PI * hz * (h + 1) * (i / rate) + phase * h)))
    out[i] = 0.3 * v
  }
  return out
}

const GUITAR = [0.35, 1, 0.7, 0.45, 0.3, 0.2]

describe('detectPitch (YIN)', () => {
  it.each(STANDARD_TUNING.map((s) => [s.number, s.hz] as const))('finds string %i (%f Hz) within 0.3%', (_, hz) => {
    for (const harmonics of [[1], GUITAR]) {
      const pitch = detectPitch(tone(hz, harmonics), RATE)
      expect(pitch).not.toBeNull()
      expect(Math.abs(pitch!.hz - hz) / hz).toBeLessThan(0.003)
      expect(pitch!.clarity).toBeGreaterThan(0.8)
    }
  })

  it('works at 44.1 kHz and resolves a slightly flat string', () => {
    const pitch = detectPitch(tone(108.5, GUITAR, 44_100), 44_100)
    expect(pitch!.hz).toBeCloseTo(108.5, 0)
  })

  it('reports silence and noise as no pitch', () => {
    expect(detectPitch(new Float32Array(FRAME), RATE)).toBeNull()
    let seed = 7
    const noise = Float32Array.from({ length: FRAME }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6)
    expect(detectPitch(noise, RATE)).toBeNull()
  })
})

describe('notes and strings', () => {
  it('names the nearest note with the cents off', () => {
    expect(nearestNote(440)).toMatchObject({ name: 'A', octave: 4, midi: 69 })
    expect(nearestNote(440).cents).toBeCloseTo(0, 5)
    expect(nearestNote(82.41)).toMatchObject({ name: 'E', octave: 2 })
    const sharp = nearestNote(440 * 2 ** (20 / 1200))
    expect(sharp.name).toBe('A')
    expect(sharp.cents).toBeCloseTo(20, 5)
    expect(nearestNote(466.16)).toMatchObject({ name: 'A#', octave: 4 })
  })

  it('picks the closest guitar string and how far off it is', () => {
    expect(nearestString(112)).toMatchObject({ string: { number: 5, name: 'A' } })
    expect(nearestString(112).cents).toBeGreaterThan(25)
    expect(nearestString(80).string.number).toBe(6)
    expect(nearestString(320).string.number).toBe(1)
    expect(nearestString(196).cents).toBeCloseTo(0, 5)
  })
})
