import { SourceError } from '@chordear/core';
import { BLOCKED_DETAIL, type BlockList } from '../../blockedSites';
import { NotSentError } from '../../hostLimiter';
import type { ChordsSource } from './types';

/** Default pauses: 5 minutes, then 15, then an hour while the site keeps failing after each pause. */
export const PAUSES_MS = [5 * 60_000, 15 * 60_000, 60 * 60_000] as const;

/**
 * Failures of all chord sites in this server instance. When several different sites fail within a few minutes, the
 * problem is most likely ours (the server's network), not a block: no site is marked then.
 */
export class OutageWatch {
  private readonly failures = new Map<string, number>();
  constructor(
    private readonly windowMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  failed(id: string) {
    this.failures.set(id, this.now());
  }

  answered(id: string) {
    this.failures.delete(id);
  }

  /** Another site failed within the window too. */
  othersFailing(id: string): boolean {
    const now = this.now();
    return [...this.failures].some(([other, at]) => other !== id && now - at <= this.windowMs);
  }
}

export interface BreakerOptions {
  /** Failures in a row (timeouts, network errors, refusals) that pause the site. */
  failures?: number;
  /** Pause lengths: the first pause, then the next ones while the site keeps failing (the last one repeats). */
  pausesMs?: readonly number[];
  /** One fixed pause length (instead of `pausesMs`). */
  cooldownMs?: number;
  now?: () => number;
  /** Shared marks of sites blocking our server: a marked site is not requested at all. */
  blockList?: BlockList;
  /**
   * Refusals in a row (HTTP 403/429 or a block page) after which the site is marked – temporarily: the mark is
   * re-checked after 10 minutes, 12, 24 and 48 hours (see BlockList). Timeouts and network errors never mark a site.
   */
  blockAfter?: number;
  /** Shared by all sites of this instance: no site is marked while others fail at the same time. */
  outage?: OutageWatch;
  /** Called when the site is paused (logging). */
  onPause?: (id: string, ms: number, reason: string) => void;
}

/**
 * Stops calling a chord site that keeps failing: after `failures` failures in a row, every call fails fast with
 * `rate-limited` for a pause that grows while the failures go on (5 minutes, 15, an hour). Less load lets the site
 * recover, and users get an answer at once instead of waiting for timeouts. A site that keeps refusing us is marked as
 * blocking us (`blockList`, temporarily first). Failures that never reached the site (NotSentError) don't count.
 */
export function withCircuitBreaker(source: ChordsSource, options: BreakerOptions = {}): ChordsSource & { isOpen(): boolean } {
  const { failures = 3, now = Date.now, blockList, blockAfter = 3, outage, onPause } = options;
  const pauses = options.cooldownMs !== undefined ? [options.cooldownMs] : (options.pausesMs ?? PAUSES_MS);
  let streak = 0;
  let refusals = 0;
  let pausesInRow = 0;
  let openUntil = 0;
  const isOpen = () => now() < openUntil;

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    await blockList?.ready();
    if (blockList?.isBlocked(source.id)) throw new SourceError('rate-limited', `${source.id}: ${BLOCKED_DETAIL}`);
    if (isOpen()) throw new SourceError('rate-limited', `${source.id}: paused after repeated failures`);
    try {
      const value = await run();
      streak = 0;
      refusals = 0;
      pausesInRow = 0;
      outage?.answered(source.id);
      return value;
    } catch (error) {
      const counted = !(error instanceof NotSentError) && error instanceof SourceError && (error.kind === 'transient' || error.kind === 'rate-limited');
      if (counted) {
        outage?.failed(source.id);
        if (++streak >= failures) {
          const ms = pauses[Math.min(pausesInRow, pauses.length - 1)]!;
          openUntil = now() + ms;
          streak = 0;
          pausesInRow++;
          onPause?.(source.id, ms, error.message);
        }
        if (error.kind === 'rate-limited') refusals++;
        if (blockList && refusals >= blockAfter && !outage?.othersFailing(source.id)) await blockList.mark(source.id, error.message);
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
