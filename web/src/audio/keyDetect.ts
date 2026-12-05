import { matchKey, normalizeShift, type ChromaFrame, type KeyMatchResult } from '@chordear/core'
import type { SongData } from '../api/types'
import { computeChroma, decodeWav } from './chroma'

/**
 * Confidence thresholds per method, tuned on synthetic chroma (keymatch.test.ts): with chord timing, pure noise stays
 * below 0.10 in 90% and below 0.17 in 99% of 10 s clips, while real shifts score 0.3–0.8. The timing-free histogram
 * is weaker (shifts a fifth apart look alike), so it needs more.
 */
export const KEY_THRESHOLDS = {
  timed: { auto: 0.25, suggest: 0.15 },
  histogram: { auto: 0.35, suggest: 0.2 },
  none: { auto: Infinity, suggest: Infinity },
} as const
/** At or above: the detected key is applied automatically (with Undo). */
export const KEY_AUTO_CONFIDENCE = KEY_THRESHOLDS.timed.auto
/** At or above (below auto): offered as a suggestion ("Sounds like +2 · Apply"). */
export const KEY_SUGGEST_CONFIDENCE = KEY_THRESHOLDS.timed.suggest
/** Accumulated frames kept per song (≈ 2 minutes of audio). */
const MAX_FRAMES = 1200

/** Chroma frames of a recorded WAV blob; `songStartMs` = song position when the recording started. */
export async function chromaFromRecording(blob: Blob, songStartMs: number): Promise<ChromaFrame[]> {
  const pcm = decodeWav(await blob.arrayBuffer())
  return pcm ? computeChroma(pcm, songStartMs) : []
}

/** Adds frames to a song's accumulated set (oldest dropped first). */
export function accumulate(store: ChromaFrame[], frames: ChromaFrame[]): ChromaFrame[] {
  store.push(...frames)
  if (store.length > MAX_FRAMES) store.splice(0, store.length - MAX_FRAMES)
  return store
}

/** Runs the key match on frames; `timed` = the song's line times and the frames' song positions are trustworthy. */
export function detectKey(frames: ChromaFrame[], song: SongData, timed: boolean): KeyMatchResult {
  return matchKey(frames, song.lines, {
    timed: timed && song.synced,
    ...(song.durationMs !== undefined ? { durationMs: song.durationMs } : {}),
  })
}

export type KeyAction = 'apply' | 'suggest' | 'none'

/** What to do with a detection given the current transpose: semitones to move (−6..+5) and how. */
export function keyAction(
  detection: Pick<KeyMatchResult, 'bestShift' | 'confidence'> & { method?: KeyMatchResult['method'] },
  transpose: number,
): { delta: number; action: KeyAction } {
  const { auto, suggest } = KEY_THRESHOLDS[detection.method ?? 'timed']
  const delta = normalizeShift(detection.bestShift - transpose)
  if (delta === 0 || detection.confidence < suggest) return { delta, action: 'none' }
  return { delta, action: detection.confidence >= auto ? 'apply' : 'suggest' }
}
