import { describe, expect, it } from 'vitest'
import { chordShape } from './chordShapes'

const X = -1
const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const QUALITIES = ['', 'm', '7', 'm7', 'maj7', 'sus2', 'sus4']

describe('chordShape', () => {
  it('uses standard open shapes', () => {
    expect(chordShape('C')).toEqual({ frets: [X, 3, 2, 0, 1, 0] })
    expect(chordShape('Am')).toEqual({ frets: [X, 0, 2, 2, 1, 0] })
    expect(chordShape('G7')).toEqual({ frets: [3, 2, 0, 0, 0, 1] })
    expect(chordShape('Dsus4')).toEqual({ frets: [X, X, 0, 2, 3, 3] })
  })

  it('falls back to E- and A-form barre shapes', () => {
    expect(chordShape('F')).toEqual({ frets: [1, 3, 3, 2, 1, 1], barre: 1 })
    expect(chordShape('Bm')).toEqual({ frets: [X, 2, 4, 4, 3, 2], barre: 2 })
    expect(chordShape('Cm7')).toEqual({ frets: [X, 3, 5, 3, 4, 3], barre: 3 })
    expect(chordShape('F#m')).toEqual({ frets: [2, 4, 4, 2, 2, 2], barre: 2 })
  })

  it('treats enharmonic roots the same', () => {
    expect(chordShape('A#')).toEqual(chordShape('Bb'))
    expect(chordShape('Bb')).toEqual({ frets: [X, 1, 3, 3, 3, 1], barre: 1 })
    expect(chordShape('G#m7')).toEqual(chordShape('Abm7'))
    expect(chordShape('Db')).toEqual(chordShape('C#'))
  })

  it('uses the base chord for slash chords and accepts suffix aliases', () => {
    expect(chordShape('G/B')).toEqual(chordShape('G'))
    expect(chordShape('Am/G')).toEqual(chordShape('Am'))
    expect(chordShape('CM7')).toEqual(chordShape('Cmaj7'))
    expect(chordShape('Dmin')).toEqual(chordShape('Dm'))
    expect(chordShape('Asus')).toEqual(chordShape('Asus4'))
  })

  it('returns null for unknown chords', () => {
    expect(chordShape('Cdim')).toBeNull()
    expect(chordShape('G13')).toBeNull()
    expect(chordShape('N.C.')).toBeNull()
    expect(chordShape('')).toBeNull()
  })

  it('has a playable shape for every root and quality', () => {
    for (const root of ROOTS) {
      for (const quality of QUALITIES) {
        const shape = chordShape(root + quality)
        expect(shape, root + quality).not.toBeNull()
        expect(shape!.frets).toHaveLength(6)
        const fretted = shape!.frets.filter((f) => f > 0)
        if (fretted.length) expect(Math.max(...fretted) - Math.min(...fretted), root + quality).toBeLessThanOrEqual(4)
      }
    }
  })

  it('sounds exactly the chord tones with the root in the bass', () => {
    const TUNING = [4, 9, 2, 7, 11, 4]
    const INTERVALS: Record<string, number[]> = {
      '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10],
      maj7: [0, 4, 7, 11], sus2: [0, 2, 7], sus4: [0, 5, 7],
    }
    ROOTS.forEach((root, rootPitch) => {
      for (const quality of QUALITIES) {
        const { frets } = chordShape(root + quality)!
        const sounded = frets.flatMap((f, s) => (f < 0 ? [] : [(TUNING[s]! + f - rootPitch + 12) % 12]))
        const name = root + quality
        expect(sounded[0], `${name} bass`).toBe(0)
        const tones = INTERVALS[quality]!
        expect(sounded.every((n) => tones.includes(n)), `${name} has only chord tones`).toBe(true)
        // The 5th may be omitted (e.g. open C7).
        expect(new Set([...sounded, 7]), name).toEqual(new Set(tones))
      }
    })
  })
})
