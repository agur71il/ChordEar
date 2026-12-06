import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseChordPro, SourceError, type SongQuery } from '@chordear/core';
import { createTabs4AcousticSource, parseSearchResults } from './tabs4acoustic';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');
const searchHtml = fixture('t4a-search.html');
const songHtml = fixture('t4a-song.html');
const SONG_URL = 'https://www.tabs4acoustic.com/en/guitar-tabs/adele-tabs/hello-acoustic-tab-399.html';
const helloSearch = `<div id="page_content">Your search returned <span class="b">1 result(s)</span> :<br />
<p><a href="en/guitar-tabs/adele-tabs/hello-acoustic-tab-399.html">Hello</a><br /></p></div>`;

type Route = { match: RegExp; status?: number; body?: string };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const route = routes.find((r) => r.match.test(String(input)));
    if (!route) return new Response('not found', { status: 404 });
    return new Response(route.body ?? '', { status: route.status ?? 200 });
  });
}

const SEARCH = /tabs4acoustic\.com\/en\/search\.html\?FindMe=/;
const SONG = /hello-acoustic-tab-399\.html$/;
const hello: SongQuery = { title: 'Hello', artist: 'Adele', lang: 'en' };

describe('tabs4acoustic adapter (contract)', () => {
  it('reads only the quick-search results, with the artist from the link', () => {
    expect(parseSearchResults(searchHtml)).toEqual([
      { url: 'https://www.tabs4acoustic.com/en/guitar-tabs/oasis-tabs/wonderwall-acoustic-tab-200.html', title: 'Wonderwall', artist: 'oasis' },
    ]);
  });

  it('searches by title and builds ChordPro from the chords-over-lyrics sheet', async () => {
    const fetchFn = mockFetch([
      { match: SEARCH, body: helloSearch },
      { match: SONG, body: songHtml },
    ]);
    const result = await createTabs4AcousticSource({ fetchFn }).fetch(hello);

    expect(String(fetchFn.mock.calls[0]![0])).toBe('https://www.tabs4acoustic.com/en/search.html?FindMe=Hello');
    expect(result).toMatchObject({ title: 'Hello', artist: 'Adele', capo: 1, url: SONG_URL });
    const lines = result!.chordPro.split('\n');
    // "Intro: [Em][G]…" (chords in brackets) and section labels such as "1st verse:" / "Pre-chorus:".
    expect(lines.slice(2, 4)).toEqual(['{c: Intro}', '[Em] [G] [D] [C]']);
    expect(lines).toContain('{c: 1st verse}');
    expect(lines).toContain('{c: Pre-chorus}');
    expect(lines).toContain('I was [Em]wondering [G]if after all these [D]years you\'d like [C]to meet');
    expect(parseChordPro(result!.chordPro).meta).toMatchObject({ title: 'Hello', artist: 'Adele' });
  });

  it('returns null when no hit is by the requested artist', async () => {
    const fetchFn = mockFetch([{ match: SEARCH, body: helloSearch }]);
    expect(await createTabs4AcousticSource({ fetchFn }).fetch({ ...hello, artist: 'Lionel Richie' })).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('throws format-changed when the page has no sheet', async () => {
    const fetchFn = mockFetch([{ match: /./, body: '<html><title>Hello Guitar Tab, Adele</title></html>' }]);
    const error = await createTabs4AcousticSource({ fetchFn }).fetchByUrl(SONG_URL).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('format-changed');
  });
});
