import { SourceError } from '@chordear/core';
import { BLOCKED_DETAIL, type BlockList } from '../../blockedSites';
import { OutboundLimitError } from '../../hostLimiter';
import type { ChordsSource } from './types';

export interface BreakerOptions {
  /** Consecutive transient failures (timeouts, network errors) that open the breaker. */
  failures?: number;
  /** How long the source is skipped once the breaker is open. */
  cooldownMs?: number;
  now?: () => number;
  /** Shared marks of sites blocking our server: a marked site is not requested at all. */
  blockList?: BlockList;
  /**
   * Failure points in a row (a timeout counts 1, a refusal – HTTP 403/429 or a block page – counts 2) after which the
   * site is marked as blocking us. Breaker pauses in between do not reset the count; any success does.
   */
  blockAfter?: number;
}

/**
 * Stops calling a chord site that keeps timing out (e.g. it is throttling our server): after `failures` transient
 * errors in a row, every call fails fast with `rate-limited` for `cooldownMs`. Less load lets the site recover, and
 * users get an answer at once instead of waiting for timeouts. A site that keeps failing after that is marked as
 * blocking us (`blockList`) and is not requested again until the mark is removed by hand.
 */
export function withCircuitBreaker(source: ChordsSource, options: BreakerOptions = {}): ChordsSource & { isOpen(): boolean } {
  const { failures = 3, cooldownMs = 5 * 60_000, now = Date.now, blockList, blockAfter = 6 } = options;
  let streak = 0;
  let blockPoints = 0;
  let openUntil = 0;
  const isOpen = () => now() < openUntil;

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    await blockList?.ready();
    if (blockList?.isBlocked(source.id)) throw new SourceError('rate-limited', `${source.id}: ${BLOCKED_DETAIL}`);
    if (isOpen()) throw new SourceError('rate-limited', `${source.id}: paused after repeated timeouts`);
    try {
      const value = await run();
      streak = 0;
      blockPoints = 0;
      return value;
    } catch (error) {
      const selfLimited = error instanceof OutboundLimitError;
      if (!selfLimited && error instanceof SourceError && (error.kind === 'transient' || error.kind === 'rate-limited')) {
        if (++streak >= failures) {
          openUntil = now() + cooldownMs;
          streak = 0;
        }
        blockPoints += error.kind === 'rate-limited' ? 2 : 1;
        if (blockList && blockPoints >= blockAfter) await blockList.mark(source.id, error.message);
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
