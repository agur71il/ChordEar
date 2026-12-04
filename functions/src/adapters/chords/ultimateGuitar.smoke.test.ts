import { describe, expect, it } from 'vitest';
import { createUltimateGuitarSource } from './ultimateGuitar';

// Live checks against the real service. Run with `npm run test:smoke`.
describe('ultimate-guitar (live smoke)', () => {
  const source = createUltimateGuitarSource({ timeoutMs: 20_000 });

  it('finds chords for Yellow by Coldplay', async () => {
    const result = await source.fetch({ title: 'Yellow', artist: 'Coldplay', lang: 'en' });
    expect(result?.url).toMatch(/^https:\/\/tabs\.ultimate-guitar\.com\/tab\/coldplay\/yellow-chords-\d+$/);
    expect(result!.chordPro).toMatch(/\[(G|B)\]/);
    expect(result!.chordPro).toMatch(/\{c: /);
    expect(result!.chordPro).not.toMatch(/\[\/?(ch|tab)\]/);
  });

  it('finds chords for Wonderwall by Oasis', async () => {
    const result = await source.fetch({ title: 'Wonderwall', artist: 'Oasis', lang: 'en' });
    expect(result?.artist).toBe('Oasis');
    expect(result!.chordPro).toMatch(/\[Em7?\]/);
    expect(result!.chordPro.split('\n').length).toBeGreaterThan(20);
  });

  it('returns null for an unknown song', async () => {
    expect(await source.fetch({ title: 'zzqx no such song', artist: 'nobody qqq', lang: 'en' })).toBeNull();
  });
});
