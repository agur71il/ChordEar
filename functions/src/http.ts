import { errorForStatus, SourceError } from '@chordear/core';
import { outboundLimiter } from './hostLimiter';

export type FetchFn = typeof fetch;

export const USER_AGENT = 'ChordEar/0.1 (personal non-commercial project)';

export interface HttpOptions {
  fetchFn?: FetchFn;
  timeoutMs?: number;
  /** Extra request headers (override the defaults). */
  headers?: Record<string, string>;
}

/** GET returning parsed JSON, `null` on 404, or throwing a SourceError. */
export async function getJson<T>(url: string, sourceId: string, options: HttpOptions = {}): Promise<T | null> {
  const text = await getText(url, sourceId, options);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    throw new SourceError('format-changed', `${sourceId}: invalid JSON`, { cause });
  }
}

/** GET returning the body text, `null` on 404, or throwing a SourceError. */
export async function getText(url: string, sourceId: string, options: HttpOptions = {}): Promise<string | null> {
  const { fetchFn = fetch, timeoutMs = 8000, headers } = options;
  // Real network only: tests pass their own fetch.
  if (!options.fetchFn) await outboundLimiter().acquire(url);
  return withTimeout(timeoutMs, sourceId, async (signal) => {
    let response: Response;
    try {
      response = await fetchFn(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/html;q=0.9', ...headers },
        signal,
      });
    } catch (cause) {
      throw new SourceError('transient', `${sourceId}: network error`, { cause });
    }
    if (response.status === 404) {
      discardBody(response);
      return null;
    }
    const error = errorForStatus(response.status, sourceId);
    if (error) {
      discardBody(response);
      throw error;
    }
    return readText(response, sourceId);
  });
}

/**
 * Runs a whole request (connect, headers and body) under one deadline. `run` gets a signal that aborts
 * after `timeoutMs`, and the result is also raced against that deadline, so a fetch implementation or
 * body stream that ignores the signal (a stalled server) still rejects with a transient SourceError.
 * A plain timer + controller (instead of `AbortSignal.timeout`) keeps the timer referenced and cleared.
 */
export async function withTimeout<T>(
  timeoutMs: number,
  sourceId: string,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(new DOMException(`${sourceId}: request timed out`, 'TimeoutError'));
      reject(new SourceError('transient', `${sourceId}: timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the body as text; read failures (reset connection, abort) become transient SourceErrors. */
export async function readText(response: Response, sourceId: string): Promise<string> {
  try {
    return await response.text();
  } catch (cause) {
    throw new SourceError('transient', `${sourceId}: network error while reading the response`, { cause });
  }
}

function discardBody(response: Response): void {
  response.body?.cancel().catch(() => {});
}

