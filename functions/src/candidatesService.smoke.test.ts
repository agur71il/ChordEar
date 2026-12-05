import { describe, expect, it } from 'vitest';
import { decodeChordsId } from './adapters/chords/chordsId';
import { createItunesAliasFinder } from './adapters/lyrics/itunesAliases';
import { createCandidatesService } from './candidatesService';
import { createDefaultChordSources } from './songService';

// Live checks against LRCLIB, iTunes and the chord sites. Run with `npm run test:smoke`.
describe('candidates (live smoke)', () => {
  const chordSources = createDefaultChordSources();
  const candidates = createCandidatesService({ chordSources, findAliases: createItunesAliasFinder(), timeoutMs: 15_000 });

  it('lists lyrics and chord sheets for a well-known song, and loads a picked sheet', async () => {
    const { lyrics, chords } = await candidates({ title: 'Yellow', artist: 'Coldplay', durationMs: 267_000 });
    expect(lyrics.length).toBeGreaterThan(0);
    expect(lyrics.some((l) => l.synced)).toBe(true);
    expect(chords.length).toBeGreaterThan(0);
    const ref = decodeChordsId(chords[0]!.id)!;
    expect(ref).toEqual({ source: chords[0]!.source, url: chords[0]!.url });
    const sheet = await chordSources.find((s) => s.id === ref.source)!.fetchByUrl(ref.url);
    expect(sheet?.chordPro).toContain('[');
  });
});
