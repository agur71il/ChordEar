import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { decodeChordsId } from './adapters/chords/chordsId';
import type { ChordsSearchHit, ChordsSource, ChordsSourceId } from './adapters/chords/types';
import type { LrclibTrack } from './adapters/lyrics/lrclib';
import { createCandidatesService, MAX_CHORDS_CANDIDATES, MAX_LYRICS_CANDIDATES } from './candidatesService';

const yellowTracks = JSON.parse(
  readFileSync(new URL('./adapters/search/__fixtures__/lrclib-search-yellow.json', import.meta.url), 'utf8'),
) as LrclibTrack[];

function chordSource(id: ChordsSourceId, search: (q: string) => Promise<ChordsSearchHit[]>): ChordsSource {
  return {
    id,
    langs: ['en'],
    fetch: vi.fn(async () => null),
    fetchByUrl: vi.fn(async () => null),
    searchCandidates: vi.fn(search),
  };
}

const UG = (n: number, over: Partial<ChordsSearchHit> = {}): ChordsSearchHit => ({
  title: 'Yellow',
  artist: 'Coldplay',
  url: `https://tabs.ultimate-guitar.com/tab/coldplay/yellow-chords-${n}`,
  rating: 4.5,
  votes: 100 * n,
  ...over,
});

const query = { title: 'Yellow', artist: 'Coldplay', durationMs: 267_000 };

describe('candidates service', () => {
  it('lists LRCLIB tracks with lyrics: synced and duration-fitting first, identical copies collapsed', async () => {
    const searchLyrics = vi.fn(async () => yellowTracks);
    const { lyrics } = await createCandidatesService({ chordSources: [], searchLyrics })(query);
    expect(searchLyrics).toHaveBeenCalledWith({ track_name: 'Yellow', artist_name: 'Coldplay' });
    expect(searchLyrics).toHaveBeenCalledWith({ q: 'Yellow Coldplay' });
    expect(lyrics.length).toBeGreaterThan(0);
    expect(lyrics.length).toBeLessThanOrEqual(MAX_LYRICS_CANDIDATES);
    expect(new Set(lyrics.map((l) => l.id)).size).toBe(lyrics.length);
    expect(lyrics[0]).toMatchObject({ source: 'lrclib', id: expect.stringMatching(/^\d+$/), synced: true, artist: 'Coldplay' });
    expect(Math.abs(lyrics[0]!.durationMs! - 267_000)).toBeLessThanOrEqual(3000);
  });

  it('queries every chord source in parallel, skips failing and slow ones, and returns opaque ids', async () => {
    const ug = chordSource('ultimate-guitar', async () => [UG(1), UG(2), UG(3, { title: 'Viva la Vida' })]);
    const tab4u = chordSource('tab4u', async () => [
      { title: 'Yellow', artist: 'Coldplay', url: 'https://www.tab4u.com/tabs/songs/1.html' },
      { title: 'Yellow', artist: 'Coldplay', url: 'https://evil.example/steal' },
    ]);
    const failing = chordSource('nagnu', async () => Promise.reject(new SourceError('rate-limited', 'nagnu: HTTP 403')));
    const slow = chordSource('tabs4acoustic', () => new Promise<ChordsSearchHit[]>(() => {}));
    const { chords } = await createCandidatesService({ chordSources: [ug, tab4u, failing, slow], searchLyrics: async () => [], timeoutMs: 50 })(query);

    expect(ug.searchCandidates).toHaveBeenCalledWith('Yellow Coldplay');
    expect(chords.map((c) => c.source).sort()).toEqual(['tab4u', 'ultimate-guitar', 'ultimate-guitar']);
    expect(chords[0]).toMatchObject({ source: 'ultimate-guitar', votes: 200, rating: 4.5 });
    for (const c of chords) expect(decodeChordsId(c.id)).toEqual({ source: c.source, url: c.url });
    expect(chords.some((c) => c.url.includes('evil'))).toBe(false);
  });

  it('retries a source with the title alone and also searches alias names', async () => {
    const tab4u = chordSource('tab4u', async (q) =>
      q === 'Yerushalayim Shel Zahav Naomi Shemer'
        ? [{ title: 'ירושלים של זהב', artist: 'נעמי שמר', url: 'https://www.tab4u.com/tabs/songs/4263.html' }]
        : [],
    );
    const findAliases = vi.fn(async () => [{ title: 'Yerushalayim Shel Zahav', artist: 'Naomi Shemer' }]);
    const searchLyrics = vi.fn(async (): Promise<LrclibTrack[]> => []);
    const { chords } = await createCandidatesService({ chordSources: [tab4u], searchLyrics, findAliases })({
      title: 'ירושלים של זהב',
      artist: 'נעמי שמר',
    });
    expect(tab4u.searchCandidates).toHaveBeenCalledWith('ירושלים של זהב');
    expect(searchLyrics).toHaveBeenCalledWith({ track_name: 'Yerushalayim Shel Zahav', artist_name: 'Naomi Shemer' });
    expect(chords).toHaveLength(1);
  });

  it('caps the chord list', async () => {
    const many = (id: ChordsSourceId, host: string) =>
      chordSource(id, async () => Array.from({ length: 10 }, (_, i) => ({ title: 'Yellow', artist: 'Coldplay', url: `https://${host}/${i}` })));
    const { chords } = await createCandidatesService({
      chordSources: [
        many('ultimate-guitar', 'tabs.ultimate-guitar.com'),
        many('tab4u', 'www.tab4u.com'),
        many('nagnu', 'www.nagnu.co.il'),
        many('tabs4acoustic', 'www.tabs4acoustic.com'),
      ],
      searchLyrics: async () => [],
    })(query);
    expect(chords).toHaveLength(MAX_CHORDS_CANDIDATES);
  });
});
