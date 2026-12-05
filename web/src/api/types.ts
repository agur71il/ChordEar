import type { Lang, TimedChordLine } from '@chordear/core'

export interface Recognition {
  title: string
  artist: string
  durationMs?: number
  /** Song position at the start of the recorded clip. */
  offsetMs: number
}

export interface SongData {
  title: string
  artist: string
  lang: Lang
  synced: boolean
  durationMs?: number
  lines: TimedChordLine[]
  sources: { lyrics?: string; chords?: string }
}

export interface SongQuery {
  title: string
  artist: string
  durationMs?: number
  /** Preferred chord site id (e.g. 'tab4u', 'ultimate-guitar'). */
  chordsSource?: string
}

export interface Api {
  recognize(audio: Blob): Promise<Recognition | null>
  getSong(query: SongQuery): Promise<SongData | null>
}

export interface Recording {
  blob: Blob
  /** performance.now() when recording started. */
  startedAt: number
}

export interface RecordOptions {
  /**
   * Called while recording with everything captured so far (same `startedAt`), once each
   * `snapshotAtMs` is reached, so recognition can start before the full clip is done.
   */
  onSnapshot?: (recording: Recording) => void
  /** Elapsed recording times (ms) at which to take snapshots; only those shorter than `durationMs` fire. */
  snapshotAtMs?: number[]
}

export type RecordFn = (durationMs: number, signal?: AbortSignal, options?: RecordOptions) => Promise<Recording>
