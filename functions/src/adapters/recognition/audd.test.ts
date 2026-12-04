import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { createAuddRecognizer, parseTimecode } from './audd';
import match from './__fixtures__/audd-match.json';
import noMatch from './__fixtures__/audd-no-match.json';
import limit from './__fixtures__/audd-error-limit.json';

function mockFetch(response: { status?: number; body?: unknown; throws?: Error }) {
  return vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => {
    if (response.throws) throw response.throws;
    const body = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
    return new Response(body, { status: response.status ?? 200 });
  });
}

const clip = new Uint8Array([1, 2, 3, 4]);

describe('audd adapter (contract)', () => {
  it('maps a match, with offset from the timecode', async () => {
    const fetchFn = mockFetch({ body: match });
    const result = await createAuddRecognizer({ fetchFn, apiToken: 'secret' }).recognize(clip, 'audio/webm;codecs=opus');
    expect(result).toEqual({
      title: 'Monkeys Spinning Monkeys',
      artist: 'Kevin MacLeod',
      album: 'Monkeys Spinning Monkeys - Single',
      offsetMs: 60_000,
      provider: 'audd',
    });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe('https://api.audd.io/');
    expect(init?.method).toBe('POST');
    const form = init?.body as FormData;
    expect(form.get('api_token')).toBe('secret');
    const file = form.get('file') as File;
    expect(file.name).toBe('clip.webm');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(clip);
  });

  it('returns null when nothing matches', async () => {
    expect(await createAuddRecognizer({ fetchFn: mockFetch({ body: noMatch }) }).recognize(clip, 'audio/mp4')).toBeNull();
  });

  it('returns null when the clip could not be fingerprinted (error 300)', async () => {
    const fetchFn = mockFetch({ body: { status: 'error', error: { error_code: 300, error_message: 'Recognition failed' } } });
    expect(await createAuddRecognizer({ fetchFn }).recognize(clip, 'audio/mp4')).toBeNull();
  });

  it.each([
    [{ body: limit }, 'rate-limited'],
    [{ body: { status: 'error', error: { error_code: 902, error_message: 'limit reached' } } }, 'rate-limited'],
    [{ body: { status: 'error', error: { error_code: 500, error_message: 'Invalid audio file' } } }, 'transient'],
    [{ body: { status: 'success', result: { title: 'x', artist: 'y', timecode: 'soon' } } }, 'format-changed'],
    [{ body: { unexpected: true } }, 'format-changed'],
    [{ body: '<html>maintenance</html>' }, 'format-changed'],
    [{ status: 429 }, 'rate-limited'],
    [{ status: 502 }, 'transient'],
    [{ throws: new TypeError('fetch failed') }, 'transient'],
  ] as const)('maps failures to SourceError %#', async (response, kind) => {
    const error = await createAuddRecognizer({ fetchFn: mockFetch(response) }).recognize(clip, 'audio/webm').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe(kind);
  });
});

describe('parseTimecode', () => {
  it('parses mm:ss and h:mm:ss', () => {
    expect(parseTimecode('00:18')).toBe(18_000);
    expect(parseTimecode('3:05')).toBe(185_000);
    expect(parseTimecode('1:02:03')).toBe(3_723_000);
  });
});
