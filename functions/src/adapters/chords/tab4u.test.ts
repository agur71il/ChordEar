import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseChordPro, SourceError, type SongQuery } from '@chordear/core';
import { createTab4uSource, parseSearchResults, pickBestHit, type Tab4uHit } from './tab4u';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');
const searchHtml = fixture('tab4u-search.html');
const songHtml = fixture('tab4u-song.html');

type Route = { match: RegExp; status?: number; body?: string };

function mockFetch(routes: Route[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response('not found', { status: 404 });
    return new Response(route.body ?? '', { status: route.status ?? 200 });
  });
}

const SEARCH = /tab4u\.com\/resultsSimple\?/;
const SONG = /tab4u\.com\/tabs\/songs\/4263_/;
const jerusalem: SongQuery = { title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' };

describe('tab4u adapter (contract)', () => {
  it('parses every search row, including ones with unbalanced markup', () => {
    const hits = parseSearchResults(searchHtml);
    expect(hits[0]).toEqual({
      url: 'https://www.tab4u.com/tabs/songs/4263_%D7%A0%D7%A2%D7%9E%D7%99_%D7%A9%D7%9E%D7%A8_-_%D7%99%D7%A8%D7%95%D7%A9%D7%9C%D7%99%D7%9D_%D7%A9%D7%9C_%D7%96%D7%94%D7%91.html',
      title: 'ירושלים של זהב',
      artist: 'נעמי שמר',
    });
    expect(hits[1]).toMatchObject({ title: 'ירושלים של זהב', artist: 'עפרה חזה' });
  });

  it('finds a Hebrew song and converts it to ChordPro with RTL-aware chord placement', async () => {
    const fetchFn = mockFetch([
      { match: SEARCH, body: searchHtml },
      { match: SONG, body: songHtml },
    ]);
    const result = await createTab4uSource({ fetchFn }).fetch(jerusalem);

    expect(result).toMatchObject({ title: 'ירושלים של זהב', artist: 'נעמי שמר' });
    expect(result!.url).toMatch(/^https:\/\/www\.tab4u\.com\/tabs\/songs\/4263_/);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const lines = result!.chordPro.split('\n');
    // Chord row "  Dm          A" is LTR + right-aligned above an RTL lyric row.
    expect(lines).toContain('ני[A]שא ברוח הער[Dm]ביים');
    expect(lines).toContain('א[A]ויר הרים צלול כ[Dm]יין  וריח אור[A]נים');
    // The rightmost chord of the row comes first in reading order.
    expect(lines).toContain('עם קול  [B9b]פ ע [E]מ ו [Am]נ י ם.');
    expect(lines).toContain('{c: מעבר}');
    expect(lines).toContain('[Fm] [Bb] [Eb] [Fm] [Bb] [Eb] [Ab] [Gm] [Cm] [G] [Cm] [Fm]');
    expect(lines).toContain('x2');
    expect(lines.some((l) => /x2121x/.test(l))).toBe(false);

    const song = parseChordPro(result!.chordPro);
    expect(song.meta).toMatchObject({ title: 'ירושלים של זהב', artist: 'נעמי שמר' });
    const chords = new Set(
      song.lines.flatMap((l) => (l.type === 'lyrics' ? l.segments.flatMap((s) => (s.chord ? [s.chord] : [])) : [])),
    );
    expect([...chords]).toEqual(expect.arrayContaining(['B9b', 'Bb', 'Eb', 'G7', 'Am']));
  });

  it('returns null when no search hit is similar enough (after trying title-only too)', async () => {
    const fetchFn = mockFetch([{ match: SEARCH, body: searchHtml }]);
    const result = await createTab4uSource({ fetchFn }).fetch({ title: 'שיר שבכלל לא קיים', artist: 'אף אחד', lang: 'he' });
    expect(result).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('returns null when the search page is missing', async () => {
    expect(await createTab4uSource({ fetchFn: mockFetch([]) }).fetch(jerusalem)).toBeNull();
  });

  it('throws format-changed when the song page lacks the chord tables', async () => {
    const fetchFn = mockFetch([
      { match: SEARCH, body: searchHtml },
      { match: SONG, body: '<html><body><div id="songContent">maintenance</div></body></html>' },
    ]);
    const error = await createTab4uSource({ fetchFn }).fetch(jerusalem).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('format-changed');
  });

  it('treats a search page that is not a results page (block / bot check) as rate limiting', async () => {
    const fetchFn = mockFetch([{ match: SEARCH, body: '<html><title>Just a moment...</title></html>' }]);
    const error = await createTab4uSource({ fetchFn }).fetch(jerusalem).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'rate-limited', message: expect.stringContaining('Just a moment') });
  });

  it('maps HTTP 429 to rate-limited', async () => {
    const fetchFn = mockFetch([{ match: /./, status: 429 }]);
    const error = await createTab4uSource({ fetchFn }).fetch(jerusalem).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).kind).toBe('rate-limited');
  });
});

describe('tab4u pickBestHit (artist check)', () => {
  const hit = (title: string, artist: string): Tab4uHit => ({ url: `https://www.tab4u.com/${title}`, title, artist });

  it('rejects a same-script hit whose title is similar but whose artist differs (coverage run: edge-new)', () => {
    const query: SongQuery = { title: 'עיר מדבר', artist: 'עדן בן זקן', lang: 'he' };
    expect(pickBestHit([hit('מדבר', 'מוש בן ארי')], query)).toBeNull();
    expect(pickBestHit([hit('מדבר', 'מוש בן ארי'), hit('עיר מדבר', 'עדן בן זקן')], query)?.title).toBe('עיר מדבר');
  });

  it('keeps partial artist names, cross-script artists and free-text queries', () => {
    expect(pickBestHit([hit('טודו בום', 'סטטיק')], { title: 'טודו בום', artist: 'סטטיק ובן אל תבורי', lang: 'he' })).not.toBeNull();
    expect(pickBestHit([hit('ממעמקים', 'הפרוייקט של עידן רייכל')], { title: 'ממעמקים', artist: 'עידן רייכל', lang: 'he' })).not.toBeNull();
    expect(pickBestHit([hit('Unicorn', 'נועה קירל')], { title: 'Unicorn', artist: 'Noa Kirel', lang: 'en' })).not.toBeNull();
    expect(pickBestHit([hit('מדבר', 'מוש בן ארי')], { title: 'עיר מדבר', artist: '', lang: 'he' })).not.toBeNull();
  });
});

describe('tab4u song page timeout', () => {
  it('waits for a slow song page (measured 9.7 s), longer than the default limit', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn(
        (_url: string | URL | Request) => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(songHtml)), 12_000)),
      );
      const page = createTab4uSource({ fetchFn }).fetchByUrl('https://www.tab4u.com/tabs/songs/1.html');
      await vi.advanceTimersByTimeAsync(12_000);
      await expect(page).resolves.toMatchObject({ url: 'https://www.tab4u.com/tabs/songs/1.html' });
    } finally {
      vi.useRealTimers();
    }
  });
});
