import { describe, expect, it } from 'vitest';
import { parseChordPro } from '@chordear/core';
import { createTavimlekulamSource } from './tavimlekulam';
import { createUnichordSource } from './unichord';

// Live checks against the real sites, a couple of songs each (never more). Run with `npm run test:smoke`.
function expectHebrewChordSheet(chordPro: string) {
  const lyrics = parseChordPro(chordPro).lines.filter((l) => l.type === 'lyrics');
  expect(lyrics.length).toBeGreaterThan(5);
  expect(lyrics.some((l) => l.segments.some((s) => s.chord) && l.segments.some((s) => /[\u05D0-\u05EA]/.test(s.text)))).toBe(true);
}

describe('tavimlekulam (live smoke)', () => {
  const source = createTavimlekulamSource({ timeoutMs: 20_000 });

  it('finds chords for לילה כיום יאיר – אביתר בנאי', async () => {
    const result = await source.fetch({ title: 'לילה כיום יאיר', artist: 'אביתר בנאי', lang: 'he' });
    expect(result?.title).toBe('לילה כיום יאיר');
    expectHebrewChordSheet(result!.chordPro);
  });
});

describe('unichord (live smoke)', () => {
  const source = createUnichordSource({ timeoutMs: 20_000 });

  it('finds chords for ירושלים של זהב – נעמי שמר', async () => {
    const result = await source.fetch({ title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' });
    expect(result?.title).toBe('ירושלים של זהב');
    expectHebrewChordSheet(result!.chordPro);
  });
});
