import { describe, expect, it } from 'vitest';
import { parseChordPro } from '@chordear/core';
import { createTabs4AcousticSource } from './tabs4acoustic';

// Live check against the real site, one song (never more). Run with `npm run test:smoke`.
describe('tabs4acoustic (live smoke)', () => {
  const source = createTabs4AcousticSource({ timeoutMs: 20_000 });

  it('finds chords for Wonderwall – Oasis', async () => {
    const result = await source.fetch({ title: 'Wonderwall', artist: 'Oasis', lang: 'en' });
    expect(result?.title).toBe('Wonderwall');
    const lyrics = parseChordPro(result!.chordPro).lines.filter((l) => l.type === 'lyrics');
    expect(lyrics.length).toBeGreaterThan(10);
    expect(lyrics.filter((l) => l.segments.some((s) => s.chord) && l.segments.some((s) => /[a-z]{3}/i.test(s.text))).length).toBeGreaterThan(5);
  });
});
