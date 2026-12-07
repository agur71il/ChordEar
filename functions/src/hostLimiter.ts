import { SourceError } from '@chordear/core';

/**
 * Requests per minute we allow ourselves per external host (per server instance; `maxInstances` caps the total).
 * Every outbound request (users, tests, scripts) goes through this, so no burst – a test run, a bug or many users –
 * can flood a site and get the server blocked. Keep these modest: the sites are free and we are guests.
 */
export const HOST_LIMITS_PER_MINUTE: Record<string, number> = {
  'www.tab4u.com': 12,
  'tabs.ultimate-guitar.com': 20,
  'www.ultimate-guitar.com': 20,
  'www.nagnu.co.il': 6,
  'nagnu.co.il': 6,
  'www.e-chords.com': 6,
  'tavimlekulam.co.il': 6,
  'unichord.co.il': 6,
  'www.tabs4acoustic.com': 6,
  'lrclib.net': 60,
  'itunes.apple.com': 20,
  'www.youtube.com': 10,
  'www.googleapis.com': 60,
  'www.wikidata.org': 30,
};
/** Hosts not listed above (recognition APIs, …). */
export const DEFAULT_LIMIT_PER_MINUTE = 30;
/** How long a request may wait for a free slot before giving up (live smoke tests wait longer, see vitest.config.ts). */
export const MAX_WAIT_MS = Number(process.env.CHORDEAR_LIMIT_WAIT_MS) || 1500;

/** Our own limit was reached: not the site's fault, so it must not count against the site (circuit breaker). */
export class OutboundLimitError extends SourceError {
  constructor(host: string) {
    super('transient', `${host}: outbound limit reached (our own politeness limit)`);
    this.name = 'OutboundLimitError';
  }
}

interface Bucket {
  tokens: number;
  at: number;
}

/** Token bucket per host: refills `limit` tokens a minute, bursts up to a quarter of that (at least 3). */
export class HostLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly limits: Record<string, number> = HOST_LIMITS_PER_MINUTE,
    private readonly fallback = DEFAULT_LIMIT_PER_MINUTE,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  private limitOf(host: string) {
    return this.limits[host] ?? this.fallback;
  }

  /** Takes a slot for `url`'s host, waiting up to `maxWaitMs`; throws OutboundLimitError when none frees up in time. */
  async acquire(url: string, maxWaitMs = MAX_WAIT_MS): Promise<void> {
    const host = new URL(url).hostname;
    const perMinute = this.limitOf(host);
    const capacity = Math.max(3, Math.floor(perMinute / 4));
    const perMs = perMinute / 60_000;
    const bucket = this.buckets.get(host) ?? { tokens: capacity, at: this.now() };
    this.buckets.set(host, bucket);
    const refill = () => {
      const t = this.now();
      bucket.tokens = Math.min(capacity, bucket.tokens + (t - bucket.at) * perMs);
      bucket.at = t;
    };
    refill();
    if (bucket.tokens < 1) {
      const waitMs = Math.ceil((1 - bucket.tokens) / perMs);
      if (waitMs > maxWaitMs) throw new OutboundLimitError(host);
      await this.sleep(waitMs);
      refill();
      if (bucket.tokens < 1) throw new OutboundLimitError(host);
    }
    bucket.tokens -= 1;
  }
}

/** Shared by all real network requests of this server instance (tests that pass their own fetch skip it). */
export const hostLimiter = new HostLimiter();

export interface OutboundLimiter {
  acquire(url: string, maxWaitMs?: number): Promise<void>;
}

/**
 * At most `max` requests per host in any `windowMs` (strict sliding window, no waiting): used by background jobs,
 * which must stay far below what a user-facing request may use.
 */
export class SlidingWindowLimiter implements OutboundLimiter {
  private readonly sent = new Map<string, number[]>();
  /**
   * `maxWaitMs` > 0 waits (up to that long) for a free slot instead of failing at once: a background job then simply
   * paces its requests, which still never exceed `max` per window.
   */
  constructor(
    private readonly max = 3,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
    private readonly maxWaitMs = 0,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  async acquire(url: string): Promise<void> {
    const host = new URL(url).hostname;
    const start = this.now();
    for (;;) {
      const t = this.now();
      const recent = (this.sent.get(host) ?? []).filter((at) => t - at < this.windowMs);
      if (recent.length < this.max) {
        recent.push(t);
        this.sent.set(host, recent);
        return;
      }
      const wait = recent[0]! + this.windowMs - t;
      if (t - start + wait > this.maxWaitMs) throw new OutboundLimitError(host);
      // Store the pruned list so concurrent waiters see the same window.
      this.sent.set(host, recent);
      await this.sleep(wait);
    }
  }
}

let active: OutboundLimiter = hostLimiter;
/** The limiter every outbound request goes through. */
export const outboundLimiter = (): OutboundLimiter => active;
/** Replaces it for this server instance (the background song check uses a stricter one). */
export function setOutboundLimiter(limiter: OutboundLimiter): void {
  active = limiter;
}
