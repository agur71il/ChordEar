import { describe, expect, it } from 'vitest';
import { createLrclibSource } from './lrclib';

// Live checks against the real service. Run with `npm run test:smoke`.
describe('lrclib (live smoke)', () => {
  const source = createLrclibSource({ timeoutMs: 20_000 });

  it('finds synced lyrics for a well-known English song', async () => {
    const result = await source.fetch({ title: 'Yellow', artist: 'Coldplay', durationMs: 267_000, lang: 'en' });
    expect(result?.synced).toBe(true);
    expect(result!.lines.length).toBeGreaterThan(10);
  });

  it('finds lyrics for a Hebrew song', async () => {
    const result = await source.fetch({ title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' });
    expect(result).not.toBeNull();
    expect(result!.lines.some((l) => /[\u05D0-\u05EA]/.test(l.text))).toBe(true);
  });

  it('returns null for an unknown song', async () => {
    expect(await source.fetch({ title: 'zzqx no such song', artist: 'nobody qqq', lang: 'en' })).toBeNull();
  });
});
