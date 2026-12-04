import type { SongQuery } from '@chordear/core';
import { describe, expect, it, vi } from 'vitest';
import { createItunesAliasFinder, pickAliases } from './itunesAliases';

const query: SongQuery = { title: 'הפרח בגני', artist: 'זוהר ארגוב', durationMs: 240_000, lang: 'he' };

describe('pickAliases', () => {
  it('returns store names that differ from the query, deduplicated, at most two', () => {
    const aliases = pickAliases(
      [
        { trackName: 'הפרח בגני', artistName: 'זוהר ארגוב', trackTimeMillis: 240_500 },
        { trackName: 'הפרח בגני', artistName: 'Zohar Argov', trackTimeMillis: 241_000 },
        { trackName: 'הפרח בגני', artistName: 'Zohar Argov', trackTimeMillis: 239_000 },
        { trackName: 'Haperach Begani', artistName: 'Zohar Argov' },
        { trackName: 'Third', artistName: 'Zohar Argov' },
      ],
      query,
    );
    expect(aliases).toEqual([
      { title: 'הפרח בגני', artist: 'Zohar Argov' },
      { title: 'Haperach Begani', artist: 'Zohar Argov' },
    ]);
  });

  it('skips other songs: wrong duration or a dissimilar same-script title/artist', () => {
    expect(
      pickAliases(
        [
          { trackName: 'Haperach Begani', artistName: 'Zohar Argov', trackTimeMillis: 180_000 },
          { trackName: 'שיר אחר לגמרי', artistName: 'Zohar Argov' },
          { trackName: 'הפרח בגני', artistName: 'עומר אדם' },
          { trackName: 42, artistName: 'Zohar Argov' },
        ],
        query,
      ),
    ).toEqual([]);
  });
});

describe('createItunesAliasFinder', () => {
  it('searches the Israeli store for songs', async () => {
    const fetchFn = vi.fn(async (_input: string | URL | Request) => Response.json({ results: [{ trackName: 'Ani Veata', artistName: 'Arik Einstein' }] }));
    const aliases = await createItunesAliasFinder({ fetchFn })({ title: 'אני ואתה', artist: 'אריק איינשטיין', lang: 'he' });
    expect(aliases).toEqual([{ title: 'Ani Veata', artist: 'Arik Einstein' }]);
    const url = new URL(String(fetchFn.mock.calls[0]![0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({ term: 'אני ואתה אריק איינשטיין', entity: 'song', limit: '5', country: 'IL' });
  });

  it('returns no aliases when the store fails', async () => {
    const fetchFn = vi.fn(async () => new Response('busy', { status: 503 }));
    expect(await createItunesAliasFinder({ fetchFn })(query)).toEqual([]);
  });
});
