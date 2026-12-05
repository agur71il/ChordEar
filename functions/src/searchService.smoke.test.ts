import { describe, expect, it } from 'vitest';
import { createSearchService } from './searchService';

// Live checks against iTunes + LRCLIB. Run with `npm run test:smoke`.
describe('search (live smoke)', () => {
  const search = createSearchService({ http: { timeoutMs: 15_000 } });

  it('finds an English song', async () => {
    const results = await search({ query: 'yellow coldplay' });
    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(10);
    expect(results[0]).toMatchObject({ title: expect.stringMatching(/^yellow/i), artist: 'Coldplay', lang: 'en' });
  });

  it('finds a Hebrew song', async () => {
    const results = await search({ query: 'ירושלים של זהב', lang: 'he' });
    expect(results.length).toBeGreaterThan(0);
    expect(results.slice(0, 3).some((r) => r.title.includes('ירושלים של זהב') && r.lang === 'he')).toBe(true);
  });
});
