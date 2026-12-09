import type { Source, SongQuery as SourceQuery } from '@chordear/core';
import { orderSources, SourceRouter } from '@chordear/core';
import { describe, expect, it, vi } from 'vitest';
import { encodeChordsId } from './adapters/chords/chordsId';
import type { ChordsResult, ChordsSource } from './adapters/chords/types';
import type { LyricsResult } from './adapters/lyrics/lrclib';
import { MemoryCache, songCacheKey } from './cache';
import { createDefaultChordSources, getSong, withBestChords, type SongData, type SongServiceDeps } from './songService';

describe('default chord source order', () => {
  const ids = (lang: 'he' | 'en') => orderSources(createDefaultChordSources(), lang).map((s) => s.id);

  it('tries Ultimate Guitar first for English, then Tab4U', () => {
    expect(ids('en')).toEqual(['ultimate-guitar', 'tab4u', 'tabs4acoustic', 'e-chords', 'tavimlekulam', 'unichord', 'nagnu']);
  });

  it('tries Tab4U, Tavim Lekulam, Unichord then Nagnu for Hebrew', () => {
    expect(ids('he').slice(0, 4)).toEqual(['tab4u', 'tavimlekulam', 'unichord', 'nagnu']);
  });
});

const LYRICS: LyricsResult = {
  synced: true,
  instrumental: false,
  durationMs: 266_000,
  lines: [
    { timeMs: 1000, text: 'Look at the stars' },
    { timeMs: 5000, text: 'Something unrelated' },
  ],
};
const CHORDS: ChordsResult = { chordPro: '{c: Verse}\n[B]Look at the [F#]stars\n\n[E]Yeah', url: 'https://x/1' };

function source<T>(id: string, langs: ('he' | 'en')[], value: T | null) {
  return { id, langs, fetch: vi.fn(async () => value) } satisfies Source<T>;
}

function deps(lyrics: LyricsResult | null, chords: ChordsResult | null, extra: Partial<SongServiceDeps> = {}) {
  const lrclib = source('lrclib', ['en', 'he'], lyrics);
  const tab4u = source('tab4u', ['he', 'en'], chords);
  const ug = source('ultimate-guitar', ['en'], chords);
  return {
    lrclib,
    tab4u,
    ug,
    deps: { lyrics: new SourceRouter([lrclib]), chords: new SourceRouter([tab4u, ug]), ...extra } as SongServiceDeps,
  };
}

const query = { title: 'Yellow', artist: 'Coldplay' };

describe('getSong', () => {
  it('aligns chords to synced lyrics', async () => {
    const song = await getSong(query, deps(LYRICS, CHORDS).deps);
    expect(song).toMatchObject({
      title: 'Yellow',
      artist: 'Coldplay',
      lang: 'en',
      synced: true,
      durationMs: 266_000,
      sources: { lyrics: 'lrclib', chords: 'tab4u' },
    });
    expect(song!.lines[0]).toMatchObject({ timeMs: 1000, matched: true, segments: [{ chord: 'B', text: 'Look at the ' }, { chord: 'F#', text: 'stars' }] });
    expect(song!.lines[1]).toMatchObject({ timeMs: 5000, matched: false, segments: [{ text: 'Something unrelated' }] });
    expect(song).not.toHaveProperty('capo');
    expect(song).not.toHaveProperty('key');
  });

  it("passes the chord sheet's capo and key on to the client", async () => {
    const song = await getSong(query, deps(LYRICS, { ...CHORDS, capo: 2, key: 'B' }).deps);
    expect(song).toMatchObject({ capo: 2, key: 'B' });
  });

  it('says which main chord site did not answer when no chords were found', async () => {
    const { SourceError } = await import('@chordear/core');
    const down = { id: 'tab4u', langs: ['he' as const], fetch: vi.fn(async () => Promise.reject(new SourceError('transient', 'tab4u: timed out'))) };
    const blocked = { id: 'nagnu', langs: ['he' as const], fetch: vi.fn(async () => Promise.reject(new SourceError('rate-limited', 'nagnu: 403'))) };
    const { deps: d } = deps(LYRICS, null);
    const song = await getSong(query, { ...d, chords: new SourceRouter([down, blocked]) });
    expect(song!.sources).toEqual({ lyrics: 'lrclib', unavailable: ['tab4u'] });
  });

  it('lyrics only: asks no chord site, reports nothing missing, but still serves a cached complete song', async () => {
    const onIncomplete = vi.fn()
    const cache = new MemoryCache<SongData>()
    const { deps: d, tab4u, ug } = deps(LYRICS, CHORDS, { onIncomplete, cache })
    const quick = await getSong({ ...query, lyricsOnly: true }, d)
    expect(quick!.sources).toEqual({ lyrics: 'lrclib' })
    expect(tab4u.fetch).not.toHaveBeenCalled()
    expect(ug.fetch).not.toHaveBeenCalled()
    expect(onIncomplete).not.toHaveBeenCalled()
    expect(cache.entries.size).toBe(0)

    await getSong(query, d)
    expect(cache.entries.size).toBe(1)
    expect((await getSong({ ...query, lyricsOnly: true }, d))!.sources).toMatchObject({ lyrics: 'lrclib', chords: 'tab4u' })
  })

  it('returns plain lyric segments when no chords are found', async () => {
    const onIncomplete = vi.fn();
    const song = await getSong({ ...query, durationMs: 200_000 }, deps(LYRICS, null, { onIncomplete }).deps);
    expect(song!.sources).toEqual({ lyrics: 'lrclib' });
    expect(song!.durationMs).toBe(200_000);
    expect(song!.lines.map((l) => l.segments)).toEqual([[{ text: 'Look at the stars' }], [{ text: 'Something unrelated' }]]);
    expect(song!.lines.every((l) => !l.matched)).toBe(true);
    expect(onIncomplete).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Yellow',
        chords: [
          { sourceId: 'tab4u', outcome: 'not-found' },
          { sourceId: 'ultimate-guitar', outcome: 'not-found' },
        ],
      }),
    );
  });

  it('spreads chord sheet lines over the duration when there are no lyrics', async () => {
    const song = await getSong({ ...query, durationMs: 10_000 }, deps(null, CHORDS).deps);
    expect(song).toMatchObject({ synced: false, durationMs: 10_000, sources: { chords: 'tab4u' } });
    expect(song!.lines.map((l) => [l.timeMs, l.text])).toEqual([[0, 'Look at the stars'], [5000, 'Yeah']]);
    expect(song!.lines[1]!.segments).toEqual([{ chord: 'E', text: 'Yeah' }]);
  });

  it('uses 4 s per line when the duration is unknown', async () => {
    const song = await getSong(query, deps(null, CHORDS).deps);
    expect(song!.lines.map((l) => l.timeMs)).toEqual([0, 4000]);
    expect(song!.durationMs).toBeUndefined();
  });

  it('treats empty (instrumental) lyrics as missing', async () => {
    const instrumental: LyricsResult = { synced: false, instrumental: true, lines: [], durationMs: 1000 };
    expect(await getSong(query, deps(instrumental, null).deps)).toBeNull();
  });

  it('returns null when neither lyrics nor chords are found', async () => {
    expect(await getSong(query, deps(null, null).deps)).toBeNull();
  });

  it('fetches lyrics and chords in parallel', async () => {
    let releaseLyrics!: (v: LyricsResult) => void;
    const lyricsSource = { id: 'lrclib', langs: ['en'] as const, fetch: () => new Promise<LyricsResult>((r) => (releaseLyrics = r)) };
    const chordsFetch = vi.fn(async () => CHORDS);
    const pending = getSong(query, {
      lyrics: new SourceRouter([lyricsSource]),
      chords: new SourceRouter([{ id: 'tab4u', langs: ['en'], fetch: chordsFetch }]),
    });
    await vi.waitFor(() => expect(chordsFetch).toHaveBeenCalled());
    releaseLyrics(LYRICS);
    expect((await pending)!.sources).toEqual({ lyrics: 'lrclib', chords: 'tab4u', chordsUrl: 'https://x/1' });
  });

  it('forces a single chords source', async () => {
    const { deps: d, tab4u, ug } = deps(LYRICS, CHORDS);
    const song = await getSong({ ...query, chordsSource: 'ultimate-guitar' }, d);
    expect(song!.sources.chords).toBe('ultimate-guitar');
    expect(tab4u.fetch).not.toHaveBeenCalled();
    expect(ug.fetch).toHaveBeenCalled();
  });

  it('detects Hebrew and passes the language to the sources', async () => {
    const { deps: d, lrclib } = deps(LYRICS, CHORDS);
    const song = await getSong({ title: 'שיר', artist: 'אמן' }, d);
    expect(song!.lang).toBe('he');
    expect(lrclib.fetch).toHaveBeenCalledWith(expect.objectContaining({ lang: 'he', title: 'שיר', artist: 'אמן' }));
  });

  it('searches chord sites by the plain title and retries lyrics with it', async () => {
    const { deps: d, tab4u, lrclib } = deps(null, CHORDS);
    const title = 'More Than A Woman (From "Saturday Night Fever" Soundtrack)';
    const song = await getSong({ title, artist: 'Bee Gees feat. Someone' }, d);
    expect(tab4u.fetch).toHaveBeenCalledWith(expect.objectContaining({ title: 'More Than A Woman', artist: 'Bee Gees' }));
    expect(lrclib.fetch).toHaveBeenCalledWith(expect.objectContaining({ title }));
    expect(lrclib.fetch).toHaveBeenCalledWith(expect.objectContaining({ title: 'More Than A Woman', artist: 'Bee Gees' }));
    // The song keeps the title it was recognized with.
    expect(song!.title).toBe(title);
  });

  it('serves cache hits without calling sources and caches successes only', async () => {
    const cache = new MemoryCache();
    const first = deps(LYRICS, CHORDS, { cache });
    const song = await getSong(query, first.deps);
    expect(cache.entries.get(songCacheKey(query))).toEqual(song);

    const second = deps(null, null, { cache });
    expect(await getSong({ title: ' YELLOW!', artist: 'coldplay' }, second.deps)).toEqual(song);
    expect(second.lrclib.fetch).not.toHaveBeenCalled();
    expect(second.tab4u.fetch).not.toHaveBeenCalled();

    expect(await getSong({ title: 'Nope', artist: 'X' }, second.deps)).toBeNull();
    expect(cache.entries.size).toBe(1);
  });

  it('does not cache, and refreshes, songs that are missing lyrics or chords', async () => {
    const cache = new MemoryCache();
    const partial = await getSong(query, deps(LYRICS, null, { cache }).deps);
    expect(partial!.sources.chords).toBeUndefined();
    expect(cache.entries.size).toBe(0);

    // An incomplete entry left over from before is looked up again.
    cache.entries.set(songCacheKey(query), partial!);
    const fresh = deps(LYRICS, CHORDS, { cache });
    const song = await getSong(query, fresh.deps);
    expect(song!.sources.chords).toBeDefined();
    expect(fresh.tab4u.fetch).toHaveBeenCalled();
    expect(cache.entries.get(songCacheKey(query))).toEqual(song);
  });

  it('keeps working when the cache fails', async () => {
    const onCacheError = vi.fn();
    const cache = { get: vi.fn(async () => Promise.reject(new Error('down'))), set: vi.fn(async () => Promise.reject(new Error('down'))) };
    const song = await getSong(query, deps(LYRICS, CHORDS, { cache, onCacheError }).deps);
    expect(song).not.toBeNull();
    expect(onCacheError).toHaveBeenCalledTimes(2);
  });

  it('free-text search: passes the text as title and retries lyrics with the names the chord site resolved', async () => {
    const lrclib = {
      id: 'lrclib',
      langs: ['en'] as const,
      fetch: vi.fn(async (q: { artist: string }) => (q.artist ? LYRICS : null)),
    };
    const tab4u = source('tab4u', ['en'], { ...CHORDS, title: 'Yellow', artist: 'Coldplay' });
    const song = await getSong({ title: 'coldplay yellow', artist: '' }, { lyrics: new SourceRouter([lrclib]), chords: new SourceRouter([tab4u]) });
    expect(tab4u.fetch).toHaveBeenCalledWith(expect.objectContaining({ title: 'coldplay yellow', artist: '' }));
    expect(lrclib.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Yellow', artist: 'Coldplay' }));
    expect(song).toMatchObject({ title: 'Yellow', artist: 'Coldplay', synced: true, sources: { lyrics: 'lrclib', chords: 'tab4u' } });
  });

  describe('alternate names (Hebrew ↔ Latin)', () => {
    const PLAIN: LyricsResult = { ...LYRICS, synced: false };
    const hebrewQuery = { title: 'ירח', artist: 'שלמה ארצי' };

    function lyricsBy(byArtist: Record<string, LyricsResult>) {
      return { id: 'lrclib', langs: ['en', 'he'] as const, fetch: vi.fn(async (q: SourceQuery) => byArtist[q.artist] ?? null) };
    }

    it('retries lyrics with the chord site names when they are in another script', async () => {
      const lrclib = lyricsBy({ 'נועה קירל': LYRICS });
      const tab4u = source('tab4u', ['en'], { ...CHORDS, title: 'Unicorn', artist: 'נועה קירל' });
      const findAliases = vi.fn(async () => []);
      const song = await getSong(
        { title: 'Unicorn', artist: 'Noa Kirel' },
        { lyrics: new SourceRouter([lrclib]), chords: new SourceRouter([tab4u]), findAliases },
      );
      expect(lrclib.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Unicorn', artist: 'נועה קירל' }));
      // The sheet's Hebrew artist name sounds like the transliterated one, so it is shown instead.
      expect(song).toMatchObject({ title: 'Unicorn', artist: 'נועה קירל', synced: true, sources: { lyrics: 'lrclib' } });
      expect(findAliases).not.toHaveBeenCalled();
    });

    it('looks up aliases for a Hebrew song without synced lyrics and prefers synced over plain', async () => {
      const lrclib = lyricsBy({ 'שלמה ארצי': PLAIN, 'Shlomo Artzi': LYRICS });
      const findAliases = vi.fn(async () => [
        { title: 'Yareach', artist: 'Shlomo Artzi' },
        { title: 'Yareah', artist: 'Shlomo Artzi' },
      ]);
      const song = await getSong(hebrewQuery, { lyrics: new SourceRouter([lrclib]), chords: new SourceRouter([]), findAliases });
      expect(findAliases).toHaveBeenCalledWith(expect.objectContaining({ ...hebrewQuery, lang: 'he' }));
      expect(lrclib.fetch).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: 'Yareach', artist: 'Shlomo Artzi', aliases: [{ title: 'Yareah', artist: 'Shlomo Artzi' }] }),
      );
      expect(song).toMatchObject({ title: 'ירח', artist: 'שלמה ארצי', synced: true });
    });

    it('keeps the plain lyrics when the aliases find nothing better, and survives a failing alias lookup', async () => {
      const lrclib = lyricsBy({ 'שלמה ארצי': PLAIN });
      const found = vi.fn(async () => [{ title: 'Yareach', artist: 'Shlomo Artzi' }]);
      const song = await getSong(hebrewQuery, { lyrics: new SourceRouter([lrclib]), chords: new SourceRouter([]), findAliases: found });
      expect(song).toMatchObject({ synced: false, sources: { lyrics: 'lrclib' } });

      const failing = vi.fn(async () => Promise.reject(new Error('down')));
      const again = await getSong(hebrewQuery, { lyrics: new SourceRouter([lrclib]), chords: new SourceRouter([]), findAliases: failing });
      expect(again).toMatchObject({ synced: false });
    });

    it('skips the alias lookup when synced lyrics were found, and for English songs', async () => {
      const findAliases = vi.fn(async () => [{ title: 'X', artist: 'Y' }]);
      await getSong(hebrewQuery, { ...deps(LYRICS, CHORDS).deps, findAliases });
      await getSong(query, { ...deps(null, CHORDS).deps, findAliases });
      expect(findAliases).not.toHaveBeenCalled();
    });
  });
});

describe('getSong with picked candidates', () => {
  const UG_URL = 'https://tabs.ultimate-guitar.com/tab/coldplay/yellow-chords-114080';
  const chordsId = encodeChordsId({ source: 'ultimate-guitar', url: UG_URL });

  function pickedDeps(picked: ChordsResult | null | Error) {
    const base = deps({ ...LYRICS, id: 1 }, CHORDS);
    const fetchByUrl = vi.fn(async () => {
      if (picked instanceof Error) throw picked;
      return picked;
    });
    const ugSource = { ...base.ug, searchCandidates: vi.fn(async () => []), fetchByUrl } as unknown as ChordsSource;
    return { ...base, fetchByUrl, deps: { ...base.deps, chordSources: [ugSource] } };
  }

  it('uses exactly the picked sheet and still looks up lyrics automatically', async () => {
    const { deps: d, fetchByUrl, tab4u, lrclib } = pickedDeps({ ...CHORDS, url: UG_URL });
    const song = await getSong({ ...query, chordsId }, d);
    expect(fetchByUrl).toHaveBeenCalledWith(UG_URL);
    expect(tab4u.fetch).not.toHaveBeenCalled();
    expect(lrclib.fetch).toHaveBeenCalled();
    expect(song!.sources).toEqual({ lyrics: 'lrclib', chords: 'ultimate-guitar', chordsUrl: UG_URL, lyricsId: '1' });
  });

  it('falls back to the automatic chords lookup when the picked sheet fails', async () => {
    const { deps: d, tab4u } = pickedDeps(new Error('down'));
    const song = await getSong({ ...query, chordsId }, d);
    expect(tab4u.fetch).toHaveBeenCalled();
    expect(song!.sources.chords).toBe('tab4u');
  });

  it('uses exactly the picked LRCLIB track and skips the lyrics search', async () => {
    const { deps: d, lrclib } = pickedDeps(null);
    const lyricsById = vi.fn(async () => ({ ...LYRICS, synced: false, id: 42 }));
    const song = await getSong({ ...query, lyricsId: '42' }, { ...d, lyricsById, findAliases: vi.fn(async () => []) });
    expect(lyricsById).toHaveBeenCalledWith('42');
    expect(lrclib.fetch).not.toHaveBeenCalled();
    expect(song).toMatchObject({ synced: false, sources: { lyrics: 'lrclib', lyricsId: '42', chords: 'tab4u' } });
  });

  it('caches picks under their own keys', async () => {
    const cache = new MemoryCache();
    const { deps: d } = pickedDeps({ ...CHORDS, url: UG_URL });
    await getSong({ ...query, chordsId }, { ...d, cache });
    expect([...cache.entries.keys()]).toEqual([songCacheKey({ ...query, chordsId })]);
    expect(songCacheKey({ ...query, chordsId })).not.toBe(songCacheKey(query));
    expect(songCacheKey({ ...query, lyricsId: '42' })).toBe('v3|coldplay|yellow|l=42');
  });
});
describe('withBestChords (background check)', () => {
  const chordSource = (id: string, langs: ('he' | 'en')[], chordPro: string | null) =>
    ({ ...source<ChordsResult>(id, langs, chordPro === null ? null : { chordPro, url: `https://${id}/1`, capo: 3 }), searchCandidates: vi.fn(), fetchByUrl: vi.fn() }) as unknown as ChordsSource;
  const poor: SongData = {
    title: 'Yellow',
    artist: 'Coldplay',
    lang: 'en',
    synced: true,
    lines: [
      { timeMs: 1000, text: 'Look at the stars', segments: [{ chord: 'B', text: 'Look at the stars' }], matched: true },
      { timeMs: 5000, text: 'Something unrelated', segments: [{ text: 'Something unrelated' }], matched: false },
    ],
    sources: { lyrics: 'lrclib', chords: 'ultimate-guitar', lyricsId: '7' },
    key: 'B',
  };
  const full = '[B]Look at the stars\n[E]Something unrelated';

  it('keeps trying the other sites of the language until one fits, against the original lyrics', async () => {
    const hebrew = chordSource('nagnu', ['he'], full);
    const empty = chordSource('tab4u', ['he', 'en'], null);
    const good = chordSource('tabs4acoustic', ['en'], full);
    const lyricsById = vi.fn(async () => LYRICS);
    const song = await withBestChords(poor, { chordSources: [chordSource('ultimate-guitar', ['en'], full), hebrew, empty, good], lyricsById }, 0.7);
    expect(lyricsById).toHaveBeenCalledWith('7');
    expect(hebrew.fetch).not.toHaveBeenCalled();
    expect(song.sources).toMatchObject({ chords: 'tabs4acoustic', chordsUrl: 'https://tabs4acoustic/1' });
    expect(song.lines.every((l) => l.matched)).toBe(true);
    expect(song).toMatchObject({ capo: 3 });
    expect(song).not.toHaveProperty('key');
  });

  it('leaves a well-fitting song alone and keeps the original when nothing fits better', async () => {
    const other = chordSource('tabs4acoustic', ['en'], '[A]Nothing alike here');
    expect(await withBestChords(poor, { chordSources: [other] }, 0.5)).toBe(poor);
    expect(other.fetch).not.toHaveBeenCalled();
    expect(await withBestChords(poor, { chordSources: [other] }, 0.7)).toBe(poor);
    expect(other.fetch).toHaveBeenCalledTimes(1);
  });
});
