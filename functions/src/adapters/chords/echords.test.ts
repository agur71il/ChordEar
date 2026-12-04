import { describe, expect, it, vi } from 'vitest';
import { SourceError, type SongQuery } from '@chordear/core';
import { readFileSync } from 'node:fs';
import { createEchordsSource, pickBestSong, type EchordsSong } from './echords';
import search from './__fixtures__/echords-search-yellow.json';

// The song page fixture is hand-built (live pages are behind a Cloudflare challenge); see the file header.
const songHtml = readFileSync(new URL('./__fixtures__/echords-song-yellow.html', import.meta.url), 'utf8');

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

const yellow: SongQuery = { title: 'Yellow', artist: 'Coldplay', lang: 'en' };
const emptySearch = { songs: { hits: [], total: 0 } };

describe('e-chords adapter (contract)', () => {
  it('converts the chord <pre> of the best search hit to ChordPro', async () => {
    const fetchFn = mockFetch([
      { match: /\/api\/search\?q=Coldplay\+Yellow$/, body: search },
      { match: /\/chords\/coldplay\/yellow$/, body: songHtml },
    ]);
    const result = await createEchordsSource({ fetchFn }).fetch(yellow);

    expect(result).toMatchObject({
      url: 'https://www.e-chords.com/chords/coldplay/yellow',
      title: 'Yellow',
      artist: 'Coldplay',
      key: 'G',
      capo: 4,
    });
    expect(result!.chordPro.split('\n')).toEqual([
      '{c: Intro}',
      '[G] [D] [Cmaj7]',
      '',
      '{c: Verse}',
      '[G]Look at the stars',
      'Look how they shine for[D] you',
      'And everything you do[Cmaj7]',
      '',
      '{c: Chorus}',
      '[Cmaj7]Your sk[Em7]in, oh yeah, [D]your skin & bones',
    ]);
  });

  it('returns null when the search has no matching song', async () => {
    const fetchFn = mockFetch([{ match: /\/api\/search/, body: emptySearch }]);
    expect(await createEchordsSource({ fetchFn }).fetch(yellow)).toBeNull();
    const other = mockFetch([{ match: /\/api\/search/, body: search }]);
    expect(await createEchordsSource({ fetchFn: other }).fetch({ ...yellow, title: 'Bohemian Rhapsody' })).toBeNull();
    expect(other).toHaveBeenCalledTimes(1);
  });

  it('returns null when the song page is gone (404)', async () => {
    const fetchFn = mockFetch([{ match: /\/api\/search/, body: search }]);
    expect(await createEchordsSource({ fetchFn }).fetch(yellow)).toBeNull();
  });

  it.each([
    ['search JSON without songs', [{ match: /\/api\/search/, body: { results: [] } }]],
    [
      'song page without the chord <pre>',
      [
        { match: /\/api\/search/, body: search },
        { match: /\/chords\//, body: '<html><body><div class="new-layout">G D</div></body></html>' },
      ],
    ],
    [
      'chord <pre> without chord spans',
      [
        { match: /\/api\/search/, body: search },
        { match: /\/chords\//, body: '<div class="component-song-show-chord-content"><pre>lyrics only</pre></div>' },
      ],
    ],
  ] as const)('throws format-changed for %s', async (_name, routes) => {
    const fetchFn = mockFetch([...routes]);
    const error = await createEchordsSource({ fetchFn }).fetch(yellow).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('format-changed');
  });

  it.each([
    [[{ match: /./, status: 429 }], 'rate-limited'],
    // What the live site does today: Cloudflare challenge on the song page.
    [[{ match: /\/api\/search/, body: search }, { match: /\/chords\//, status: 403, body: '<title>Just a moment...</title>' }], 'rate-limited'],
    [[{ match: /./, status: 503 }], 'transient'],
    [[{ match: /./, throws: new TypeError('fetch failed') }], 'transient'],
  ] as const)('maps HTTP failures to SourceError %#', async (routes, kind) => {
    const fetchFn = mockFetch([...routes] as Route[]);
    const error = await createEchordsSource({ fetchFn }).fetch(yellow).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe(kind);
  });
});

describe('pickBestSong', () => {
  const song = (over: Partial<EchordsSong>): EchordsSong => ({
    ID_MUSICA: 1, TITULO: 'Yellow', ARTISTA: 'Coldplay', COD_TITULO: 'yellow', COD_ARTISTA: 'coldplay',
    QT_HITS: 100, INSTRUMENTOS: [{ SLUG: 'chords' }], ...over,
  });

  it('treats "(ver. N)" as the same title and prefers the most viewed version', () => {
    const best = pickBestSong([song({ ID_MUSICA: 1, QT_HITS: 10 }), song({ ID_MUSICA: 2, TITULO: 'Yellow (ver. 2)', QT_HITS: 900 })], yellow);
    expect(best?.ID_MUSICA).toBe(2);
  });

  it('ignores hits without guitar chords and prefers the matching artist', () => {
    const best = pickBestSong(
      [
        song({ ID_MUSICA: 1, INSTRUMENTOS: [{ SLUG: 'tabs' }], QT_HITS: 99_999 }),
        song({ ID_MUSICA: 2, ARTISTA: 'Misc Mashups', QT_HITS: 50_000 }),
        song({ ID_MUSICA: 3 }),
      ],
      yellow,
    );
    expect(best?.ID_MUSICA).toBe(3);
  });

  it('picks the original Yellow from the real search response', () => {
    expect(pickBestSong(search.songs.hits as EchordsSong[], yellow)?.ID_MUSICA).toBe(6578);
  });
});
