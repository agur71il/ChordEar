export interface RateLimiterOptions {
  /** Bucket size = max requests per window. */
  capacity: number;
  windowMs: number;
  now?: () => number;
  /** Buckets kept before idle ones are pruned. */
  maxKeys?: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

/**
 * In-memory token bucket per key (client IP). Per function instance only, so the effective limit
 * scales with the number of instances – good enough to stop accidental loops and casual abuse.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;
  private readonly maxKeys: number;

  constructor({ capacity, windowMs, now = Date.now, maxKeys = 10_000 }: RateLimiterOptions) {
    this.capacity = capacity;
    this.refillPerMs = capacity / windowMs;
    this.now = now;
    this.maxKeys = maxKeys;
  }

  /** Takes one token; returns 0 when allowed, else the ms until the next token. */
  take(key: string): number {
    const now = this.now();
    const bucket = this.buckets.get(key) ?? { tokens: this.capacity, updatedAt: now };
    bucket.tokens = Math.min(this.capacity, bucket.tokens + (now - bucket.updatedAt) * this.refillPerMs);
    bucket.updatedAt = now;
    this.buckets.delete(key);
    this.buckets.set(key, bucket);
    if (this.buckets.size > this.maxKeys) this.buckets.delete(this.buckets.keys().next().value!);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return 0;
    }
    return Math.ceil((1 - bucket.tokens) / this.refillPerMs);
  }
}
