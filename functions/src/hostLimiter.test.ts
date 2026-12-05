import { describe, expect, it } from 'vitest';
import { HostLimiter, OutboundLimitError } from './hostLimiter';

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
