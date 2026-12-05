import { errorForStatus, SourceError } from '@chordear/core';
import { readText, USER_AGENT, withTimeout, type HttpOptions } from '../../http';
import { outboundLimiter } from '../../hostLimiter';

/** POST returning parsed JSON or throwing a SourceError (404 means the endpoint moved: format-changed). */
export async function postJson<T>(
  url: string,
  body: BodyInit,
  sourceId: string,
  options: HttpOptions & { headers?: Record<string, string> } = {},
): Promise<T> {
  const { fetchFn = fetch, timeoutMs = 15_000, headers = {} } = options;
  if (!options.fetchFn) await outboundLimiter().acquire(url);
  const text = await withTimeout(timeoutMs, sourceId, async (signal) => {
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: 'POST',
        body,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
        signal,
      });
    } catch (cause) {
      throw new SourceError('transient', `${sourceId}: network error`, { cause });
    }
    if (response.status === 404) throw new SourceError('format-changed', `${sourceId}: HTTP 404`);
    const error = errorForStatus(response.status, sourceId);
    if (error) throw error;
    return readText(response, sourceId);
  });
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    throw new SourceError('format-changed', `${sourceId}: invalid JSON`, { cause });
  }
}
