import { describe, expect, it, vi } from 'vitest';
import type { SongData } from './songService';
import { seedSongs, MAX_SEED_SONGS } from './surpriseSeed';
import {
  addPlayed,
  addRating,
  checkSeedRound,
  createPoolRecorder,
  createSurpriseSampler,
  drawSurprise,
  isFillerLine,
  isGoodForSurprise,
  matchedShare,
  LYRICS_CHECKS_PER_SITE,
  MAX_ATTEMPTS,
  MemoryPoolStore,
  POOL_LIST_TTL_MS,
  poolKey,
  seedPool,
  SONG_LIST_MAX_AGE_MS,
  type PoolEntry,
  type SeedChecker,
} from './surprisePool';

const song = (over: Partial<SongData> = {}): SongData => ({
  title: 'ירח',
  artist: 'שלמה ארצי',
  lang: 'he',
  synced: true,
  sources: { lyrics: 'lrclib', chords: 'tab4u' },
  lines: Array.from({ length: 10 }, (_, i) => ({ timeMs: i * 1000, text: `l${i}`, segments: [{ chord: 'Am', text: `l${i}` }], matched: i < 8 })),
  ...over,
});

const entry = (over: Partial<PoolEntry>): PoolEntry => ({ title: 't', artist: 'a', lang: 'he', origin: 'seed', status: 'ok', rand: 0.5, ...over });

let seq = 0;
const random = () => ((seq = (seq * 9301 + 49297) % 233280) / 233280);

describe('good for "Surprise me"', () => {
  const line = (text: string, matched: boolean) => ({ timeMs: 0, text, segments: [{ text }], matched });

  it('counts only sung lines: empty lines and fillers ("la la la", "oh yeah", "לה לה") are left out', () => {
    expect(isFillerLine('La, la, la, la')).toBe(true);
    expect(isFillerLine('Oh, yeah, yeah')).toBe(true);
    expect(isFillerLine('לה, לה, לה')).toBe(true);
    expect(isFillerLine('או-או')).toBe(true);
    expect(isFillerLine('Oh, baby I get by')).toBe(false);
    expect(isFillerLine('')).toBe(false);
    // Like משינה – הכוכבים דולקים על אש קטנה: 20 of 29 lines matched (69%), but 20 of its 21 sung lines.
    const lines = [
      ...Array.from({ length: 20 }, (_, i) => line(`שורה ${i}`, true)),
      line('', false), line('', false), line('', false), line(' ', false),
      line('לה, לה, לה, לה', false), line('לה, לה, לה, לה', false), line('לה, לה, לה, לה', false), line('או-או', false),
      line('והיא הייתה כי לא הייתה תלונה', false),
    ];
    const s = song({ lines });
    expect(matchedShare(s)).toBeCloseTo(20 / 21);
    expect(isGoodForSurprise(s)).toBe(true);
  });

  it('needs at least 60% of the sung lines with chords', () => {
    const share = (matched: number) => song({ lines: Array.from({ length: 10 }, (_, i) => line(`l${i}`, i < matched)) });
    expect(isGoodForSurprise(share(6))).toBe(true);
    expect(isGoodForSurprise(share(5))).toBe(false);
    expect(isGoodForSurprise(song({ lines: [line('', false), line('La la', false)] }))).toBe(false);
  });
});

describe('createPoolRecorder', () => {
  const setupRecorder = () => {
    const store = new MemoryPoolStore();
    const update = vi.spyOn(store, 'update');
    const onChange = vi.fn();
    return { store, update, onChange, record: createPoolRecorder({ store, random, onChange }) };
  };

  it('adds the good version of a song served first without chords (the mic quick look, then the full song)', async () => {
    const { store, onChange, record } = setupRecorder();
    await record(song({ sources: { lyrics: 'lrclib' }, lines: song().lines.map((l) => ({ ...l, segments: [{ text: l.text }], matched: false })) }));
    expect(store.entries.size).toBe(0);
    await record(song());
    expect(store.entries.get(poolKey('ירח', 'שלמה ארצי'))).toMatchObject({ origin: 'played', status: 'ok' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'ירח' }), 'added');
  });

  it('writes the same good song once per instance', async () => {
    const { update, onChange, record } = setupRecorder();
    await record(song());
    await record(song({ title: 'ירח!' }));
    expect(update).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('approves a waiting seed song', async () => {
    const { store, onChange, record } = setupRecorder();
    await store.put(poolKey('Yellow', 'Coldplay'), entry({ title: 'Yellow', artist: 'Coldplay', lang: 'en', status: 'pending' }));
    await record(song({ title: 'Yellow', artist: 'Coldplay', lang: 'en' }));
    expect(store.entries.get(poolKey('Yellow', 'Coldplay'))).toMatchObject({ origin: 'seed', status: 'ok' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Yellow' }), 'approved');
  });

  it('does not write or report songs that are not good, or songs already in the pool', async () => {
    const { store, update, onChange, record } = setupRecorder();
    await record(song({ sources: { lyrics: 'lrclib' } }));
    await record(song({ synced: false }));
    await record(song({ sources: { lyrics: 'lrclib', chords: 'generated' } }));
    expect(update).not.toHaveBeenCalled();
    await store.put(poolKey('Yellow', 'Coldplay'), entry({ title: 'Yellow', artist: 'Coldplay', lang: 'en' }));
    await record(song({ title: 'Yellow', artist: 'Coldplay', lang: 'en' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('forgets the remembered songs when there are too many', async () => {
    const store = new MemoryPoolStore();
    const update = vi.spyOn(store, 'update');
    const record = createPoolRecorder({ store, random, maxRemembered: 1 });
    await record(song({ title: 'a' }));
    await record(song({ title: 'b' }));
    await record(song({ title: 'a' }));
    expect(update).toHaveBeenCalledTimes(3);
  });
});

describe('surprise pool', () => {
  it('adds songs users open only when they came out well, and confirms waiting seed songs', async () => {
    const store = new MemoryPoolStore();
    expect(await addPlayed({ store, random }, song())).toBe('added');
    expect(await addPlayed({ store, random }, song())).toBeNull();
    expect(await addPlayed({ store, random }, song({ title: 'בלי אקורדים', sources: { lyrics: 'lrclib' } }))).toBeNull();
    await addPlayed({ store, random }, song({ title: 'מעט שורות', lines: song().lines.map((l, i) => ({ ...l, matched: i < 5 })) }));
    await addPlayed({ store, random }, song({ title: 'נוצר', sources: { lyrics: 'lrclib', chords: 'generated' } }));
    expect([...store.entries.keys()]).toEqual([poolKey('ירח', 'שלמה ארצי')]);
    expect(store.entries.get(poolKey('ירח', 'שלמה ארצי'))).toMatchObject({ origin: 'played', status: 'ok' });

    await store.put(poolKey('Yellow', 'Coldplay'), entry({ title: 'Yellow', artist: 'Coldplay', lang: 'en', status: 'pending' }));
    expect(await addPlayed({ store, random }, song({ title: 'Yellow', artist: 'Coldplay', lang: 'en' }))).toBe('approved');
    expect(store.entries.get(poolKey('Yellow', 'Coldplay'))).toMatchObject({ origin: 'seed', status: 'ok' });
  });

  it('takes a song out after 5 ratings averaging below 2 for lyrics or chords', async () => {
    const store = new MemoryPoolStore();
    await addPlayed({ store, random }, song());
    const ref = { title: 'ירח', artist: 'שלמה ארצי' };
    for (const chords of [1, 2, 1, 3]) await addRating({ store }, ref, { lyrics: 5, chords });
    expect(store.entries.get(poolKey('ירח', 'שלמה ארצי'))!.status).toBe('ok');
    await addRating({ store }, ref, { chords: 1 });
    expect(store.entries.get(poolKey('ירח', 'שלמה ארצי'))).toMatchObject({ status: 'rejected', reason: 'low chords rating' });
    // Songs not in the pool are ignored.
    await addRating({ store }, { title: 'x', artist: 'y' }, { chords: 1 });
    expect(store.entries.size).toBe(1);
  });

  it('draws 3 songs in the UI language and 2 in the other from the whole list, only checked ones, skipping earlier draws', async () => {
    const store = new MemoryPoolStore();
    for (let i = 0; i < 6; i++) await store.put(`he${i}`, entry({ title: `he${i}`, rand: i / 10 }));
    for (let i = 0; i < 6; i++) await store.put(`en${i}`, entry({ title: `en${i}`, lang: 'en', rand: i / 10 }));
    await store.put('heP', entry({ title: 'pending', status: 'pending' }));
    const songs = await store.listOk();
    const first = drawSurprise(songs, 'he', 5, [], random);
    expect(first).toHaveLength(5);
    expect(first.filter((r) => r.lang === 'he')).toHaveLength(3);
    expect(first.every((r) => r.source === 'surprise' && r.title !== 'pending')).toBe(true);
    const second = drawSurprise(songs, 'he', 5, first.map((r) => r.id), random);
    expect(second.filter((r) => first.some((f) => f.id === r.id))).toEqual([]);
    // Too few left after skipping: the whole list again.
    expect(drawSurprise(songs, 'he', 5, [...first, ...second].map((r) => r.id), random)).toHaveLength(5);
  });

  it('draws from the whole list, not the same neighbours each time', () => {
    const songs = Array.from({ length: 200 }, (_, i) => ({ key: `en${i}`, title: `en${i}`, artist: 'a', lang: 'en' as const }));
    const seen = new Set<string>();
    let together = 0;
    for (let i = 0; i < 100; i++) {
      const ids = drawSurprise(songs, 'en', 5, [], random).map((r) => r.id);
      ids.forEach((id) => seen.add(id));
      if (ids.includes('surprise:en1') && ids.includes('surprise:en2')) together++;
    }
    expect(seen.size).toBeGreaterThan(150);
    expect(together).toBeLessThan(3);
  });

  it('fills up from the other language when one is short', () => {
    const songs = Array.from({ length: 6 }, (_, i) => ({ key: `en${i}`, title: `en${i}`, artist: 'a', lang: 'en' as const }));
    expect(drawSurprise(songs, 'en', 5, [], random)).toHaveLength(5);
    // No Hebrew songs yet: all 5 come from English.
    expect(drawSurprise(songs, 'he', 5, [], random)).toHaveLength(5);
  });

  it('reads the whole pool at most once a day: instances share one saved song list (one read each)', async () => {
    const store = new MemoryPoolStore();
    for (let i = 0; i < 6; i++) await store.put(`en${i}`, entry({ title: `en${i}`, lang: 'en' }));
    let fullReads = 0;
    let listReads = 0;
    let fail = true;
    const listOk = store.listOk.bind(store);
    const getSongList = store.getSongList.bind(store);
    store.listOk = async () => {
      fullReads++;
      if (fail) throw new Error('firestore down');
      return listOk();
    };
    store.getSongList = async () => {
      listReads++;
      return getSongList();
    };
    let time = 0;
    const instance = () => createSurpriseSampler({ store, random, now: () => time });
    const first = instance();
    await expect(first('en')).rejects.toThrow('firestore down');
    fail = false;
    expect(await first('en')).toHaveLength(5);
    await first('he');
    expect(fullReads).toBe(2);
    expect(store.songList?.songs).toHaveLength(6);

    // Another instance (e.g. after a cold start) reads only the saved list.
    expect(await instance()('en')).toHaveLength(5);
    expect(fullReads).toBe(2);
    expect(listReads).toBe(3);

    // A song added later shows up once the saved list is a day old.
    await store.put('en6', entry({ title: 'en6', lang: 'en' }));
    time += POOL_LIST_TTL_MS + 1;
    await first('en');
    expect(fullReads).toBe(2);
    time += SONG_LIST_MAX_AGE_MS;
    await instance()('en');
    expect(fullReads).toBe(3);
    expect(store.songList?.songs).toHaveLength(7);
  });

  describe('background check round', () => {
    const he = (title: string, over: Partial<PoolEntry> = {}) => entry({ title, artist: 'x', status: 'pending', rand: Math.random(), ...over });
    const sites = [
      // Production order: English starts at Ultimate Guitar, Hebrew at Tab4U.
      { id: 'ultimate-guitar', langs: ['en'] as const },
      { id: 'tab4u', langs: ['he', 'en'] as const },
      { id: 'tavimlekulam', langs: ['he'] as const },
    ];
    const lyricsOnly = song({ sources: { lyrics: 'lrclib', lyricsId: '7' }, lines: song().lines.map((l) => ({ ...l, matched: false })) });
    const checker = (over: Partial<SeedChecker> = {}): SeedChecker & { asked: string[]; lyricsAsked: string[] } => {
      const asked: string[] = [];
      const lyricsAsked: string[] = [];
      return {
        asked,
        lyricsAsked,
        lyrics: async (q) => (lyricsAsked.push(q.title), { song: lyricsOnly, busy: false }),
        chords: async (q, site) => (asked.push(`${site}:${q.title}`), { song: song({ title: q.title }), chordAttempts: [] }),
        ...over,
      };
    };

    it('asks every chord site at most once, for a song of its language, after the lyrics', async () => {
      const store = new MemoryPoolStore();
      for (let i = 0; i < 4; i++) await store.put(`he${i}`, he(`he${i}`));
      for (let i = 0; i < 4; i++) await store.put(`en${i}`, he(`en${i}`, { lang: 'en' }));
      const c = checker();
      const results = await checkSeedRound({ store, random }, sites, c);
      expect(c.asked).toHaveLength(3);
      expect(new Set(c.asked.map((a) => a.split(':')[0]))).toEqual(new Set(['tab4u', 'tavimlekulam', 'ultimate-guitar']));
      expect(c.asked.find((a) => a.startsWith('ultimate-guitar'))).toMatch(/:en/);
      expect(c.asked.find((a) => a.startsWith('tavimlekulam'))).toMatch(/:he/);
      // Tab4U comes first for Hebrew songs, so it takes a Hebrew one.
      expect(c.asked.find((a) => a.startsWith('tab4u'))).toMatch(/:he/);
      expect(c.lyricsAsked).toHaveLength(3);
      expect(results.every((r) => r.status === 'ok')).toBe(true);
      expect([...store.entries.values()].filter((e) => e.status === 'pending')).toHaveLength(5);
    });

    it('gives up songs without synced lyrics before asking a chord site, within the lyrics budget', async () => {
      const store = new MemoryPoolStore();
      for (let i = 0; i < 10; i++) await store.put(`he${i}`, he(`he${i}`));
      const c = checker({ lyrics: async (q) => (c.lyricsAsked.push(q.title), { song: null, busy: false }) });
      const results = await checkSeedRound({ store, random }, [sites[1]!], c);
      expect(c.asked).toEqual([]);
      expect(c.lyricsAsked).toHaveLength(LYRICS_CHECKS_PER_SITE);
      expect(results.map((r) => [r.status, r.reason])).toEqual(Array(LYRICS_CHECKS_PER_SITE).fill(['rejected', 'not found']));
    });

    it('tries the next site of the language in the next round, and gives up after the last one', async () => {
      const store = new MemoryPoolStore();
      await store.put('k', he('ירח'));
      const poor = song({ lines: song().lines.map((l, i) => ({ ...l, matched: i < 3 })) });
      const c = checker({ chords: async (_q, site) => (c.asked.push(site), { song: poor, chordAttempts: [] }) });
      await checkSeedRound({ store, random }, sites, c);
      expect(store.entries.get('k')).toMatchObject({ status: 'pending', tried: ['tab4u'], lyricsId: '7' });
      await checkSeedRound({ store, random }, sites, c);
      expect(store.entries.get('k')).toMatchObject({ status: 'rejected', reason: 'few lines with chords', tried: ['tab4u', 'tavimlekulam'] });
      expect(c.asked).toEqual(['tab4u', 'tavimlekulam']);
      // The lyrics were looked up once; the next round used the track found then.
      expect(c.lyricsAsked).toHaveLength(1);
    });

    it('keeps a song waiting while its site is busy (a blocked site does not count), up to the attempt limit', async () => {
      const store = new MemoryPoolStore();
      await store.put('k', he('ירח'));
      const busy = [{ sourceId: 'tab4u', outcome: 'transient' as const, detail: 'tab4u: timed out' }];
      const c = checker({ chords: async () => ({ song: lyricsOnly, chordAttempts: busy }) });
      const one = [sites[1]!];
      expect(await checkSeedRound({ store, random }, one, c)).toEqual([
        { key: 'k', status: 'pending', site: 'tab4u', reason: 'no chords', busy: ['tab4u: timed out'] },
      ]);
      for (let i = 2; i < MAX_ATTEMPTS; i++) await checkSeedRound({ store, random }, one, c);
      expect(store.entries.get('k')).toMatchObject({ status: 'pending', attempts: MAX_ATTEMPTS - 1 });
      await checkSeedRound({ store, random }, one, c);
      expect(store.entries.get('k')).toMatchObject({ status: 'rejected', reason: 'sites busy' });

      await store.put('k', he('ירח'));
      const marked = [{ sourceId: 'tab4u', outcome: 'rate-limited' as const, detail: 'tab4u: marked as blocking our server' }];
      await checkSeedRound({ store, random }, one, checker({ chords: async () => ({ song: lyricsOnly, chordAttempts: marked }) }));
      expect(store.entries.get('k')).toMatchObject({ status: 'rejected', reason: 'no chords' });
    });

    it('accepts a song users already opened complete (from the cache) without a chord site, and stops at the deadline', async () => {
      const store = new MemoryPoolStore();
      await store.put('k', he('ירח'));
      const accepted: string[] = [];
      const c = checker({ lyrics: async () => ({ song: song(), busy: false }), accepted: async (s) => void accepted.push(s.title) });
      expect(await checkSeedRound({ store, random }, sites, c)).toEqual([{ key: 'k', status: 'ok', site: '' }]);
      expect(c.asked).toEqual([]);

      await store.put('k', he('ירח'));
      expect(await checkSeedRound({ store, random, now: () => 10, deadline: 5 }, sites, c)).toEqual([]);
      expect(store.entries.get('k')!.status).toBe('pending');
    });

    it('retries songs whose lyrics failed for a moment', async () => {
      const store = new MemoryPoolStore();
      await store.put('k', he('ירח'));
      await checkSeedRound({ store, random }, sites, checker({ lyrics: async () => ({ song: null, busy: true }) }));
      expect(store.entries.get('k')).toMatchObject({ status: 'pending', attempts: 1 });
    });
  });
  it('seeds without touching existing entries; the seed list is within the limit and has no duplicates', async () => {
    const store = new MemoryPoolStore();
    await store.put(poolKey('ירח', 'שלמה ארצי'), entry({ status: 'rejected' }));
    const added = await seedPool({ store, random }, [
      { title: 'ירח', artist: 'שלמה ארצי', lang: 'he', verified: true },
      { title: 'Yellow', artist: 'Coldplay', lang: 'en' },
    ]);
    expect(added).toBe(1);
    expect(store.entries.get(poolKey('ירח', 'שלמה ארצי'))!.status).toBe('rejected');
    const seeds = seedSongs();
    expect(seeds.length).toBeGreaterThan(500);
    expect(seeds.length).toBeLessThanOrEqual(MAX_SEED_SONGS);
    expect(new Set(seeds.map((s) => poolKey(s.title, s.artist))).size).toBe(seeds.length);
    expect(seeds.filter((s) => s.verified)).toHaveLength(44);
  });
});
