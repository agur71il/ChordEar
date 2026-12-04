import { errorForStatus, SourceError } from '@chordear/core';
import { USER_AGENT, type HttpOptions } from '../../http';

/** POST returning parsed JSON or throwing a SourceError (404 means the endpoint moved: format-changed). */
export async function postJson<T>(
  url: string,
  body: BodyInit,
  sourceId: string,
  options: HttpOptions & { headers?: Record<string, string> } = {},
): Promise<T> {
  const { fetchFn = fetch, timeoutMs = 15_000, headers = {} } = options;
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      body,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    throw new SourceError('transient', `${sourceId}: network error`, { cause });
  }
  if (response.status === 404) throw new SourceError('format-changed', `${sourceId}: HTTP 404`);
  const error = errorForStatus(response.status, sourceId);
  if (error) throw error;
  const text = await response.text();
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    throw new SourceError('format-changed', `${sourceId}: invalid JSON`, { cause });
  }
}
