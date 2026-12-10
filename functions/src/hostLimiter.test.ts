import { describe, expect, it } from 'vitest';
import { HostLimiter, OutboundLimitError, PacedLimiter } from './hostLimiter';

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

describe('PacedLimiter (background jobs)', () => {
  it('spaces requests to a site by 60-180 s (0.5 a minute on average), each site on its own', async () => {
    let now = 0;
    const sent: number[] = [];
    const limiter = new PacedLimiter(10 * 60_000, () => now, () => 0.5, async (ms) => {
      now += ms;
    });
    const url = 'https://lrclib.net/api/search';
    for (let i = 0; i < 3; i++) {
      await limiter.acquire(url);
      sent.push(now);
    }
    expect(sent).toEqual([0, 120_000, 240_000]);
    await limiter.acquire('https://www.tab4u.com/x');
    expect(now).toBe(240_000);

    const shortest = new PacedLimiter(10 * 60_000, () => now, () => 0, async (ms) => {
      now += ms;
    });
    now = 0;
    await shortest.acquire(url);
    await shortest.acquire(url);
    expect(now).toBe(60_000);
  });

  it('uses the gaps set for a host instead of the default ones', async () => {
    let now = 0;
    const sleep = async (ms: number) => {
      now += ms;
    };
    const limiter = new PacedLimiter(10 * 60_000, () => now, () => 0.5, sleep, 60_000, 180_000, { 'lrclib.net': [10_000, 20_000] });
    await limiter.acquire('https://lrclib.net/a');
    await limiter.acquire('https://lrclib.net/b');
    expect(now).toBe(15_000);
    await limiter.acquire('https://www.tab4u.com/a');
    await limiter.acquire('https://www.tab4u.com/b');
    expect(now).toBe(135_000);
  });

  it('fails at once when the turn is further away than the longest wait', async () => {
    let now = 0;
    const limiter = new PacedLimiter(30_000, () => now, () => 0, async () => {
      throw new Error('must not wait');
    });
    await limiter.acquire('https://lrclib.net/x');
    now = 10_000;
    await expect(limiter.acquire('https://lrclib.net/x')).rejects.toBeInstanceOf(OutboundLimitError);
  });
});