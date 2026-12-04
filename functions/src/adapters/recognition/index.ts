import { createAuddRecognizer } from './audd';
import { createRecognitionChain, type RecognitionChain } from './chain';
import { createShazamRecognizer } from './shazam';
import type { Recognizer } from './types';

export * from './types';
export { createRecognitionChain, type RecognitionChain, type RecognitionChainResult } from './chain';
export { createShazamRecognizer } from './shazam';
export { createAuddRecognizer } from './audd';
export { UnsupportedAudioError } from './audio';

/**
 * Shazam first (free, unlimited in practice); AudD as fallback only when `AUDD_API_TOKEN` is set,
 * because the shared 'test' token returns unreliable demo matches.
 */
export function createDefaultRecognitionChain(env: NodeJS.ProcessEnv = process.env): RecognitionChain {
  const recognizers: Recognizer[] = [createShazamRecognizer()];
  if (env.AUDD_API_TOKEN) recognizers.push(createAuddRecognizer({ apiToken: env.AUDD_API_TOKEN }));
  return createRecognitionChain(recognizers);
}
