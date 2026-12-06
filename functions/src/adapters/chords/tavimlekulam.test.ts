import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseChordPro, SourceError, type SongQuery } from '@chordear/core';
import { createTavimlekulamSource, parseSearchResults } from './tavimlekulam';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');
const searchJson = fixture('tavim-search.json');
const songHtml = fixture('tavim-song.html');

type Route = { match: RegExp; status?: number; body?: string };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response('not found', { status: 404 });
    return new Response(route.body ?? '', { status: route.status ?? 200 });
  });
}

const SEARCH = /tavimlekulam\.co\.il\/wp-json\/wp\/v2\/chords\?search=/;
const SONG = /tavimlekulam\.co\.il\/אקורדים\/אביתר-בנאי\/לילה-כיום-יאיר\/$/;
const query: SongQuery = { title: 'לילה כיום יאיר', artist: 'אביתר בנאי', lang: 'he' };

describe('tavimlekulam adapter (contract)', () => {
  it('reads search hits from the WordPress REST API, with the artist taken from the link', () => {
    const hits = parseSearchResults(JSON.parse(searchJson));
    expect(hits.map(({ title, artist }) => ({ title, artist }))).toEqual([
      { title: 'לילה כיום יאיר', artist: 'אביתר בנאי' },
      { title: 'לילה – גרסה', artist: 'שלמה ארצי' },
    ]);
    expect(parseSearchResults({ code: 'rest_no_route' })).toEqual([]);
  });

  it('searches by title only and builds ChordPro with chords inside words and section labels', async () => {
    const fetchFn = mockFetch([
      { match: SEARCH, body: searchJson },
      { match: SONG, body: songHtml },
    ]);
    const result = await createTavimlekulamSource({ fetchFn }).fetch(query);

    expect(decodeURIComponent(String(fetchFn.mock.calls[0]![0]))).toContain('search=לילה כיום יאיר&');
    expect(result).toMatchObject({ title: 'לילה כיום יאיר', artist: 'אביתר בנאי' });
    const lines = result!.chordPro.split('\n');
    expect(lines.slice(2, 5)).toEqual(['{c: בית}', 'שו[Bbmaj7]ב אני נלחם, שוב אני נלח[Fmaj7]ם', 'מג[Am]נט מושך למ[Bbmaj7]טה']);
    expect(lines).toContain('לי[Bbmaj7]לה כיום י[Am]איר [Dm] [C] X3');
    // Grouped chords are separated, and a stanza break comes before each section label.
    expect(lines).toContain('[C] [Dm] [Am] [Bbmaj7]→ X2');
    expect(lines[lines.indexOf('{c: פזמון}') - 1]).toBe('');

    const song = parseChordPro(result!.chordPro);
    expect(song.meta).toMatchObject({ title: 'לילה כיום יאיר', artist: 'אביתר בנאי' });
  });

  it('returns null when no hit is by the requested artist', async () => {
    const fetchFn = mockFetch([{ match: SEARCH, body: searchJson }]);
    const result = await createTavimlekulamSource({ fetchFn }).fetch({ title: 'לילה כיום יאיר', artist: 'עומר אדם', lang: 'he' });
    expect(result).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('throws format-changed when the page has no chord sheet', async () => {
    const fetchFn = mockFetch([
      { match: SEARCH, body: searchJson },
      { match: SONG, body: '<html><body><h1>שגיאה</h1></body></html>' },
    ]);
    const error = await createTavimlekulamSource({ fetchFn }).fetch(query).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('format-changed');
  });
});
