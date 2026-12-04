import { describe, expect, it } from 'vitest';
import { createEchordsSource } from './echords';

// Live checks against the real service. Run with `npm run test:smoke`.
// Skipped: www.e-chords.com answers every server-side request from Node (search API and song pages)
// with a Cloudflare managed challenge (HTTP 403 "Just a moment..."), which the adapter reports as
// SourceError 'rate-limited'. Re-enable if the site stops challenging non-browser clients.
const BLOCKED = 'e-chords is behind a Cloudflare challenge (HTTP 403) for server requests';

describe('e-chords (live smoke)', () => {
  const source = createEchordsSource({ timeoutMs: 20_000 });

  it.skip(`finds chords for Yellow by Coldplay (${BLOCKED})`, async () => {
    const result = await source.fetch({ title: 'Yellow', artist: 'Coldplay', lang: 'en' });
    expect(result?.url).toBe('https://www.e-chords.com/chords/coldplay/yellow');
    expect(result!.chordPro).toMatch(/\[G\]/);
  });

  it.skip(`finds chords for Wonderwall by Oasis (${BLOCKED})`, async () => {
    const result = await source.fetch({ title: 'Wonderwall', artist: 'Oasis', lang: 'en' });
    expect(result?.artist).toBe('Oasis');
    expect(result!.chordPro).toMatch(/\[Em7?\]/);
  });

  it.skip(`returns null for an unknown song (${BLOCKED})`, async () => {
    expect(await source.fetch({ title: 'zzqx no such song', artist: 'nobody qqq', lang: 'en' })).toBeNull();
  });
});
