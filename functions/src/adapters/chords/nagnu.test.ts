import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseChordPro, SourceError, type SongQuery } from '@chordear/core';
import { contentToChordPro, createNagnuSource, parseSearchResults, pickBestHit, type NagnuHit } from './nagnu';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');
const searchHtml = fixture('nagnu-search.html');
const songHtml = fixture('nagnu-song.html');

type Route = { match: RegExp; status?: number; body?: string };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response('not found', { status: 404 });
    return new Response(route.body ?? '', { status: route.status ?? 200 });
  });
}

const SEARCH = /nagnu\.co\.il\/חיפוש\//;
const SONG = /nagnu\.co\.il\/אומנים\/נעמי_שמר\/ירושלים_של_זהב\/אקורדים$/;
const jerusalem: SongQuery = { title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' };

describe('nagnu adapter (contract)', () => {
  it('parses song links from the search page', () => {
    const hits = parseSearchResults(searchHtml);
    expect(hits[0]).toEqual({
      url: 'https://www.nagnu.co.il/%D7%90%D7%95%D7%9E%D7%A0%D7%99%D7%9D/%D7%A0%D7%A2%D7%9E%D7%99_%D7%A9%D7%9E%D7%A8/%D7%99%D7%A8%D7%95%D7%A9%D7%9C%D7%99%D7%9D_%D7%A9%D7%9C_%D7%96%D7%94%D7%91/%D7%90%D7%A7%D7%95%D7%A8%D7%93%D7%99%D7%9D',
      artist: 'נעמי שמר',
      title: 'ירושלים של זהב',
    });
    expect(hits.some((h) => h.title === 'ירושלים של ברזל' && h.artist === 'מאיר אריאל')).toBe(true);
  });

  it('finds a Hebrew song and builds ChordPro from the structured words', async () => {
    const fetchFn = mockFetch([
      { match: SEARCH, body: searchHtml },
      { match: SONG, body: songHtml },
    ]);
    const result = await createNagnuSource({ fetchFn }).fetch(jerusalem);

    expect(result).toMatchObject({ title: 'ירושלים של זהב', artist: 'נעמי שמר' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(decodeURIComponent(String(fetchFn.mock.calls[0]![0]))).toBe(
      'https://www.nagnu.co.il/חיפוש/ירושלים_של_זהב_נעמי_שמר',
    );

    const lines = result!.chordPro.split('\n');
    expect(lines).toContain('[Am]אוויר הרים צלול כ[Dm]יין');
    expect(lines).toContain('[Dm6]וריח אורנ[A]ים');
    expect(lines).toContain('נישא ב[A7]רוח הער[Dm]ביים');
    // Chord after the last word of the line, and words resolved through Qwik back-references.
    expect(lines).toContain('הלא ל[F]כל שי[Em]רייך א[Am]ני כי[E7]נור [Am]');
    expect(lines).toContain('[Dm]ירושלים [G7]של זה[C]ב ושל נח[G7]ושת ושל א[C]ור');
    // Stanza breaks become empty lines.
    expect(lines[lines.indexOf('[A]ובתרדמת [A7]אילן וא[Dm]בן') - 1]).toBe('');

    const song = parseChordPro(result!.chordPro);
    expect(song.meta).toMatchObject({ title: 'ירושלים של זהב', artist: 'נעמי שמר' });
    expect(song.lines.filter((l) => l.type === 'lyrics')).toHaveLength(12);
  });

  it('renders instrumental rows as chord-only lines', () => {
    const lines = contentToChordPro({
      b: [
        { k: 'ins', i: 0, c: ['Ebm', 'Bbm', 'F#'] },
        { k: 'ly', i: 1, w: 'חלק', c: ['Ebm'], p: [0], s: 'X' },
        { k: 'ly', i: 1, w: 'מהזמן' },
      ],
    });
    expect(lines).toEqual(['[Ebm] [Bbm] [F#]', '', '[Ebm]חלק מהזמן']);
  });

  it('returns null when no search hit is similar enough', async () => {
    const fetchFn = mockFetch([{ match: SEARCH, body: searchHtml }]);
    const result = await createNagnuSource({ fetchFn }).fetch({ title: 'שיר שבכלל לא קיים', artist: 'אף אחד', lang: 'he' });
    expect(result).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('throws format-changed when the song page has no chord content', async () => {
    const fetchFn = mockFetch([
      { match: SEARCH, body: searchHtml },
      { match: SONG, body: '<html><body><section data-id="Content">loading…</section></body></html>' },
    ]);
    const error = await createNagnuSource({ fetchFn }).fetch(jerusalem).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('format-changed');
  });

  it('maps HTTP 429 to rate-limited', async () => {
    const fetchFn = mockFetch([{ match: /./, status: 429 }]);
    const error = await createNagnuSource({ fetchFn }).fetch(jerusalem).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('rate-limited');
  });
});

describe('nagnu pickBestHit (artist check)', () => {
  const hit = (title: string, artist: string): NagnuHit => ({ url: `https://www.nagnu.co.il/${title}`, title, artist });

  it('rejects a same-script hit whose title is similar but whose artist differs (coverage run: he-11)', () => {
    const query: SongQuery = { title: 'שביל הבריחה', artist: 'ריטה', lang: 'he' };
    expect(pickBestHit([hit('בשביל אל הבריכות', 'חוה אלברשטיין')], query)).toBeNull();
  });

  it('keeps the right song when the artist matches or is written in another script', () => {
    expect(pickBestHit([hit('ממעמקים', 'הפרויקט של עידן רייכל')], { title: 'ממעמקים', artist: 'עידן רייכל', lang: 'he' })).not.toBeNull();
    expect(pickBestHit([hit('שביל הבריחה', 'ריטה')], { title: 'שביל הבריחה', artist: 'Rita', lang: 'he' })).not.toBeNull();
  });
});
