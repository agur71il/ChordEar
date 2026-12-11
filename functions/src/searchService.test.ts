import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { cleanLrclibTitle, createSearchService, matchScore, mergeResults, storeCountries } from './searchService';

const fixture = (name: string) =>
  readFileSync(new URL(`./adapters/search/__fixtures__/${name}`, import.meta.url), 'utf8');
const lrclibHebrew = readFileSync(new URL('./adapters/lyrics/__fixtures__/lrclib-search-hebrew.json', import.meta.url), 'utf8');

type Route = { match: RegExp; body?: string; status?: number };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    const route = routes.find((r) => r.match.test(url));
    return new Response(route?.body ?? '[]', { status: route ? (route.status ?? 200) : 404 });
  });
}

const ITUNES_US = /itunes\.apple\.com\/search\?.*country=US/;
const ITUNES_IL = /itunes\.apple\.com\/search\?.*country=IL/;
const LRCLIB = /lrclib\.net\/api\/search\?q=/;

describe('search service (contract)', () => {
  it('merges US + IL store and LRCLIB results, deduped and ranked by the query', async () => {
    const fetchFn = mockFetch([
      { match: ITUNES_US, body: fixture('itunes-yellow-us.json') },
      { match: ITUNES_IL, body: fixture('itunes-yellow-il.json') },
      { match: LRCLIB, body: fixture('lrclib-search-yellow.json') },
    ]);
    const results = await createSearchService({ http: { fetchFn } })({ query: 'yellow coldplay' });

    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(results.length).toBeGreaterThan(3);
    expect(results.length).toBeLessThanOrEqual(10);
    expect(results[0]).toMatchObject({ title: 'Yellow', artist: 'Coldplay', lang: 'en', source: 'itunes', genre: 'Alternative', id: expect.stringMatching(/^itunes:\d+$/) });
    expect(results[0]!.durationMs).toBeGreaterThan(200_000);
    expect(results[0]!.artworkUrl).toMatch(/^https:\/\/.*300x300bb\.jpg$/);
    const keys = results.map((r) => `${r.title.toLowerCase()}|${r.artist.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    // "Coldplay - Yellow" on LRCLIB is the same song as the store's "Yellow".
    expect(results.filter((r) => r.source === 'lrclib' && /^yellow$/i.test(r.title))).toEqual([]);
  });

  it('searches only the Israeli store for Hebrew and adds LRCLIB-only songs', async () => {
    const fetchFn = mockFetch([
      { match: ITUNES_IL, body: fixture('itunes-hebrew-il.json') },
      { match: LRCLIB, body: lrclibHebrew },
    ]);
    const results = await createSearchService({ http: { fetchFn } })({ query: 'ירושלים של זהב' });
    expect(fetchFn.mock.calls.some(([u]) => ITUNES_US.test(decodeURIComponent(String(u))))).toBe(false);
    expect(results[0]).toMatchObject({ title: 'ירושלים של זהב', lang: 'he' });
    expect(results.every((r) => r.lang === 'he' || r.lang === 'en')).toBe(true);
  });

  it('ranks by the title/artist fields when given', async () => {
    const fetchFn = mockFetch([
      { match: ITUNES_IL, body: fixture('itunes-hebrew-il.json') },
      { match: LRCLIB, body: '[]' },
    ]);
    const results = await createSearchService({ http: { fetchFn } })({ title: 'ירושלים של זהב', artist: 'Arik Einstein' });
    expect(results[0]).toMatchObject({ artist: 'Arik Einstein' });
  });

  it('answers identical queries from memory for 10 minutes', async () => {
    let now = 0;
    const fetchFn = mockFetch([{ match: ITUNES_US, body: fixture('itunes-yellow-us.json') }]);
    const search = createSearchService({ http: { fetchFn }, now: () => now });
    const first = await search({ query: 'Yellow Coldplay' });
    const calls = fetchFn.mock.calls.length;
    expect(await search({ query: ' yellow  coldplay ' })).toBe(first);
    expect(fetchFn.mock.calls.length).toBe(calls);
    now += 10 * 60_000 + 1;
    await search({ query: 'Yellow Coldplay' });
    expect(fetchFn.mock.calls.length).toBe(calls * 2);
  });

  it('survives failing providers but throws when all fail', async () => {
    const partial = mockFetch([
      { match: ITUNES_US, status: 503 },
      { match: ITUNES_IL, body: fixture('itunes-yellow-il.json') },
      { match: LRCLIB, status: 500 },
    ]);
    expect((await createSearchService({ http: { fetchFn: partial } })({ query: 'yellow coldplay' })).length).toBeGreaterThan(0);
    const down = mockFetch([{ match: /./, status: 503 }]);
    await expect(createSearchService({ http: { fetchFn: down } })({ query: 'yellow' })).rejects.toMatchObject({ kind: 'transient' });
  });

  it('picks store fronts by script and UI language', () => {
    expect(storeCountries('ירח', 'en')).toEqual(['IL']);
    expect(storeCountries('yellow', undefined)).toEqual(['US', 'IL']);
    expect(storeCountries('yellow', 'he')).toEqual(['IL', 'US']);
  });

  it('scores whole-title matches above partial ones, treats other-script artists as unknown, and penalizes covers', () => {
    const he = { query: 'ירח שלמה ארצי' };
    expect(matchScore({ title: 'ירח', artist: 'Shlomo Artzi' }, he)).toBeGreaterThan(matchScore({ title: 'ערב בלי ירח', artist: 'שלמה ארצי' }, he));
    const en = { query: 'yellow coldplay' };
    const original = matchScore({ title: 'Yellow', artist: 'Coldplay' }, en);
    for (const other of [
      { title: 'Yellow (Coldplay) [Fingerstyle]', artist: 'Daniel Padim' },
      { title: 'Yellow (Live)', artist: 'Coldplay' },
      { title: 'Coldplay', artist: 'Yellow (lyrics)' },
    ]) {
      expect(matchScore(other, en)).toBeLessThan(original);
    }
    expect(matchScore({ title: 'Yellow (Live)', artist: 'Coldplay' }, { query: 'yellow live coldplay' })).toBeGreaterThan(
      matchScore({ title: 'Yellow', artist: 'Coldplay' }, { query: 'yellow live coldplay' }) - 0.2,
    );
  });

  it('drops a transliterated listing of the same recording', () => {
    const song = (trackId: number, trackName: string) => ({ trackId, trackName, artistName: 'Shlomo Artzi', trackTimeMillis: 284_493 });
    const results = mergeResults([[song(1, 'ירח'), song(2, "Yarei'ach (ירח)")]], [], { query: 'ירח' });
    expect(results.map((r) => r.id)).toEqual(['itunes:1']);
  });

  it('drops LRCLIB uploads whose title is just the artist name again', () => {
    const track = (id: number, trackName: string, artistName: string) => ({ id, trackName, artistName, albumName: '', duration: 238, instrumental: false, syncedLyrics: '[00:01.00] x', plainLyrics: 'x' });
    const results = mergeResults([], [track(1, 'radiohead creep', 'radiohead  creep'), track(2, 'Creep', 'Radiohead')], { query: 'radiohead creep' });
    expect(results.map((r) => r.id)).toEqual(['lrclib:2']);
  });

  it('marks what the lyrics / chord sites have, ranks those songs first and adds chord-site-only songs', () => {
    const song = (trackId: number, trackName: string, artistName: string) => ({ trackId, trackName, artistName, trackTimeMillis: 240_000 });
    const lyrics = { id: 9, trackName: 'ירח', artistName: 'שלמה ארצי', albumName: '', duration: 240, instrumental: false, syncedLyrics: '[00:01.00] x', plainLyrics: 'x' };
    const results = mergeResults(
      [[song(1, 'ירח', 'Some Cover Band'), song(2, 'ירח', 'Shlomo Artzi')]],
      [lyrics],
      { query: 'ירח' },
      [
        {
          source: 'tab4u',
          hits: [
            { title: 'ירח', artist: 'שלמה ארצי', url: 'https://www.tab4u.com/tabs/songs/1.html' },
            { title: 'ירח', artist: 'עוזי חיטמן', url: 'https://www.tab4u.com/tabs/songs/2.html' },
            { title: 'שיר אחר לגמרי', artist: 'שלמה ארצי', url: 'https://www.tab4u.com/tabs/songs/3.html' },
          ],
        },
      ],
    );
    // "Shlomo Artzi" sounds like "שלמה ארצי": same song as the chord sheet and the LRCLIB lyrics.
    expect(results[0]).toMatchObject({ id: 'itunes:2', available: { chords: true, lyrics: 'synced' } });
    expect(results.find((r) => r.id === 'itunes:1')!.available).toEqual({});
    expect(results.at(-1)!.id).toBe('itunes:1');
    expect(results).toContainEqual(expect.objectContaining({ artist: 'עוזי חיטמן', source: 'tab4u', available: { chords: true } }));
    expect(results.map((r) => r.title)).not.toContain('שיר אחר לגמרי');
  });

  it('cleans artist prefixes and video tags from LRCLIB titles', () => {
    expect(cleanLrclibTitle('Coldplay - Yellow (Official Video)', 'Coldplay')).toBe('Yellow');
    expect(cleanLrclibTitle('Yellow (Live in Madrid 2011)', 'Coldplay')).toBe('Yellow (Live in Madrid 2011)');
    expect(cleanLrclibTitle('Hey - Jude', 'The Beatles')).toBe('Hey - Jude');
  });
});
