import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAuddRecognizer } from './audd';
import { encodeWav } from './audio';
import { createShazamRecognizer } from './shazam';
import type { Recognizer } from './types';
// The browser encoder the web app uploads with, so this checks client output end to end.
import { downsampleToMono, encodeWav16 } from '../../../../web/src/audio/wav';

// Live checks against the real services. Run with `npm run test:smoke`.
// Real-song checks need a clip you may legally use (not committed), e.g. a 10 s cut of a CC-licensed track:
//   RECOGNITION_SAMPLE=path/to/clip.wav [RECOGNITION_SAMPLE_OFFSET_MS=60000]  (offset of the clip start in the song)
// WAV/MP3/MP4 clips need nothing else; WebM/Opus clips need ffmpeg on PATH or FFMPEG_PATH.
const sample = process.env.RECOGNITION_SAMPLE;
const expectedOffsetMs = process.env.RECOGNITION_SAMPLE_OFFSET_MS ? Number(process.env.RECOGNITION_SAMPLE_OFFSET_MS) : undefined;

const MIME_BY_EXT: Record<string, string> = {
  '.webm': 'audio/webm;codecs=opus', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac',
};

function sineClip(seconds = 8, hz = 440, sampleRate = 16_000): Uint8Array {
  const pcm = new Float32Array(sampleRate * seconds).map((_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate));
  return encodeWav(pcm, sampleRate);
}

async function expectSampleMatch(recognizer: Recognizer) {
  const audio = new Uint8Array(readFileSync(sample!));
  const match = await recognizer.recognize(audio, MIME_BY_EXT[extname(sample!).toLowerCase()] ?? 'application/octet-stream');
  console.info(`${recognizer.id}:`, match);
  expect(match?.title).toBeTruthy();
  expect(match?.artist).toBeTruthy();
  expect(match!.offsetMs).toBeGreaterThanOrEqual(0);
  if (expectedOffsetMs !== undefined) expect(Math.abs(match!.offsetMs - expectedOffsetMs)).toBeLessThan(2000);
}

describe('shazam (live smoke)', () => {
  const shazam = createShazamRecognizer({ timeoutMs: 20_000 });

  it('returns null for a synthetic sine wave', async () => {
    expect(await shazam.recognize(sineClip(), 'audio/wav')).toBeNull();
  });

  it("accepts the web client's WAV (48 kHz mic downsampled in the browser) without ffmpeg", async () => {
    const mic = new Float32Array(48_000 * 10).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48_000));
    const blob = encodeWav16(downsampleToMono([mic, mic], 48_000), 16_000);
    expect(blob.size).toBe(44 + 16_000 * 10 * 2);
    const audio = new Uint8Array(await blob.arrayBuffer());
    expect(await shazam.recognize(audio, 'audio/wav')).toBeNull();
  });

  it.skipIf(!sample)('recognizes RECOGNITION_SAMPLE', () => expectSampleMatch(shazam));
});

// AudD's shared 'test' token is capped at a few requests/day and returns unreliable demo matches, so these need a real token.
describe.skipIf(!process.env.AUDD_API_TOKEN)('audd (live smoke)', () => {
  const audd = createAuddRecognizer({ timeoutMs: 20_000 });

  it('returns null for a synthetic sine wave', async () => {
    expect(await audd.recognize(sineClip(), 'audio/wav')).toBeNull();
  });

  it.skipIf(!sample)('recognizes RECOGNITION_SAMPLE', () => expectSampleMatch(audd));
});
