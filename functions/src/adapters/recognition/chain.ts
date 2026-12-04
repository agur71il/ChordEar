import { SourceError, type SourceErrorKind } from '@chordear/core';
import { UnsupportedAudioError } from './audio';
import type { RecognitionMatch, Recognizer } from './types';

export interface RecognitionAttempt {
  recognizerId: string;
  outcome: 'found' | 'not-found' | SourceErrorKind | 'unsupported-audio' | 'error';
  message?: string;
}

export interface RecognitionChainResult {
  match: RecognitionMatch | null;
  attempts: RecognitionAttempt[];
}

export interface RecognitionChain {
  recognize(audio: Uint8Array, mimeType: string): Promise<RecognitionChainResult>;
}

/** Tries recognizers in order; a miss or any failure moves on to the next one. */
export function createRecognitionChain(recognizers: readonly Recognizer[]): RecognitionChain {
  return {
    async recognize(audio, mimeType) {
      const attempts: RecognitionAttempt[] = [];
      for (const recognizer of recognizers) {
        try {
          const match = await recognizer.recognize(audio, mimeType);
          attempts.push({ recognizerId: recognizer.id, outcome: match ? 'found' : 'not-found' });
          if (match) return { match, attempts };
        } catch (error) {
          attempts.push({
            recognizerId: recognizer.id,
            outcome:
              error instanceof SourceError
                ? error.kind
                : error instanceof UnsupportedAudioError
                  ? 'unsupported-audio'
                  : 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { match: null, attempts };
    },
  };
}
