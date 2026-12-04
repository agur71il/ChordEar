import { describe, expect, it, vi } from 'vitest';
import { SourceError, type SongQuery } from '@chordear/core';
import { createLrclibSource, pickBest, type LrclibTrack } from './lrclib';
import synced from './__fixtures__/lrclib-get-synced.json';
import hebrewSearch from './__fixtures__/lrclib-search-hebrew.json';

type Route = { match: RegExp; status?: number; body?: unknown; throws?: Error };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response('not found', { status: 404 });
    if (route.throws) throw route.throws;
    const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body);
    return new Response(body, { status: route.status ?? 200 });
  });
}

const yellow: SongQuery = { title: 'Yellow', artist: 'Coldplay', durationMs: 267_000, lang: 'en' };
const hebrew: SongQuery = { title: 'שיר לדוגמה', artist: 'אמן לדוגמה', durationMs: 231_500, lang: 'he' };

describe('lrclib adapter (contract)', () => {
  it('returns synced lyrics from /get', async () => {
    const fetchFn = mockFetch([{ match: /\/api\/get\?/, body: synced }]);
    const result = await createLrclibSource({ fetchFn }).fetch(yellow);
    expect(result).toMatchObject({ synced: true, instrumental: false, durationMs: 267_000 });
    expect(result!.lines.slice(0, 2)).toEqual([
      { timeMs: 35_660, text: 'Look at the stars' },
      { timeMs: 38_460, text: 'Look how they shine for you' },
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0]![0])).toContain('duration=267');
  });

  it('falls back to search when /get is 404, picking by title and duration (Hebrew)', async () => {
    const fetchFn = mockFetch([{ match: /\/api\/search\?/, body: hebrewSearch }]);
    const result = await createLrclibSource({ fetchFn }).fetch(hebrew);
    expect(result).toMatchObject({ synced: false, durationMs: 231_000 });
    expect(result!.lines.map((l) => l.text)).toEqual(['שורה ראשונה', 'שורה שנייה', 'שורה שלישית']);
    expect(result!.lines.map((l) => l.timeMs)).toEqual([0, 77_000, 154_000]);
  });

  it('free-text query (no artist): searches with q only, skipping /get', async () => {
    const fetchFn = mockFetch([{ match: /\/api\/search\?q=Yellow/, body: [synced] }]);
    const result = await createLrclibSource({ fetchFn }).fetch({ title: 'Yellow', artist: '', lang: 'en' });
    expect(result).toMatchObject({ synced: true });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('returns null when nothing matches', async () => {
    const fetchFn = mockFetch([{ match: /\/api\/search\?/, body: [] }]);
    expect(await createLrclibSource({ fetchFn }).fetch(yellow)).toBeNull();
  });

  it('marks instrumental tracks', async () => {
    const fetchFn = mockFetch([
      { match: /\/api\/get\?/, body: { ...synced, instrumental: true, syncedLyrics: null, plainLyrics: null } },
      { match: /\/api\/search\?/, body: [] },
    ]);
    expect(await createLrclibSource({ fetchFn }).fetch(yellow)).toMatchObject({ instrumental: true, lines: [] });
  });

  it.each([
    [{ match: /./, status: 429 }, 'rate-limited'],
    [{ match: /./, status: 503 }, 'transient'],
    [{ match: /./, body: '<html>maintenance</html>' }, 'format-changed'],
    [{ match: /./, throws: new TypeError('fetch failed') }, 'transient'],
  ] as const)('maps failures to SourceError %#', async (route, kind) => {
    const fetchFn = mockFetch([route as Route]);
    const error = await createLrclibSource({ fetchFn }).fetch(yellow).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe(kind);
  });
});

describe('lrclib aliases', () => {
  const latinSynced = { ...synced, trackName: 'Yareach', artistName: 'Shlomo Artzi', duration: 231 };
  const he: SongQuery = { title: 'ירח', artist: 'שלמה ארצי', durationMs: 231_000, lang: 'he', aliases: [{ title: 'Yareach', artist: 'Shlomo Artzi' }] };

  it('tries the aliases when the primary names give no synced lyrics', async () => {
    const fetchFn = mockFetch([{ match: /artist_name=Shlomo\+Artzi/, body: latinSynced }]);
    const result = await createLrclibSource({ fetchFn }).fetch(he);
    expect(result).toMatchObject({ synced: true });
    expect(fetchFn.mock.calls.map((c) => decodeURIComponent(String(c[0])))).toEqual([
      expect.stringContaining('/get?artist_name=שלמה+ארצי'),
      expect.stringContaining('/search?track_name=ירח'),
      expect.stringContaining('/get?artist_name=Shlomo+Artzi'),
    ]);
  });

  it('prefers synced lyrics from an alias over plain lyrics from the primary names', async () => {
    const plain = { ...synced, trackName: 'ירח', artistName: 'שלמה ארצי', duration: 231, syncedLyrics: null, plainLyrics: 'א\nב' };
    const fetchFn = mockFetch([
      { match: /search\?track_name=ירח/, body: [plain] },
      { match: /artist_name=Shlomo\+Artzi/, body: latinSynced },
    ]);
    expect(await createLrclibSource({ fetchFn }).fetch(he)).toMatchObject({ synced: true });
  });

  it('keeps the primary plain lyrics when no alias has synced ones, and skips duplicate aliases', async () => {
    const plain = { ...synced, trackName: 'ירח', artistName: 'שלמה ארצי', duration: 231, syncedLyrics: null, plainLyrics: 'א\nב' };
    const fetchFn = mockFetch([{ match: /search\?track_name=ירח/, body: [plain] }]);
    const query = { ...he, aliases: [{ title: 'ירח', artist: 'שלמה ארצי' }, ...he.aliases!] };
    const result = await createLrclibSource({ fetchFn }).fetch(query);
    expect(result).toMatchObject({ synced: false, lines: [{ text: 'א' }, { text: 'ב' }] });
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('does not query aliases when the primary names give synced lyrics', async () => {
    const fetchFn = mockFetch([{ match: /\/api\/get\?/, body: synced }]);
    await createLrclibSource({ fetchFn }).fetch({ ...yellow, aliases: [{ title: 'Amarillo', artist: 'Coldplay' }] });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('pickBest', () => {
  const track = (over: Partial<LrclibTrack>): LrclibTrack => ({
    id: 1, trackName: 'Song', artistName: 'Artist', duration: 200,
    instrumental: false, plainLyrics: 'x', syncedLyrics: null, ...over,
  });

  it('prefers synced lyrics among equal titles', () => {
    const best = pickBest([track({ id: 1 }), track({ id: 2, syncedLyrics: '[00:01.00]x' })], {
      title: 'Song', artist: 'Artist', lang: 'en',
    });
    expect(best?.id).toBe(2);
  });

  it('rejects tracks outside the duration tolerance or with a different title', () => {
    const query: SongQuery = { title: 'Song', artist: 'Artist', durationMs: 200_000, lang: 'en' };
    expect(pickBest([track({ duration: 210 })], query)).toBeNull();
    expect(pickBest([track({ trackName: 'Completely different' })], query)).toBeNull();
  });
});
