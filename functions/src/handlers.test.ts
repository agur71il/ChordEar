import { SourceError, SourceRouter } from '@chordear/core';
import { describe, expect, it, vi } from 'vitest';
import { encodeChordsId } from './adapters/chords/chordsId';
import type { RecognitionChain } from './adapters/recognition/chain';
import { createDefaultLimiters, createHandlers, isAllowedOrigin, MAX_AUDIO_BYTES, parseSongRequest, routeName, wavStats, type HandlerDeps, type HandlerRequest } from './handlers';
import type { LyricsResult } from './adapters/lyrics/lrclib';
import { MemoryCache, songCacheKey } from './cache';
import { hashIp, type FeedbackRecord, type FeedbackStore } from './feedback';
import { RateLimiter } from './rateLimit';
import type { SongData } from './songService';
import { createPoolRecorder, isGoodForSurprise, MemoryPoolStore, poolKey } from './surprisePool';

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
    expect(res).toEqual({
      status: 200,
      json: { match: { title: 'Yellow', artist: 'Coldplay', durationMs: 266_000, offsetMs: 42_000, provider: 'shazam' } },
    });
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
    [{ title: 'x', artist: 'x', chordsId: 'not-an-id' }],
    [{ title: 'x', artist: 'x', chordsId: Buffer.from(JSON.stringify({ source: 'tab4u', url: 'https://evil.example/x' })).toString('base64url') }],
    [{ title: 'x', artist: 'x', chordsId: Buffer.from(JSON.stringify({ source: 'nagnu', url: 'http://169.254.169.254/' })).toString('base64url') }],
    [{ title: 'x', artist: 'x', lyricsId: 42 }],
    [{ title: 'x', artist: 'x', lyricsId: '../search' }],
  ])('returns 400 for invalid body #%#', async (body) => {
    const { handlers } = setup();
    expect(await handlers.song(songReq(body))).toEqual({ status: 400, json: { error: 'invalid-request' } });
  });

  it('rate limits per IP with 429', async () => {
    const { handlers } = setup({ songLimiter: new RateLimiter({ capacity: 1, windowMs: 60_000, now: () => 0 }) });
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(200);
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(429);
  });

  it('passes valid chordsId and lyricsId picks to the song service', () => {
    const chordsId = encodeChordsId({ source: 'tab4u', url: 'https://www.tab4u.com/tabs/songs/1.html' });
    expect(parseSongRequest({ title: ' Yellow ', artist: 'Coldplay', chordsId, lyricsId: '123' })).toEqual({
      title: 'Yellow',
      artist: 'Coldplay',
      chordsId,
      lyricsId: '123',
    });
  });
});

describe('POST /api/search, /api/candidates, /api/video', () => {
  const RESULT = { id: 'itunes:1', title: 'Yellow', artist: 'Coldplay', lang: 'en', source: 'itunes' } as const;
  const VIDEO = { provider: 'youtube', id: 'yKNxeF4KMsY', title: 'Coldplay - Yellow' } as const;

  function setupText(overrides: Partial<HandlerDeps> = {}) {
    const search = vi.fn(async () => [RESULT]);
    const candidates = vi.fn(async () => ({ lyrics: [], chords: [] }));
    const video = vi.fn(async (): Promise<typeof VIDEO | null> => VIDEO);
    return { ...setup({ search, candidates, video, ...overrides }), search, candidates, video };
  }

  it('returns { results } for a search', async () => {
    const { handlers, search } = setupText();
    expect(await handlers.search(songReq({ query: ' yellow ', lang: 'he' }))).toEqual({ status: 200, json: { results: [RESULT] } });
    expect(search).toHaveBeenCalledWith({ query: 'yellow', lang: 'he' });
    await handlers.search(songReq({ title: 'Yellow', artist: 'Coldplay' }));
    expect(search).toHaveBeenLastCalledWith({ title: 'Yellow', artist: 'Coldplay' });
  });

  it('returns candidates and the video (or null)', async () => {
    const { handlers, candidates, video } = setupText();
    expect(await handlers.candidates(songReq({ title: 'Yellow', artist: 'Coldplay', durationMs: 266_000.4 }))).toEqual({
      status: 200,
      json: { lyrics: [], chords: [] },
    });
    expect(candidates).toHaveBeenCalledWith({ title: 'Yellow', artist: 'Coldplay', durationMs: 266_000 });
    expect(await handlers.video(songReq({ title: 'Yellow', artist: 'Coldplay' }))).toEqual({ status: 200, json: { video: VIDEO } });
    video.mockResolvedValueOnce(null);
    expect(await handlers.video(songReq({ title: 'Yellow', artist: 'Coldplay' }))).toEqual({ status: 200, json: { video: null } });
  });

  it('lists versions to choose from with list: true', async () => {
    const videos = vi.fn(async () => [VIDEO]);
    const { handlers, video } = setupText({ videos });
    expect(await handlers.video(songReq({ title: 'Yellow', artist: 'Coldplay', list: true }))).toEqual({ status: 200, json: { videos: [VIDEO] } });
    expect(videos).toHaveBeenCalledWith({ title: 'Yellow', artist: 'Coldplay' });
    expect(video).not.toHaveBeenCalled();
    expect((await handlers.video(songReq({ title: 'Yellow', artist: 'Coldplay', list: 'yes' }))).status).toBe(400);
  });

  it.each([
    ['search', {}],
    ['search', { query: '   ' }],
    ['search', { artist: 'Coldplay' }],
    ['search', { query: 'x'.repeat(201) }],
    ['search', { query: 'x', lang: 'fr' }],
    ['search', { query: 42 }],
    ['candidates', { artist: 'Coldplay' }],
    ['candidates', { title: 'x', artist: 'y', durationMs: 'long' }],
    ['video', { title: '', artist: 'y' }],
    ['video', 'text'],
  ] as const)('%s returns 400 for invalid body #%#', async (route, body) => {
    const { handlers, search, candidates, video } = setupText();
    expect(await handlers[route](songReq(body))).toEqual({ status: 400, json: { error: 'invalid-request' } });
    expect(search).not.toHaveBeenCalled();
    expect(candidates).not.toHaveBeenCalled();
    expect(video).not.toHaveBeenCalled();
  });

  it.each(['search', 'candidates', 'video'] as const)('%s rate limits per IP with 429 and rejects GET', async (route) => {
    const limiter = new RateLimiter({ capacity: 1, windowMs: 60_000, now: () => 0 });
    const { handlers } = setupText({ searchLimiter: limiter, candidatesLimiter: limiter, videoLimiter: limiter });
    const body = { query: 'Yellow', title: 'Yellow', artist: 'Coldplay' };
    expect((await handlers[route](songReq(body))).status).toBe(200);
    const res = await handlers[route](songReq(body));
    expect(res.status).toBe(429);
    expect(res.headers?.['Retry-After']).toBeDefined();
    expect((await handlers[route]({ ...songReq(body), method: 'GET' })).status).toBe(405);
  });

  it('uses the documented default limits', () => {
    const { searchLimiter, candidatesLimiter, videoLimiter } = createDefaultLimiters();
    for (const [limiter, capacity] of [[searchLimiter, 30], [candidatesLimiter, 20], [videoLimiter, 20]] as const) {
      for (let i = 0; i < capacity; i++) expect(limiter!.take('ip')).toBe(0);
      expect(limiter!.take('ip')).toBeGreaterThan(0);
    }
  });

  it('maps source failures to 502 and missing services to 501', async () => {
    const { handlers } = setupText({ video: async () => Promise.reject(new SourceError('rate-limited', 'youtube: consent page')) });
    expect(await handlers.video(songReq({ title: 'Yellow', artist: 'Coldplay' }))).toEqual({ status: 502, json: { error: 'video-unavailable' } });
    expect((await setup().handlers.search(songReq({ query: 'x' }))).status).toBe(501);
  });

  it('routes the new paths', () => {
    expect(routeName('/api/search')).toBe('search');
    expect(routeName('/candidates')).toBe('candidates');
    expect(routeName('/api/video/')).toBe('video');
  });
});

describe('POST /api/feedback', () => {
  const valid = {
    ratings: { detection: 5, lyrics: 3, chords: 1 },
    comment: '  chords are off by a line  ',
    song: { title: 'Yellow', artist: 'Coldplay', lang: 'en', synced: true, durationMs: 266_000, sources: { lyrics: 'lrclib', chords: 'tab4u' }, lineCount: 40, chordLineCount: 30 },
    context: { origin: 'mic', recognition: { provider: 'shazam', snapshot: '4s', clip: { rms: 0.1 } }, app: { version: '1.0.0' }, settings: { chordSourcesTried: ['tab4u'] } },
    deviceId: 'b3c1a2f0-1111-4222-8333-444455556666',
    clientTs: '2026-12-05T12:00:00.000Z',
  };

  function setupFeedback(overrides: Partial<HandlerDeps> = {}) {
    const records: FeedbackRecord[] = [];
    const log = vi.fn();
    const feedbackStore: FeedbackStore = { add: async (r) => (records.push(r), `id${records.length}`) };
    const { handlers } = setup({ feedbackStore, log, ipSalt: 'salt', ...overrides });
    return { handlers, records, log };
  }

  it('stores the rating with a hashed IP, logs it and returns 201 {id}', async () => {
    const { handlers, records, log } = setupFeedback();
    expect(await handlers.feedback(songReq(valid))).toEqual({ status: 201, json: { id: 'id1' } });
    const [record] = records;
    expect(record).toMatchObject({ ratings: { detection: 5, lyrics: 3, chords: 1 }, comment: 'chords are off by a line', song: valid.song, context: valid.context, deviceId: valid.deviceId });
    expect(record!.ipHash).toBe(hashIp('1.2.3.4', 'salt'));
    expect(JSON.stringify(record)).not.toContain('1.2.3.4');
    expect(log).toHaveBeenCalledWith('feedback', expect.objectContaining({ id: 'id1', ratings: valid.ratings, sources: valid.song.sources, origin: 'mic', provider: 'shazam' }));
  });

  it('passes song ratings (lyrics / chords) on to the surprise pool', async () => {
    const onSongRated = vi.fn(async () => {});
    const { handlers } = setupFeedback({ onSongRated });
    expect((await handlers.feedback(songReq(valid))).status).toBe(201);
    expect(onSongRated).toHaveBeenCalledWith(valid.song, { lyrics: 3, chords: 1 });
  });

  it('adds what the server cache holds for the song', async () => {
    const cache = new MemoryCache();
    await cache.set(songCacheKey({ title: 'Yellow', artist: 'Coldplay' }), { title: 'Yellow', artist: 'Coldplay', lang: 'en', synced: false, lines: [], sources: { chords: 'nagnu' } });
    const { handlers, records } = setupFeedback({
      song: { lyrics: new SourceRouter<LyricsResult>([]), chords: new SourceRouter([]), cache },
    });
    expect((await handlers.feedback(songReq(valid))).status).toBe(201);
    expect(records[0]!.server).toEqual({ cached: true, sources: { chords: 'nagnu' }, synced: false, lineCount: 0 });
  });

  it('accepts a comment without ratings and a raw JSON body', async () => {
    const { handlers, records } = setupFeedback();
    const body = Buffer.from(JSON.stringify({ comment: 'wrong song', song: { title: 'x', artist: '' } }));
    expect((await handlers.feedback({ ...songReq(null), body })).status).toBe(201);
    expect(records[0]).toMatchObject({ kind: 'song', ratings: {}, comment: 'wrong song', context: {} });
  });

  it('stores a general comment from the home screen without a song', async () => {
    const { handlers, records, log } = setupFeedback();
    const general = {
      kind: 'general',
      category: 'idea',
      comment: '  please add a metronome ',
      context: { app: { version: '1.0.0' }, events: [{ type: 'listen', outcome: 'no-match' }] },
      deviceId: valid.deviceId,
    };
    expect((await handlers.feedback(songReq(general))).status).toBe(201);
    expect(records[0]).toMatchObject({ kind: 'general', category: 'idea', comment: 'please add a metronome', ratings: {} });
    expect(records[0]!.song).toBeUndefined();
    expect(log).toHaveBeenCalledWith('feedback', expect.objectContaining({ kind: 'general', category: 'idea' }));
  });

  it('keeps the last song with a general comment', async () => {
    const { handlers, records } = setupFeedback();
    expect((await handlers.feedback(songReq({ kind: 'general', comment: 'hi', song: valid.song }))).status).toBe(201);
    expect(records[0]!.song).toEqual(valid.song);
  });

  it('stores a problem report with or without a comment', async () => {
    const { handlers, records } = setupFeedback();
    const context = { screen: 'song', events: [{ type: 'open', outcome: 'not-found' }] };
    expect((await handlers.feedback(songReq({ kind: 'report', context, song: valid.song }))).status).toBe(201);
    expect(records[0]).toMatchObject({ kind: 'report', ratings: {}, context, song: valid.song });
    expect(records[0]!.comment).toBeUndefined();
    expect((await handlers.feedback(songReq({ kind: 'report', comment: ' chords are wrong ', context }))).status).toBe(201);
    expect(records[1]).toMatchObject({ kind: 'report', comment: 'chords are wrong' });
  });

  it.each([
    ['not an object', 'text'],
    ['no rating nor comment', { ...valid, ratings: {}, comment: '   ' }],
    ['rating 0', { ...valid, ratings: { lyrics: 0 } }],
    ['rating 6', { ...valid, ratings: { lyrics: 6 } }],
    ['fractional rating', { ...valid, ratings: { lyrics: 2.5 } }],
    ['string rating', { ...valid, ratings: { lyrics: '3' } }],
    ['unknown category', { ...valid, ratings: { tempo: 3 } }],
    ['long comment', { ...valid, comment: 'x'.repeat(1001) }],
    ['missing song', { ...valid, song: undefined }],
    ['empty title', { ...valid, song: { ...valid.song, title: ' ' } }],
    ['long source', { ...valid, song: { ...valid.song, sources: { chords: 'x'.repeat(65) } } }],
    ['unknown top-level key', { ...valid, extra: 1 }],
    ['bad context key', { ...valid, context: { 'a.b': 1 } }],
    ['deep context', { ...valid, context: { a: { b: { c: { d: { e: 1 } } } } } }],
    ['long context string', { ...valid, context: { a: 'x'.repeat(501) } }],
    ['bad device id', { ...valid, deviceId: 'a b' }],
    ['bad clientTs', { ...valid, clientTs: 'yesterday' }],
    ['unknown kind', { ...valid, kind: 'spam' }],
    ['general without comment', { kind: 'general', comment: '  ' }],
    ['general with ratings', { kind: 'general', comment: 'x', ratings: { lyrics: 3 } }],
    ['unknown general category', { kind: 'general', comment: 'x', category: 'rant' }],
    ['report with ratings', { kind: 'report', ratings: { lyrics: 3 } }],
    ['report with a category', { kind: 'report', category: 'bug' }],
    ['automatic report from a client', { kind: 'auto', comment: 'x' }],
    ['category on a song rating', { ...valid, category: 'bug' }],
  ])('returns 400 for %s', async (_, body) => {
    const { handlers, records } = setupFeedback();
    expect(await handlers.feedback(songReq(body))).toEqual({ status: 400, json: { error: 'invalid-request' } });
    expect(records).toHaveLength(0);
  });

  it('rejects bodies over 16 KB with 413', async () => {
    const { handlers } = setupFeedback();
    const big = { ...valid, context: { notes: Array.from({ length: 40 }, () => 'x'.repeat(450)) } };
    expect((await handlers.feedback(songReq(big))).status).toBe(413);
  });

  it('rate limits 10 per minute per IP by default', async () => {
    const { handlers } = setupFeedback({ feedbackLimiter: createDefaultLimiters().feedbackLimiter });
    for (let i = 0; i < 10; i++) expect((await handlers.feedback(songReq(valid))).status).toBe(201);
    expect((await handlers.feedback(songReq(valid))).status).toBe(429);
    expect((await handlers.feedback(songReq(valid, '9.9.9.9'))).status).toBe(201);
  });

  it('rejects GET and returns 500 when the store fails', async () => {
    const { handlers } = setupFeedback({ feedbackStore: { add: async () => Promise.reject(new Error('down')) } });
    expect((await handlers.feedback({ ...songReq(valid), method: 'GET' })).status).toBe(405);
    expect(await handlers.feedback(songReq(valid))).toEqual({ status: 500, json: { error: 'internal' } });
  });

  it('is routed from /api/feedback', () => {
    expect(routeName('/api/feedback')).toBe('feedback');
    expect(routeName('/feedback')).toBe('feedback');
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
describe('POST /api/surprise', () => {
  it('returns random pool songs for the UI language, validating the request', async () => {
    const results = [{ id: 'surprise:a|b', title: 'b', artist: 'a', lang: 'he' as const, source: 'surprise' as const }];
    const surprise = vi.fn(async () => results);
    const { handlers } = setup({ surprise });
    expect(await handlers.surprise(songReq({ lang: 'he', exclude: ['surprise:x|y'] }))).toEqual({ status: 200, json: { results } });
    expect(surprise).toHaveBeenCalledWith({ lang: 'he', exclude: ['surprise:x|y'] });
    expect(await handlers.surprise(songReq({ lang: 'he' }))).toEqual({ status: 200, json: { results } });
    for (const bad of [{}, { lang: 'fr' }, { lang: 'en', exclude: 'x' }, { lang: 'en', exclude: Array(31).fill('x') }]) {
      expect((await handlers.surprise(songReq(bad))).status).toBe(400);
    }
    expect((await setup().handlers.surprise(songReq({ lang: 'en' }))).status).toBe(501);
  });

  it('offers every served song to the pool, and a pool failure does not break the song', async () => {
    const onSongServed = vi.fn(async () => Promise.reject(new Error('firestore down')));
    const { handlers } = setup({ onSongServed });
    const res = await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }));
    expect(res.status).toBe(200);
    expect(onSongServed).toHaveBeenCalledWith(expect.objectContaining({ title: 'Yellow' }));
  });

  it('does not offer the lyrics-only quick look to the pool (the full request with the chords is judged)', async () => {
    const onSongServed = vi.fn(async () => {});
    const lyrics = new SourceRouter<LyricsResult>([
      { id: 'lrclib', langs: ['en'], fetch: async () => ({ synced: true, instrumental: false, lines: [{ timeMs: 0, text: 'Look at the stars' }] }) },
    ]);
    const { handlers } = setup({ onSongServed, song: { ...songDepsWith(new MemoryCache()), lyrics } });
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay', lyricsOnly: true }))).status).toBe(200);
    expect(onSongServed).not.toHaveBeenCalled();
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(200);
    expect(onSongServed).toHaveBeenCalledTimes(1);
  });

  it('reports an identified song shown without lyrics or chords, or not found, with what each source answered', async () => {
    const onSongIncomplete = vi.fn(async () => {});
    const { handlers } = setup({ onSongIncomplete });
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(200);
    expect(onSongIncomplete).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Yellow',
        artist: 'Coldplay',
        missing: 'lyrics',
        attempts: { lyrics: [{ sourceId: 'lrclib', outcome: 'not-found' }], chords: [{ sourceId: 'tab4u', outcome: 'found' }] },
      }),
    );

    const none = setup({ onSongIncomplete }, null);
    expect((await none.handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(404);
    expect(onSongIncomplete).toHaveBeenLastCalledWith(expect.objectContaining({ missing: 'both' }));
    expect(onSongIncomplete).toHaveBeenCalledTimes(2);
  });

  it('does not report free text, a chord site the user picked, or a failing report store', async () => {
    const onSongIncomplete = vi.fn(async () => Promise.reject(new Error('firestore down')));
    const { handlers } = setup({ onSongIncomplete });
    expect((await handlers.song(songReq({ title: 'yellow coldplay', artist: '' }))).status).toBe(200);
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay', chordsSource: 'tab4u' }))).status).toBe(200);
    expect(onSongIncomplete).not.toHaveBeenCalled();
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(200);
    expect(onSongIncomplete).toHaveBeenCalledTimes(1);
  });
});
describe('statistics (log only)', () => {
  it('logs each song lookup: sources, cache, time and what each site answered', async () => {
    const log = vi.fn();
    const { handlers } = setup({ log, song: songDepsWith(new MemoryCache()) });
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('stat song', expect.objectContaining({
      title: 'Yellow', artist: 'Coldplay', lang: 'en', mode: 'full', cached: false, found: true, missing: 'lyrics',
      chords: 'tab4u', lyricsTried: ['lrclib:not-found'], chordsTried: ['tab4u:found'], ms: expect.any(Number),
    }));

    const none = setup({ log }, null);
    await none.handlers.song(songReq({ title: 'Nothing', artist: 'Nobody', lyricsOnly: true }));
    expect(log).toHaveBeenLastCalledWith('stat song', expect.objectContaining({ title: 'Nothing', mode: 'quick', found: false, missing: 'both' }));
  });

  it('marks a lookup answered from the cache', async () => {
    const log = vi.fn();
    const cache = new MemoryCache();
    const lines = [{ timeMs: 0, text: 'Look', segments: [{ text: 'Look', chord: 'G' }], matched: true }];
    await cache.set(songCacheKey({ title: 'Yellow', artist: 'Coldplay' }), { title: 'Yellow', artist: 'Coldplay', lang: 'en', synced: true, lines, sources: { lyrics: 'lrclib', chords: 'tab4u' } });
    const { handlers } = setup({ log, song: songDepsWith(cache) });
    await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }));
    const [, stat] = log.mock.calls.find(([message]) => message === 'stat song')!;
    expect(stat).toMatchObject({ cached: true, found: true, synced: true, lines: 1, chordLines: 1 });
    expect(stat).not.toHaveProperty('missing');
    expect(stat).not.toHaveProperty('chordsTried');
  });

  const usage = {
    sid: 's1', device: 'd-1', title: 'Yellow', artist: 'Coldplay', lang: 'en', origin: 'search', surprise: true, genre: 'Alternative',
    lyrics: 'lrclib', chords: 'tab4u', synced: true, lines: 40, chordLines: 30, openMs: 95_000, playedMs: 80_000, maxLine: 31,
    sourceChanges: 0, resyncs: 1, rated: true, version: '1.0.0', end: 'leave',
  };

  it('logs a valid usage report from the app and stores nothing', async () => {
    const log = vi.fn();
    const { handlers } = setup({ log });
    expect(await handlers.stats(songReq(usage))).toEqual({ status: 204, json: null });
    expect(log).toHaveBeenCalledWith('stat usage', usage);
    expect(routeName('/api/stats')).toBe('stats');
  });

  it.each([
    ['an unknown field', { ...usage, ip: '1.2.3.4' }],
    ['a missing field', { ...usage, openMs: undefined }],
    ['an out-of-range time', { ...usage, openMs: 7 * 3600_000 }],
    ['a bad origin', { ...usage, origin: 'web' }],
    ['a bad id', { ...usage, device: 'x y' }],
    ['an empty title', { ...usage, title: ' ' }],
  ])('rejects %s', async (_, body) => {
    const log = vi.fn();
    const { handlers } = setup({ log });
    expect((await handlers.stats(songReq(JSON.parse(JSON.stringify(body))))).status).toBe(400);
    expect(log).not.toHaveBeenCalledWith('stat usage', expect.anything());
  });

  it('rate limits usage reports and accepts only POST', async () => {
    const { handlers } = setup({ statsLimiter: new RateLimiter({ capacity: 1, windowMs: 60_000, now: () => 0 }) });
    expect((await handlers.stats({ ...songReq(usage), method: 'GET' })).status).toBe(405);
    expect((await handlers.stats(songReq(usage))).status).toBe(204);
    expect((await handlers.stats(songReq(usage))).status).toBe(429);
  });

  it('logs a step of installing the app with the browser, and rejects a malformed one', async () => {
    const log = vi.fn();
    const { handlers } = setup({ log });
    const install = { kind: 'install', stage: 'error', browser: 'samsung', device: 'd-1', error: 'NotAllowedError', version: '1.0.0' };
    const req = { ...songReq(install), headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Linux; Android 10; K) SamsungBrowser/31.0' } };
    expect(await handlers.stats(req)).toEqual({ status: 204, json: null });
    expect(log).toHaveBeenCalledWith('stat install', { ...install, ua: 'Mozilla/5.0 (Linux; Android 10; K) SamsungBrowser/31.0' });
    expect((await handlers.stats(songReq({ ...install, stage: 'hacked' }))).status).toBe(400);
  });

  it('logs a YouTube video that could not play, with its error code', async () => {
    const log = vi.fn();
    const { handlers } = setup({ log });
    const player = { kind: 'player', outcome: 'blocked', videoId: 'FT3D1Cu6g10', title: 'Your Song', code: 150, device: 'd-1' };
    expect(await handlers.stats(songReq(player))).toEqual({ status: 204, json: null });
    expect(log).toHaveBeenCalledWith('stat player', { ...player, ua: '' });
    expect((await handlers.stats(songReq({ ...player, videoId: '<script>' }))).status).toBe(400);
  });

  it('logs the recognized song and its genre', async () => {
    const log = vi.fn();
    const { handlers, recognize } = setup({ log });
    recognize.mockResolvedValueOnce({ match: { ...MATCH, genre: 'Alternative' }, attempts: [{ recognizerId: 'shazam', outcome: 'found' }] });
    const res = await handlers.recognize(audioReq(new Uint8Array([1])));
    expect(res.json).toMatchObject({ match: { genre: 'Alternative' } });
    expect(log).toHaveBeenCalledWith('recognize', expect.objectContaining({ found: true, title: 'Yellow', provider: 'shazam', genre: 'Alternative' }));
  });
});

function songDepsWith(cache: MemoryCache): HandlerDeps['song'] {
  return {
    lyrics: new SourceRouter<LyricsResult>([{ id: 'lrclib', langs: ['en'], fetch: async () => null }]),
    chords: new SourceRouter([{ id: 'tab4u', langs: ['en'], fetch: async () => ({ chordPro: '[G]Look at the stars', url: 'u' }) }]),
    cache,
  };
}

describe('parseVideoRequest', () => {
  it('accepts up to 10 video ids to exclude and rejects anything else', async () => {
    const { parseVideoRequest } = await import('./handlers');
    const base = { title: 'Yellow', artist: 'Coldplay' };
    expect(parseVideoRequest({ ...base, exclude: ['aaaaaaaaaaa'] })).toEqual({ ...base, exclude: ['aaaaaaaaaaa'] });
    expect(parseVideoRequest({ ...base, exclude: [] })).toEqual(base);
    expect(parseVideoRequest({ ...base, exclude: ['short'] })).toBeNull();
    expect(parseVideoRequest({ ...base, exclude: Array(11).fill('aaaaaaaaaaa') })).toBeNull();
    expect(parseVideoRequest({ ...base, exclude: 'aaaaaaaaaaa' })).toBeNull();
    expect(parseVideoRequest({ ...base, device: 'b3c1a2f0-1111' })).toEqual({ ...base, device: 'b3c1a2f0-1111' });
    expect(parseVideoRequest({ ...base, device: 'not a device id' })).toBeNull();
  });
});

describe('mic flow and the Surprise me pool (regression: songs identified by the mic never joined)', () => {
  // The app asks for the lyrics alone and for the full song at once; only the full answer (with chords) is good.
  const lyricsLines = [
    { timeMs: 0, text: 'Look at the stars' },
    { timeMs: 5_000, text: 'Look how they shine for you' },
    { timeMs: 10_000, text: 'And everything you do' },
  ];
  function micSetup() {
    const store = new MemoryPoolStore();
    const lyrics = new SourceRouter<LyricsResult>([{ id: 'lrclib', langs: ['en'], fetch: async () => ({ synced: true, instrumental: false, lines: lyricsLines }) }]);
    const chords = new SourceRouter([
      { id: 'tab4u', langs: ['en'], fetch: async () => ({ chordPro: '[G]Look at the stars\n[D]Look how they shine for you\n[Em]And everything you do', url: 'u' }) },
    ]);
    const { handlers } = setup({ song: { lyrics, chords }, onSongServed: createPoolRecorder({ store }) });
    return { handlers, store };
  }

  it('the full song is good for the pool (the fixture really qualifies)', async () => {
    const { handlers } = micSetup();
    const full = (await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).json as SongData;
    expect(isGoodForSurprise(full)).toBe(true);
  });

  it('adds the song when the quick lyrics-only answer comes first and the full one after it', async () => {
    const { handlers, store } = micSetup();
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay', lyricsOnly: true }))).status).toBe(200);
    expect(store.entries.size).toBe(0);
    expect((await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).status).toBe(200);
    expect(store.entries.get(poolKey('Yellow', 'Coldplay'))).toMatchObject({ origin: 'played', status: 'ok' });
  });

  it('adds the song when both requests run at the same time', async () => {
    const { handlers, store } = micSetup();
    await Promise.all([
      handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay', lyricsOnly: true })),
      handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' })),
    ]);
    expect(store.entries.get(poolKey('Yellow', 'Coldplay'))).toMatchObject({ origin: 'played', status: 'ok' });
  });
});

describe('blocked chord sites in the song response', () => {
  it('lists the chord sites the server does not ask right now, only when there are any', async () => {
    const blocked = vi.fn(() => ['tab4u', 'unichord']);
    const { handlers } = setup({ blockedSites: blocked });
    const res = await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }));
    expect(res.json).toMatchObject({ title: 'Yellow', blockedSites: ['tab4u', 'unichord'] });
    blocked.mockReturnValue([]);
    expect(await handlers.song(songReq({ title: 'Yellow', artist: 'Coldplay' }))).not.toHaveProperty('json.blockedSites');
  });
});
