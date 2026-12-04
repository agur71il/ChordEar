export interface RecognitionMatch {
  title: string;
  artist: string;
  album?: string;
  isrc?: string;
  durationMs?: number;
  /** Song position (ms) at the START of the submitted clip. */
  offsetMs: number;
  provider: string;
}

export interface Recognizer {
  id: string;
  /** Returns null when the clip matched nothing. Throws SourceError on provider failures. */
  recognize(audio: Uint8Array, mimeType: string): Promise<RecognitionMatch | null>;
}
