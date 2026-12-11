import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { encodeWav, findFfmpeg, needsFfmpeg, UnsupportedAudioError } from './audio';
import { createShazamRecognizer, createShazamSignature, type ShazamSignature } from './shazam';
import match from './__fixtures__/shazam-match.json';
import noMatch from './__fixtures__/shazam-no-match.json';
import itunes from './__fixtures__/itunes-lookup.json';

type Route = { match: RegExp; status?: number; body?: unknown; throws?: Error };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = String(input);
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response('not found', { status: 404 });
    if (route.throws) throw route.throws;
    const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body);
    return new Response(body, { status: route.status ?? 200 });
  });
}

const signature: ShazamSignature = { uri: 'data:audio/vnd.shazam.sig;base64,gDMWVJrA', samplems: 10_000 };
const sign = vi.fn(async () => signature);
const clip = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]);
const SHAZAM = /^https:\/\/amp\.shazam\.com\/discovery\/v5\/.+\/tag\//;
const ITUNES = /^https:\/\/itunes\.apple\.com\/lookup\?id=1667934060$/;

describe('shazam adapter (contract)', () => {
  it('maps a match, with offset at the clip start and duration from iTunes', async () => {
    const fetchFn = mockFetch([{ match: SHAZAM, body: match }, { match: ITUNES, body: itunes }]);
    const result = await createShazamRecognizer({ fetchFn, sign, now: () => 1234 }).recognize(clip, 'audio/webm');
    expect(result).toEqual({
      title: 'Monkeys Spinning Monkeys',
      artist: 'Kevin MacLeod & Kevin',
      album: 'Monkeys Spinning Monkeys - Single',
      genre: 'Soundtrack',
      isrc: 'USUAN1400011',
      durationMs: 125_000,
      offsetMs: 60_007,
      provider: 'shazam',
    });
    expect(sign).toHaveBeenCalledWith(clip, 'audio/webm');
    const [, init] = fetchFn.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toMatchObject({ signature, timestamp: 1234, context: {}, geolocation: {} });
  });

  it('still returns the match when the duration lookup fails or is disabled', async () => {
    const failing = mockFetch([{ match: SHAZAM, body: match }, { match: ITUNES, status: 503 }]);
    const result = await createShazamRecognizer({ fetchFn: failing, sign }).recognize(clip, 'audio/webm');
    expect(result).toMatchObject({ title: 'Monkeys Spinning Monkeys', offsetMs: 60_007 });
    expect(result).not.toHaveProperty('durationMs');

    const noLookup = mockFetch([{ match: SHAZAM, body: match }]);
    await createShazamRecognizer({ fetchFn: noLookup, sign, lookupDuration: false }).recognize(clip, 'audio/webm');
    expect(noLookup).toHaveBeenCalledTimes(1);
  });

  it('returns null when nothing matches', async () => {
    const fetchFn = mockFetch([{ match: SHAZAM, body: noMatch }]);
    expect(await createShazamRecognizer({ fetchFn, sign }).recognize(clip, 'audio/webm')).toBeNull();
  });

  it('returns null without calling Shazam when no signature can be made', async () => {
    const fetchFn = mockFetch([]);
    expect(await createShazamRecognizer({ fetchFn, sign: async () => null }).recognize(clip, 'audio/webm')).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    [{ match: SHAZAM, status: 429 }, 'rate-limited'],
    [{ match: SHAZAM, status: 503 }, 'transient'],
    [{ match: /nothing/ }, 'format-changed'],
    [{ match: SHAZAM, body: '<html>maintenance</html>' }, 'format-changed'],
    [{ match: SHAZAM, body: { error: 'unexpected' } }, 'format-changed'],
    [{ match: SHAZAM, body: { matches: [{ offset: 1 }], track: { title: 42 } } }, 'format-changed'],
    [{ match: SHAZAM, throws: new TypeError('fetch failed') }, 'transient'],
  ] as const)('maps failures to SourceError %#', async (route, kind) => {
    const fetchFn = mockFetch([route as Route]);
    const error = await createShazamRecognizer({ fetchFn, sign }).recognize(clip, 'audio/webm').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe(kind);
  });
});

describe('createShazamSignature (offline, real WASM)', () => {
  const pcm = new Float32Array(16_000 * 5).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 16_000));

  it('fingerprints WAV with the built-in WASM decoder, no ffmpeg needed', async () => {
    const decodePcm = vi.fn();
    const result = await createShazamSignature(encodeWav(pcm, 16_000), 'audio/wav', { decodePcm });
    expect(result?.uri).toMatch(/^data:audio\/vnd\.shazam\.sig;base64,/);
    expect(result?.samplems).toBeGreaterThan(4900);
    expect(decodePcm).not.toHaveBeenCalled();
  });

  it.each(['audio/x-wav', 'application/octet-stream', 'audio/webm'])(
    'takes the WAV fast path by RIFF header even when labelled %s, without ffmpeg installed',
    async (mimeType) => {
      const result = await createShazamSignature(encodeWav(pcm, 16_000), mimeType, { env: { PATH: '' } });
      expect(result?.samplems).toBeGreaterThan(4900);
    },
  );

  it('rejects WebM/Opus with UnsupportedAudioError when ffmpeg is not installed', async () => {
    const error = await createShazamSignature(clip, 'audio/webm;codecs=opus', { env: { PATH: '' } }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnsupportedAudioError);
  });

  it('routes WebM/Opus through the PCM decoder and caps the signature at 12 s', async () => {
    const long = new Float32Array(16_000 * 20).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 16_000));
    const decodePcm = vi.fn(async () => long);
    const result = await createShazamSignature(clip, 'audio/webm;codecs=opus', { decodePcm });
    expect(decodePcm).toHaveBeenCalledWith(clip);
    expect(result?.samplems).toBeGreaterThan(11_900);
    expect(result?.samplems).toBeLessThanOrEqual(12_000);
  });

  it('returns null for less than a second of audio', async () => {
    const result = await createShazamSignature(clip, 'audio/webm', { decodePcm: async () => pcm.subarray(0, 8000) });
    expect(result).toBeNull();
  });
});

describe('needsFfmpeg', () => {
  it('detects WebM/Opus by MIME type or magic bytes', () => {
    expect(needsFfmpeg(new Uint8Array(), 'audio/webm;codecs=opus')).toBe(true);
    expect(needsFfmpeg(clip, 'application/octet-stream')).toBe(true);
    expect(needsFfmpeg(new Uint8Array(), 'audio/mp4')).toBe(false);
    expect(needsFfmpeg(encodeWav(new Float32Array(10), 16_000), '')).toBe(false);
    expect(needsFfmpeg(encodeWav(new Float32Array(10), 16_000), 'audio/webm')).toBe(false);
  });
});

describe('findFfmpeg', () => {
  it('prefers FFMPEG_PATH and returns undefined when ffmpeg is not on PATH', () => {
    expect(findFfmpeg({ FFMPEG_PATH: '/opt/ffmpeg' })).toBe('/opt/ffmpeg');
    expect(findFfmpeg({ PATH: '' })).toBeUndefined();
  });
});
