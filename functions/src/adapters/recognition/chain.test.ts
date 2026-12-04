import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { UnsupportedAudioError } from './audio';
import { createRecognitionChain } from './chain';
import type { RecognitionMatch, Recognizer } from './types';

const match: RecognitionMatch = { title: 'Song', artist: 'Artist', offsetMs: 42_000, provider: 'a' };

function recognizer(id: string, impl: () => Promise<RecognitionMatch | null>): Recognizer & { recognize: ReturnType<typeof vi.fn> } {
  return { id, recognize: vi.fn(impl) };
}

describe('createRecognitionChain', () => {
  const audio = new Uint8Array([1, 2, 3]);

  it('returns the first match and does not call later recognizers', async () => {
    const a = recognizer('a', async () => match);
    const b = recognizer('b', async () => null);
    const result = await createRecognitionChain([a, b]).recognize(audio, 'audio/webm');
    expect(result).toEqual({ match, attempts: [{ recognizerId: 'a', outcome: 'found' }] });
    expect(a.recognize).toHaveBeenCalledWith(audio, 'audio/webm');
    expect(b.recognize).not.toHaveBeenCalled();
  });

  it('moves on after a miss, a SourceError or any other error', async () => {
    const found = { ...match, provider: 'd' };
    const chain = createRecognitionChain([
      recognizer('a', async () => null),
      recognizer('b', async () => { throw new SourceError('rate-limited', 'b: HTTP 429'); }),
      recognizer('c', async () => { throw new Error('boom'); }),
      recognizer('u', async () => { throw new UnsupportedAudioError('needs ffmpeg'); }),
      recognizer('d', async () => found),
    ]);
    const result = await chain.recognize(audio, 'audio/mp4');
    expect(result.match).toBe(found);
    expect(result.attempts).toEqual([
      { recognizerId: 'a', outcome: 'not-found' },
      { recognizerId: 'b', outcome: 'rate-limited', message: 'b: HTTP 429' },
      { recognizerId: 'c', outcome: 'error', message: 'boom' },
      { recognizerId: 'u', outcome: 'unsupported-audio', message: 'needs ffmpeg' },
      { recognizerId: 'd', outcome: 'found' },
    ]);
  });

  it('returns a null match with every attempt when nothing matches', async () => {
    const chain = createRecognitionChain([
      recognizer('a', async () => null),
      recognizer('b', async () => { throw new SourceError('transient', 'b: network error'); }),
    ]);
    expect(await chain.recognize(audio, 'audio/webm')).toEqual({
      match: null,
      attempts: [
        { recognizerId: 'a', outcome: 'not-found' },
        { recognizerId: 'b', outcome: 'transient', message: 'b: network error' },
      ],
    });
  });

  it('handles an empty chain', async () => {
    expect(await createRecognitionChain([]).recognize(audio, 'audio/webm')).toEqual({ match: null, attempts: [] });
  });
});
