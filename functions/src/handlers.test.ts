import { SourceRouter } from '@chordear/core';
import { describe, expect, it, vi } from 'vitest';
import type { RecognitionChain } from './adapters/recognition/chain';
import { createDefaultLimiters, createHandlers, isAllowedOrigin, MAX_AUDIO_BYTES, wavStats, type HandlerDeps, type HandlerRequest } from './handlers';
import type { LyricsResult } from './adapters/lyrics/lrclib';
import { RateLimiter } from './rateLimit';

const MATCH = { title: 'Yellow', artist: 'Coldplay', durationMs: 266_000, offsetMs: 42_000, provider: 'shazam', album: 'Parachutes' };

function setup(overrides: Partial<HandlerDeps> = {}, chordPro: string | null = '[G]Look at the stars') {
  const recognize = vi.fn<RecognitionChain['recognize']>(async () => ({
    match: MATCH,
    attempts: [{ recognizerId: 'shazam', outcome: 'found' }],
  }));
  const handlers = createHandlers({
    recognizer: { recognize },
    song: {
      lyrics: new SourceRouter<LyricsResult>([{ id: 'lrclib', langs: ['en'], fetch: async () => null }]),
      chords: new SourceRouter([
        { id: 'tab4u', langs: ['en'], fetch: async () => (chordPro ? { chordPro, url: 'u' } : null) },
      ]),
    },
    ...overrides,
  });
  return { handlers, recognize };
}

const audioReq = (body: Uint8Array, contentType = 'audio/webm;codecs=opus', extra: Partial<HandlerRequest> = {}): HandlerRequest => ({
  method: 'POST',
  headers: { 'content-type': contentType },
  body: Buffer.from(body),
  ip: '1.2.3.4',
  ...extra,
});
const songReq = (body: unknown, ip = '1.2.3.4'): HandlerRequest => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body as object,
  ip,
});

describe('POST /api/recognize', () => {
  it('returns the match in the web Recognition shape', async () => {
    const { handlers, recognize } = setup();
    const res = await handlers.recognize(audioReq(new Uint8Array([1, 2, 3])));
    expect(res).toEqual({ status: 200, json: { match: { title: 'Yellow', artist: 'Coldplay', durationMs: 266_000, offsetMs: 42_000 } } });
    expect(recognize).toHaveBeenCalledWith(expect.any(Uint8Array), 'audio/webm');
  });

  it('returns match null when nothing matched', async () => {
    const { handlers, recognize } = setup();
    recognize.mockResolvedValueOnce({ match: null, attempts: [{ recognizerId: 'shazam', outcome: 'not-found' }] });
    expect(await handlers.recognize(audioReq(new Uint8Array([1])))).toEqual({ status: 200, json: { match: null } });
  });

  it('returns 502 when every recognizer failed', async () => {
    const { handlers, recognize } = setup();
    recognize.mockResolvedValueOnce({ match: null, attempts: [{ recognizerId: 'shazam', outcome: 'transient' }] });
    expect((await handlers.recognize(audioReq(new Uint8Array([1])))).status).toBe(502);
  });

  it('returns 415 unsupported-audio when the clip format cannot be decoded', async () => {
    const { handlers, recognize } = setup();
    recognize.mockResolvedValueOnce({ match: null, attempts: [{ recognizerId: 'shazam', outcome: 'unsupported-audio' }] });
    expect(await handlers.recognize(audioReq(new Uint8Array([1])))).toEqual({ status: 415, json: { error: 'unsupported-audio' } });
  });

  it.each(['audio/wav', 'audio/x-wav', 'audio/mp4', 'video/mp4'])('accepts %s', async (type) => {
    const { handlers, recognize } = setup();
    expect((await handlers.recognize(audioReq(new Uint8Array([1]), type))).status).toBe(200);
    expect(recognize).toHaveBeenCalledWith(expect.any(Uint8Array), type);
  });

  it('validates method, content type and body', async () => {
    const { handlers, recognize } = setup();
    expect((await handlers.recognize(audioReq(new Uint8Array([1]), 'audio/webm', { method: 'GET' }))).status).toBe(405);
    expect((await handlers.recognize(audioReq(new Uint8Array([1]), 'text/plain'))).status).toBe(415);
    expect((await handlers.recognize(audioReq(new Uint8Array([])))).status).toBe(400);
    expect((await handlers.recognize(audioReq(new Uint8Array([1]), 'application/octet-stream'))).status).toBe(200);
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('rejects clips over 2 MB with 413', async () => {
    const { handlers, recognize } = setup();
    expect((await handlers.recognize(audioReq(new Uint8Array(MAX_AUDIO_BYTES + 1)))).status).toBe(413);
    const declared = audioReq(new Uint8Array([1]));
    declared.headers['content-length'] = String(MAX_AUDIO_BYTES + 1);
    expect((await handlers.recognize(declared)).status).toBe(413);
    expect(recognize).not.toHaveBeenCalled();
  });

  it('rate limits per IP with 429', async () => {
    const { handlers } = setup({ recognizeLimiter: new RateLimiter({ capacity: 2, windowMs: 60_000, now: () => 0 }) });
    const audio = new Uint8Array([1]);
    expect((await handlers.recognize(audioReq(audio))).status).toBe(200);
    expect((await handlers.recognize(audioReq(audio))).status).toBe(200);
    const limited = await handlers.recognize(audioReq(audio));
    expect(limited).toEqual({ status: 429, json: { error: 'rate-limited' }, headers: { 'Retry-After': '30' } });
    expect((await handlers.recognize(audioReq(audio, 'audio/webm', { ip: '5.6.7.8' }))).status).toBe(200);
  });

  it('allows 40 recognitions per minute per IP by default (progressive recognition)', async () => {
    const { recognizeLimiter } = createDefaultLimiters();
    for (let i = 0; i < 40; i++) expect(recognizeLimiter!.take('1.2.3.4')).toBe(0);
    expect(recognizeLimiter!.take('1.2.3.4')).toBeGreaterThan(0);
  });
});

describe('POST /api/song', () => {
  it('returns SongData', async () => {
    const { handlers } = setup();
    const res = await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay', durationMs: 8000 }));
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ title: 'Yellow', artist: 'Coldplay', lang: 'en', synced: false, sources: { chords: 'tab4u' } });
  });

  it('accepts a raw JSON body', async () => {
    const { handlers } = setup();
    const res = await handlers.song({ ...songReq(null), body: Buffer.from(JSON.stringify({ title: 'Yellow', artist: '' })) });
    expect(res.status).toBe(200);
  });

  it('returns 404 when nothing is found', async () => {
    const { handlers } = setup({}, null);
    expect(await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).toEqual({ status: 404, json: { error: 'not-found' } });
  });

  it.each([
    [undefined],
    ['text'],
    [[]],
    [{ artist: 'x' }],
    [{ title: '  ', artist: 'x' }],
    [{ title: 'x' }],
    [{ title: 'x'.repeat(201), artist: 'x' }],
    [{ title: 'x', artist: 'x', durationMs: -1 }],
    [{ title: 'x', artist: 'x', durationMs: '100' }],
    [{ title: 'x', artist: 'x', chordsSource: 'evil' }],
  ])('returns 400 for invalid body #%#', async (body) => {
    const { handlers } = setup();
    expect(await handlers.song(songReq(body))).toEqual({ status: 400, json: { error: 'invalid-request' } });
  });

  it('rate limits per IP with 429', async () => {
    const { handlers } = setup({ songLimiter: new RateLimiter({ capacity: 1, windowMs: 60_000, now: () => 0 }) });
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(200);
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(429);
  });
});

describe('RateLimiter', () => {
  it('refills over time', () => {
    let now = 0;
    const limiter = new RateLimiter({ capacity: 2, windowMs: 1000, now: () => now });
    expect([limiter.take('a'), limiter.take('a'), limiter.take('a')]).toEqual([0, 0, 500]);
    now = 500;
    expect(limiter.take('a')).toBe(0);
  });
});

describe('isAllowedOrigin', () => {
  it('allows the project hosting domains and localhost only', () => {
    expect(isAllowedOrigin('https://chordear.web.app', 'chordear')).toBe(true);
    expect(isAllowedOrigin('https://chordear.firebaseapp.com', 'chordear')).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', undefined)).toBe(true);
    expect(isAllowedOrigin('https://evil.web.app', 'chordear')).toBe(false);
  });
});

describe('wavStats', () => {
  function wav(samples: number[], rate = 16_000): Uint8Array {
    const buf = Buffer.alloc(44 + samples.length * 2);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + samples.length * 2, 4);
    buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24);
    buf.writeUInt32LE(rate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(samples.length * 2, 40);
    samples.forEach((s, i) => buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2));
    return new Uint8Array(buf);
  }

  it('reports duration, RMS and peak of a 16-bit WAV', () => {
    const stats = wavStats(wav(Array.from({ length: 16_000 }, (_, i) => (i % 2 ? 0.5 : -0.5))));
    expect(stats).toEqual({ seconds: 1, rms: 0.5, peak: 0.5 });
  });

  it('returns {} for other formats', () => {
    expect(wavStats(new Uint8Array([1, 2, 3]))).toEqual({});
  });
});