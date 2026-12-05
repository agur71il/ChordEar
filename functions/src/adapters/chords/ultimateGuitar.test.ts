import { describe, expect, it, vi } from 'vitest';
import { SourceError, type SongQuery } from '@chordear/core';
import { readFileSync } from 'node:fs';
import { createUltimateGuitarSource, pickBestVersion, type UgSearchResult } from './ultimateGuitar';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');
const searchHtml = fixture('ug-search-yellow.html');
const tabHtml = fixture('ug-tab-yellow.html');

type Route = { match: RegExp; status?: number; body?: string; throws?: Error };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response('not found', { status: 404 });
    if (route.throws) throw route.throws;
    return new Response(route.body ?? '', { status: route.status ?? 200 });
  });
}

const yellow: SongQuery = { title: 'Yellow', artist: 'Coldplay', lang: 'en' };
const jsStore = (data: unknown) =>
  `<div class="js-store" data-content="${JSON.stringify({ store: { page: { data } } }).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div>`;

describe('ultimate-guitar adapter (contract)', () => {
  it('converts the best-rated Chords version to ChordPro', async () => {
    const fetchFn = mockFetch([
      { match: /search\.php\?/, body: searchHtml },
      { match: /yellow-chords-114080$/, body: tabHtml },
    ]);
    const result = await createUltimateGuitarSource({ fetchFn }).fetch(yellow);

    expect(result).toMatchObject({
      url: 'https://tabs.ultimate-guitar.com/tab/coldplay/yellow-chords-114080',
      title: 'Yellow',
      artist: 'Coldplay',
      key: 'G',
      capo: 4,
    });
    const lines = result!.chordPro.split('\n');
    expect(lines.slice(0, 3)).toEqual(['{c: Intro}', '[G] [G]', '[G] [D] [C] [G]']);
    expect(lines.slice(4, 7)).toEqual(['{c: Verse 1}', '[G]Look at the stars', 'Look how they shine for[D] you']);
    expect(lines).toContain('{c: Chorus 1}');
    expect(lines).toContain('And it was all yellow [G]   [Gsus4]');
    expect(lines).toContain('[Cmaj7]Your sk[Em7]in, oh yeah, [D]your skin and bones');
    expect(lines).toContain('Yeah, they were all yellow');
    expect(result!.chordPro).not.toMatch(/\[\/?(ch|tab)\]/);
    expect(String(fetchFn.mock.calls[0]![0])).toContain('search_type=title');
  });

  it('drops chord-diagram legends and tab staves, keeps "[Intro] chords" labels as comments', async () => {
    const content = 'Em7     0-2-2-0-3-3\r\nG       320033\r\n\r\n[Intro] [ch]Em7[/ch] [ch]G[/ch]\r\n[tab]e|---3---|\r\nB|---0---|[/tab]\r\n[ch]Em7[/ch]\r\nToday';
    const fetchFn = mockFetch([
      { match: /search\.php/, body: searchHtml },
      { match: /yellow-chords/, body: jsStore({ tab_view: { wiki_tab: { content } } }) },
    ]);
    const result = await createUltimateGuitarSource({ fetchFn }).fetch(yellow);
    expect(result!.chordPro).toBe('{c: Intro}\n[Em7] [G]\n[Em7]Today');
    expect(result).not.toHaveProperty('capo');
  });

  it('returns null when the search page is a 404 (UG answers "not found" this way)', async () => {
    const fetchFn = mockFetch([]);
    expect(await createUltimateGuitarSource({ fetchFn }).fetch(yellow)).toBeNull();
  });

  it('returns null when no Chords result matches the title', async () => {
    const fetchFn = mockFetch([{ match: /search\.php\?/, body: searchHtml }]);
    const query: SongQuery = { title: 'Completely different', artist: 'Coldplay', lang: 'en' };
    expect(await createUltimateGuitarSource({ fetchFn }).fetch(query)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['search page without js-store', [{ match: /search\.php/, body: '<html><body>new layout</body></html>' }]],
    ['search data without results', [{ match: /search\.php/, body: jsStore({ songs: [] }) }]],
    [
      'tab page without wiki_tab content',
      [
        { match: /search\.php/, body: searchHtml },
        { match: /yellow-chords/, body: jsStore({ tab_view: { meta: {} } }) },
      ],
    ],
  ] as const)('throws format-changed for %s', async (_name, routes) => {
    const fetchFn = mockFetch([...routes]);
    const error = await createUltimateGuitarSource({ fetchFn }).fetch(yellow).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('format-changed');
  });

  it.each([
    [{ match: /./, status: 429 }, 'rate-limited'],
    [{ match: /./, status: 503 }, 'transient'],
    [{ match: /./, throws: new TypeError('fetch failed') }, 'transient'],
  ] as const)('maps HTTP failures to SourceError %#', async (route, kind) => {
    const fetchFn = mockFetch([route as Route]);
    const error = await createUltimateGuitarSource({ fetchFn }).fetch(yellow).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe(kind);
  });
});

describe('pickBestVersion', () => {
  const version = (over: Partial<UgSearchResult>): UgSearchResult => ({
    song_name: 'Yellow', artist_name: 'Coldplay', type: 'Chords', rating: 4.5, votes: 100, tab_url: 'u', ...over,
  });

  it('weighs rating by log(votes): many good votes beat a few perfect ones', () => {
    const best = pickBestVersion(
      [version({ tab_url: 'few', rating: 5, votes: 3 }), version({ tab_url: 'many', rating: 4.6, votes: 5000 })],
      yellow,
    );
    expect(best?.tab_url).toBe('many');
  });

  it('only considers Chords and prefers the closer title/artist over popularity', () => {
    const best = pickBestVersion(
      [
        version({ tab_url: 'tabs', type: 'Tabs', votes: 99_999 }),
        version({ tab_url: 'official', type: undefined, votes: 99_999 }),
        version({ tab_url: 'cover', artist_name: 'Some Cover Band', votes: 50_000 }),
        version({ tab_url: 'match', votes: 10 }),
      ],
      yellow,
    );
    expect(best?.tab_url).toBe('match');
  });

  it('rejects results whose title is not similar enough', () => {
    expect(pickBestVersion([version({ song_name: 'Viva La Vida' })], yellow)).toBeNull();
  });

  it('rejects mashups even when the artist is unknown', () => {
    const best = pickBestVersion(
      [version({ tab_url: 'mashup', song_name: 'Vampire - Yellow', artist_name: 'Misc Mashups', votes: 9_999 }), version({ tab_url: 'song', votes: 5 })],
      { ...yellow, artist: '' },
    );
    expect(best?.tab_url).toBe('song');
  });

  it('rejects a similar title by another same-script artist, but keeps "Misc" compilation listings', () => {
    expect(pickBestVersion([version({ artist_name: 'Ed Sheeran' })], yellow)).toBeNull();
    const shallow = { title: 'Shallow', artist: 'Lady Gaga', lang: 'en' } as const;
    const listed = version({ song_name: 'A Star Is Born - Shallow', artist_name: 'Misc Soundtrack' });
    expect(pickBestVersion([listed], shallow)).toBe(listed);
  });
});
