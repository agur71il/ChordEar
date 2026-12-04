import { describe, expect, it } from 'vitest';
import { parseChordPro } from '@chordear/core';
import { createNagnuSource } from './nagnu';

// Live checks against the real site. Run with `npm run test:smoke`.
describe('nagnu (live smoke)', () => {
  const source = createNagnuSource({ timeoutMs: 20_000 });

  function expectHebrewChordSheet(chordPro: string) {
    const lyrics = parseChordPro(chordPro).lines.filter((l) => l.type === 'lyrics');
    expect(lyrics.length).toBeGreaterThan(5);
    expect(lyrics.some((l) => l.segments.some((s) => s.chord) && l.segments.some((s) => /[\u05D0-\u05EA]/.test(s.text)))).toBe(true);
  }

  it.each([
    ['ירושלים של זהב', 'נעמי שמר'],
    ['חלק מהזמן', 'עידן עמדי'],
  ])('finds chords for %s – %s', async (title, artist) => {
    const result = await source.fetch({ title, artist, lang: 'he' });
    expect(result).not.toBeNull();
    expect(result!.title).toContain(title);
    expectHebrewChordSheet(result!.chordPro);
  });

  it('returns null for an unknown song', async () => {
    expect(await source.fetch({ title: 'zzqx שיר שלא קיים', artist: 'nobody qqq', lang: 'he' })).toBeNull();
  });
});
