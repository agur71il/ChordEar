import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseChordPro, SourceError, type SongQuery } from '@chordear/core';
import { createUnichordSource, INDEX_TTL_MS, parseIndex, searchIndex } from './unichord';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');
const indexHtml = fixture('unichord-index.html');
const songHtml = fixture('unichord-song.html');

type Route = { match: RegExp; status?: number; body?: string };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response('not found', { status: 404 });
    return new Response(route.body ?? '', { status: route.status ?? 200 });
  });
}

const INDEX = /^https:\/\/unichord\.co\.il\/$/;
const SONG = /unichord\.co\.il\/shirim\/ירושלים-של-זהב-נעמי-שמר-שולי-נתן\/$/;
const jerusalem: SongQuery = { title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' };

describe('unichord adapter (contract)', () => {
  it('parses the catalog once per song, splitting "title – artist"', () => {
    const index = parseIndex(indexHtml);
    expect(index.filter((h) => h.title === 'שניים')).toEqual([
      expect.objectContaining({ title: 'שניים', artist: 'שלמה ארצי וריטה' }),
    ]);
    expect(index).toContainEqual(expect.objectContaining({ title: 'Banshee, The', artist: '' }));
    expect(index.some((h) => h.url.includes('/genre/'))).toBe(false);
  });

  it('searches the catalog locally by title or "artist title"', () => {
    const index = parseIndex(indexHtml);
    expect(searchIndex(index, 'ירושלים של זהב')[0]).toMatchObject({ title: 'ירושלים של זהב' });
    expect(searchIndex(index, 'שלמה ארצי שניים')[0]).toMatchObject({ title: 'שניים' });
    expect(searchIndex(index, 'שיר שלא קיים בכלל')).toEqual([]);
  });

  it('finds a song and builds ChordPro from the "normal" version, including chords inside a word', async () => {
    const fetchFn = mockFetch([
      { match: INDEX, body: indexHtml },
      { match: SONG, body: songHtml },
    ]);
    const result = await createUnichordSource({ fetchFn }).fetch(jerusalem);

    expect(result).toMatchObject({ title: 'ירושלים של זהב', artist: 'נעמי שמר, שולי נתן' });
    expect(result!.capo).toBeUndefined();
    const lines = result!.chordPro.split('\n');
    expect(lines.slice(2, 7)).toEqual([
      '[Am]אוויר הרים צלול [Dm]כיין',
      '[Dm6]וריח [A]אורנים',
      '[A7]נישא ברוח [Dm]הערביים',
      'עם קול [Am]פעמ[E]ונים [Am]',
      '',
    ]);
    // Only the first ("normal") version: the "easy" one is not appended.
    expect(lines.filter((l) => l === '[Am]אוויר הרים צלול [Dm]כיין')).toHaveLength(1);
    expect(parseChordPro(result!.chordPro).meta).toMatchObject({ title: 'ירושלים של זהב' });
  });

  it('loads the catalog once a day, not per song', async () => {
    let time = 0;
    const fetchFn = mockFetch([{ match: INDEX, body: indexHtml }]);
    const source = createUnichordSource({ fetchFn, now: () => time });
    await Promise.all([source.searchCandidates('שניים'), source.searchCandidates('אבא')]);
    await source.fetch({ title: 'שיר שלא קיים', artist: '', lang: 'he' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    time = INDEX_TTL_MS + 1;
    await source.searchCandidates('שניים');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('keeps using a stale catalog while the site is down', async () => {
    let time = 0;
    let down = false;
    const fetchFn = vi.fn(async () => (down ? new Response('', { status: 503 }) : new Response(indexHtml)));
    const source = createUnichordSource({ fetchFn, now: () => time });
    await source.searchCandidates('שניים');
    down = true;
    time = INDEX_TTL_MS + 1;
    expect(await source.searchCandidates('שניים')).toHaveLength(1);
    expect(await source.searchCandidates('שניים')).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('throws format-changed for a sheet-music-only page', async () => {
    const fetchFn = mockFetch([{ match: /./, body: '<div class="achord-song"><div class="tavim-notation"></div></div>' }]);
    const error = await createUnichordSource({ fetchFn }).fetchByUrl('https://unichord.co.il/shirim/morrisons/').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('format-changed');
  });
});
