import type { Lang, TimedChordLine } from '@chordear/core'

export interface Recognition {
  title: string
  artist: string
  durationMs?: number
  /** Song position at the start of the recorded clip. */
  offsetMs: number
  /** Recognizer that matched (e.g. 'shazam', 'audd'), when the backend reports it. */
  provider?: string
  /** The recognizer's primary genre for the song, when known (statistics only). */
  genre?: string
}

export interface SongData {
  title: string
  artist: string
  lang: Lang
  synced: boolean
  durationMs?: number
  lines: TimedChordLine[]
  sources: {
    lyrics?: string
    chords?: string
    chordsUrl?: string
    lyricsId?: string
    /** Chord sites that didn't answer (timeouts / blocking), when no chords were found: worth trying again later. */
    unavailable?: string[]
  }
  /** Capo the chord sheet was written for: its chord shapes sound this many semitones higher. */
  capo?: number
  /** Key as written on the chord sheet, if the source states it. */
  key?: string
}

export interface SongQuery {
  title: string
  artist: string
  durationMs?: number
  /** Preferred chord site id (e.g. 'tab4u', 'ultimate-guitar'). */
  chordsSource?: string
  /** Exact chord sheet picked in the helper search (`ChordsCandidate.id`). */
  chordsId?: string
  /** Exact lyrics picked in the helper search (`LyricsCandidate.id`). */
  lyricsId?: string
  /** Quick first look: lyrics only, no chord site (the full request looks for the chords meanwhile). */
  lyricsOnly?: boolean
}

/** `/api/search`: free text (`query`) and/or song `title` / `artist`. */
export interface SearchQuery {
  query?: string
  title?: string
  artist?: string
  lang?: Lang
}

export interface SearchResult {
  id: string
  title: string
  artist: string
  album?: string
  durationMs?: number
  artworkUrl?: string
  /** The store's primary genre (iTunes results), statistics only. */
  genre?: string
  lang: 'he' | 'en'
  source: 'itunes' | 'lrclib' | 'surprise' | ChordsCandidate['source']
  /** What the lyrics / chord sites have for the song (a hint from the search). */
  available?: { chords?: boolean; lyrics?: 'synced' | 'plain' }
}

export interface CandidatesQuery {
  title: string
  artist: string
  durationMs?: number
}

export interface LyricsCandidate {
  id: string
  source: 'lrclib'
  title: string
  artist: string
  durationMs?: number
  synced: boolean
}

export interface ChordsCandidate {
  id: string
  source: 'tab4u' | 'nagnu' | 'ultimate-guitar' | 'e-chords' | 'tavimlekulam' | 'unichord' | 'tabs4acoustic'
  title: string
  artist: string
  url: string
  rating?: number
  votes?: number
}

export interface Candidates {
  lyrics: LyricsCandidate[]
  chords: ChordsCandidate[]
}

export interface Video {
  provider: 'youtube'
  id: string
  title: string
  channel?: string
  durationMs?: number
}

export interface Api {
  recognize(audio: Blob): Promise<Recognition | null>
  getSong(query: SongQuery): Promise<SongData | null>
  /** Song search for the new-song search screen (optional: older backends / test fakes lack it). */
  search?(query: SearchQuery): Promise<SearchResult[]>
  /** Alternative lyrics / chord sheets for the helper ("fix the song") search. */
  candidates?(query: CandidatesQuery): Promise<Candidates>
  /** A video of the song for background playback; `exclude`: videos that would not play here (the server replaces them). */
  video?(query: CandidatesQuery & { exclude?: string[] }): Promise<Video | null>
  /** Versions of the song to choose from for background playback (best first). */
  videos?(query: CandidatesQuery): Promise<Video[]>
  /** "Surprise me": random songs from the server's checked pool (`exclude`: ids of the previous draw). */
  surprise?(query: { lang: 'he' | 'en'; exclude: string[] }): Promise<SearchResult[]>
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
