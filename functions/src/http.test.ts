import { SourceError } from '@chordear/core';
import { describe, expect, it, vi } from 'vitest';
import { createTab4uSource } from './adapters/chords/tab4u';
import { postJson } from './adapters/recognition/post';
import { getText, type FetchFn } from './http';

/** A 200 response whose body sends one chunk and then stalls forever (ignores the abort signal). */
function stalledBodyFetch(): FetchFn {
  return vi.fn(async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<html>'));
      },
    });
    return new Response(body, { status: 200 });
  });
}

async function expectTransientWithin<T>(promise: Promise<T>, maxMs: number) {
  const started = Date.now();
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(SourceError);
  expect((error as SourceError).kind).toBe('transient');
  expect(Date.now() - started).toBeLessThan(maxMs);
}

describe('http timeouts', () => {
  it('getText rejects as transient when the body never ends', async () => {
    await expectTransientWithin(getText('https://example.test/', 'test', { fetchFn: stalledBodyFetch(), timeoutMs: 50 }), 1000);
  });

  it('getText rejects as transient when fetch itself never settles and ignores the signal', async () => {
    const fetchFn: FetchFn = vi.fn(() => new Promise<Response>(() => {}));
    await expectTransientWithin(getText('https://example.test/', 'test', { fetchFn, timeoutMs: 50 }), 1000);
  });

  it('postJson rejects as transient when the body never ends', async () => {
    await expectTransientWithin(postJson('https://example.test/', '{}', 'test', { fetchFn: stalledBodyFetch(), timeoutMs: 50 }), 1000);
  });

  it('a chords adapter request with a stalled body fails as transient instead of hanging', async () => {
    const source = createTab4uSource({ fetchFn: stalledBodyFetch(), timeoutMs: 50 });
    await expectTransientWithin(source.fetch({ title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' }), 1000);
  });

  it('maps a body read error to transient', async () => {
    const fetchFn: FetchFn = vi.fn(async () => {
      const body = new ReadableStream<Uint8Array>({ pull: (c) => c.error(new Error('socket reset')) });
      return new Response(body, { status: 200 });
    });
    await expectTransientWithin(getText('https://example.test/', 'test', { fetchFn }), 1000);
  });
});
