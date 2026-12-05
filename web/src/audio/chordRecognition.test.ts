import { describe, expect, it } from 'vitest'
import { recognizeChords } from '@chordear/core'
import { demoSong } from '../api/demo'
import { renderChords, SYNTH_RATE } from '../test/synth'
import { computeChroma } from './chroma'

describe('chord recognition on synthesized audio', () => {
  it("recognizes most of the demo song's chords from the sound alone", () => {
    const seconds = 30
    const samples = renderChords(demoSong.lines, { seconds, noise: 0.05, durationMs: demoSong.durationMs })
    const detected = recognizeChords(computeChroma({ samples, rate: SYNTH_RATE }))
    const expected = demoSong.lines.flatMap((line, i) => {
      const end = demoSong.lines[i + 1]?.timeMs ?? seconds * 1000
      const chords = line.segments.filter((s) => s.chord)
      return chords.map((s, k) => ({ chord: s.chord!, atMs: line.timeMs + ((k + 0.5) * (end - line.timeMs)) / chords.length }))
    }).filter((e) => e.atMs < seconds * 1000)
    const right = expected.filter((e) => detected.find((d) => d.startMs <= e.atMs && e.atMs < d.endMs)?.chord === e.chord)
    expect(expected.length).toBeGreaterThan(5)
    expect(right.length / expected.length).toBeGreaterThanOrEqual(0.7)
  })
})
