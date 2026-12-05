import { SourceError } from '@chordear/core';
import { OutboundLimitError } from '../../hostLimiter';
import type { ChordsSource } from './types';

export interface BreakerOptions {
  /** Consecutive transient failures (timeouts, network errors) that open the breaker. */
  failures?: number;
  /** How long the source is skipped once the breaker is open. */
  cooldownMs?: number;
  now?: () => number;
}

/**
 * Stops calling a chord site that keeps timing out (e.g. it is throttling our server): after `failures` transient
 * errors in a row, every call fails fast with `rate-limited` for `cooldownMs`. Less load lets the site recover, and
 * users get an answer at once instead of waiting for timeouts. Shared by the song lookup, search and helper search.
 */
export function withCircuitBreaker(source: ChordsSource, options: BreakerOptions = {}): ChordsSource & { isOpen(): boolean } {
  const { failures = 3, cooldownMs = 5 * 60_000, now = Date.now } = options;
  let streak = 0;
  let openUntil = 0;
  const isOpen = () => now() < openUntil;

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    if (isOpen()) throw new SourceError('rate-limited', `${source.id}: paused after repeated timeouts`);
    try {
      const value = await run();
      streak = 0;
      return value;
    } catch (error) {
      const selfLimited = error instanceof OutboundLimitError;
      if (!selfLimited && error instanceof SourceError && (error.kind === 'transient' || error.kind === 'rate-limited')) {
        if (++streak >= failures) {
          openUntil = now() + cooldownMs;
          streak = 0;
        }
      }
      throw error;
    }
  };

  return {
    id: source.id,
    langs: source.langs,
    isOpen,
    fetch: (query) => guard(() => source.fetch(query)),
    fetchByUrl: (url) => guard(() => source.fetchByUrl(url)),
    searchCandidates: (query) => guard(() => source.searchCandidates(query)),
  };
}
