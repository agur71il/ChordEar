import { errorForStatus, SourceError } from '@chordear/core';

export type FetchFn = typeof fetch;

export const USER_AGENT = 'ChordEar/0.1 (personal non-commercial project)';

export interface HttpOptions {
  fetchFn?: FetchFn;
  timeoutMs?: number;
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
  const { fetchFn = fetch, timeoutMs = 8000 } = options;
  let response: Response;
  try {
    response = await fetchFn(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/html;q=0.9' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    throw new SourceError('transient', `${sourceId}: network error`, { cause });
  }
  if (response.status === 404) return null;
  const error = errorForStatus(response.status, sourceId);
  if (error) throw error;
  return response.text();
}
