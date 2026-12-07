import { describe, expect, it } from 'vitest';
import { HostLimiter, OutboundLimitError, SlidingWindowLimiter } from './hostLimiter';

describe('HostLimiter', () => {
  function setup() {
    let now = 0;
    const waits: number[] = [];
    const limiter = new HostLimiter({ 'www.tab4u.com': 12 }, 60, () => now, async (ms) => {
      waits.push(ms);
      now += ms;
    });
    return { limiter, waits, advance: (ms: number) => (now += ms) };
  }

  it('allows a small burst per host, then paces requests and refuses ones that would wait too long', async () => {
    const { limiter, waits } = setup();
    const url = 'https://www.tab4u.com/resultsSimple?q=x';
    // 12/min: burst of 3, then one every 5 s – longer than the default 1.5 s wait.
    for (let i = 0; i < 3; i++) await limiter.acquire(url);
    await expect(limiter.acquire(url)).rejects.toBeInstanceOf(OutboundLimitError);
    await limiter.acquire(url, 5000);
    expect(waits).toEqual([5000]);
    // Other hosts have their own budget.
    await limiter.acquire('https://lrclib.net/api/search?q=x');
  });

  it('refills over time', async () => {
    const { limiter, advance } = setup();
    const url = 'https://www.tab4u.com/x';
    for (let i = 0; i < 3; i++) await limiter.acquire(url);
    advance(10_000);
    await limiter.acquire(url);
    await limiter.acquire(url);
    await expect(limiter.acquire(url)).rejects.toMatchObject({ kind: 'transient' });
  });
});

describe('SlidingWindowLimiter (background checks)', () => {
  it('can wait for a free slot instead of failing, never exceeding the limit', async () => {
    let now = 0;
    const limiter = new SlidingWindowLimiter(3, 60_000, () => now, 45_000, async (ms) => {
      now += ms;
    });
    const url = 'https://lrclib.net/api/search';
    const sent: number[] = [];
    for (const t of [0, 30_000, 40_000]) {
      now = t;
      await limiter.acquire(url);
      sent.push(now);
    }
    // Each further request waits until the oldest one leaves the 60 s window.
    await limiter.acquire(url);
    sent.push(now);
    await limiter.acquire(url);
    sent.push(now);
    expect(sent).toEqual([0, 30_000, 40_000, 60_000, 90_000]);

    // A free slot more than 45 s away: fails at once, like the strict limiter.
    const strict = new SlidingWindowLimiter(3, 60_000, () => now, 45_000, async () => {
      throw new Error('must not wait');
    });
    now = 0;
    for (let i = 0; i < 3; i++) await strict.acquire(url);
    now = 10_000;
    await expect(strict.acquire(url)).rejects.toBeInstanceOf(OutboundLimitError);
  });
  it('allows at most 3 requests per host in any 60 s', async () => {
    let now = 0;
    const limiter = new SlidingWindowLimiter(3, 60_000, () => now);
    const url = 'https://www.tab4u.com/x';
    for (const t of [0, 10_000, 20_000]) {
      now = t;
      await limiter.acquire(url);
    }
    now = 59_999;
    await expect(limiter.acquire(url)).rejects.toBeInstanceOf(OutboundLimitError);
    await limiter.acquire('https://lrclib.net/api/get/1');
    now = 60_000;
    await limiter.acquire(url);
    await expect(limiter.acquire(url)).rejects.toBeInstanceOf(OutboundLimitError);
  });
});