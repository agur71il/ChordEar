import { chordTemplate, chordTimeline, transposeChord, type TimedChordLine } from '@chordear/core'

export const SYNTH_RATE = 16_000
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

/**
 * Guitar-ish audio of a chord sheet played `shift` semitones higher: chord tones in two octaves with harmonics, a bass
 * root, plus white noise. Covers song time [fromMs, fromMs + seconds).
 */
export function renderChords(
  lines: readonly TimedChordLine[],
  { shift = 0, fromMs = 0, seconds = 10, noise = 0.05, durationMs }: { shift?: number; fromMs?: number; seconds?: number; noise?: number; durationMs?: number } = {},
): Float32Array {
  const out = new Float32Array(Math.round(seconds * SYNTH_RATE))
  let seed = 12345
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1
  for (const c of chordTimeline(lines, durationMs)) {
    const template = chordTemplate(transposeChord(c.chord, shift))!
    const pcs = [...template.keys()].filter((pc) => template[pc]! > 0)
    const root = pcs.reduce((best, pc) => (template[pc]! > template[best]! ? pc : best), pcs[0]!)
    const notes = [40 + ((root - 4 + 12) % 12), ...pcs.flatMap((pc) => [48 + pc, 60 + pc])]
    const start = Math.max(0, Math.round(((c.startMs - fromMs) / 1000) * SYNTH_RATE))
    const end = Math.min(out.length, Math.round(((c.endMs - fromMs) / 1000) * SYNTH_RATE))
    for (const note of notes) {
      for (let h = 1; h <= 4; h++) {
        const w = (2 * Math.PI * hz(note) * h) / SYNTH_RATE
        for (let i = start; i < end; i++) out[i]! += (0.03 / h) * Math.sin(w * (i + (fromMs / 1000) * SYNTH_RATE))
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i]! += noise * random()
  return out
}
