import { describe, expect, it } from 'vitest';
import type { SongData } from './songService';
import { seedSongs, MAX_SEED_SONGS } from './surpriseSeed';
import {
  addPlayed,
  addRating,
  checkNextSeed,
  createSurpriseSampler,
  drawSurprise,
  MemoryPoolStore,
  POOL_LIST_TTL_MS,
  poolKey,
  seedPool,
  type PoolEntry,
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

describe('surprise pool', () => {
  it('adds songs users open only when they came out well, and confirms waiting seed songs', async () => {
    const store = new MemoryPoolStore();
    await addPlayed({ store, random }, song());
    await addPlayed({ store, random }, song({ title: 'בלי אקורדים', sources: { lyrics: 'lrclib' } }));
    await addPlayed({ store, random }, song({ title: 'מעט שורות', lines: song().lines.map((l, i) => ({ ...l, matched: i < 5 })) }));
    await addPlayed({ store, random }, song({ title: 'נוצר', sources: { lyrics: 'lrclib', chords: 'generated' } }));
    expect([...store.entries.keys()]).toEqual([poolKey('ירח', 'שלמה ארצי')]);
    expect(store.entries.get(poolKey('ירח', 'שלמה ארצי'))).toMatchObject({ origin: 'played', status: 'ok' });

    await store.put(poolKey('Yellow', 'Coldplay'), entry({ title: 'Yellow', artist: 'Coldplay', lang: 'en', status: 'pending' }));
    await addPlayed({ store, random }, song({ title: 'Yellow', artist: 'Coldplay', lang: 'en' }));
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

  it('reads the pool once per instance and again after a few hours (or after a failed read)', async () => {
    const store = new MemoryPoolStore();
    for (let i = 0; i < 6; i++) await store.put(`en${i}`, entry({ title: `en${i}`, lang: 'en' }));
    let reads = 0;
    let fail = true;
    const listOk = store.listOk.bind(store);
    store.listOk = async () => {
      reads++;
      if (fail) throw new Error('firestore down');
      return listOk();
    };
    let time = 0;
    const surprise = createSurpriseSampler({ store, random, now: () => time });
    await expect(surprise('en')).rejects.toThrow('firestore down');
    fail = false;
    expect(await surprise('en')).toHaveLength(5);
    await surprise('he');
    expect(reads).toBe(2);
    time += POOL_LIST_TTL_MS + 1;
    await surprise('en');
    expect(reads).toBe(3);
  });

  it('checks a waiting seed song: accepted, retried while sites are busy, or given up', async () => {
    const store = new MemoryPoolStore();
    await seedPool({ store, random }, [{ title: 'ירח', artist: 'שלמה ארצי', lang: 'he' }]);
    const key = poolKey('ירח', 'שלמה ארצי');
    const noChords = song({ sources: { lyrics: 'lrclib' } });
    const busy = async () => ({ song: noChords, chordAttempts: [{ sourceId: 'tab4u', outcome: 'transient' as const }] });
    for (let i = 1; i <= 3; i++) {
      expect(await checkNextSeed({ store, random }, busy)).toMatchObject({ key, status: 'pending', busy: ['tab4u'] });
      expect(store.entries.get(key)!.attempts).toBe(i);
    }
    expect(await checkNextSeed({ store, random }, busy)).toMatchObject({ key, status: 'rejected' });
    expect(store.entries.get(key)!.reason).toBe('sites busy');

    await store.put(key, entry({ title: 'ירח', artist: 'שלמה ארצי', status: 'pending' }));
    expect(await checkNextSeed({ store, random }, async () => ({ song: song(), chordAttempts: [] }))).toEqual({ key, status: 'ok' });
    expect(await checkNextSeed({ store, random }, async () => ({ song: song(), chordAttempts: [] }))).toBeNull();
  });

  it('does not retry when the lyrics are missing or a site always blocks the server', async () => {
    const store = new MemoryPoolStore();
    const key = poolKey('ירח', 'שלמה ארצי');
    const pending = () => store.put(key, entry({ title: 'ירח', artist: 'שלמה ארצי', status: 'pending' }));
    const tab4uDown = [{ sourceId: 'tab4u', outcome: 'transient' as const }];

    await pending();
    const unsynced = song({ synced: false, sources: { lyrics: 'lrclib' } });
    expect(await checkNextSeed({ store, random }, async () => ({ song: unsynced, chordAttempts: tab4uDown }))).toMatchObject({ status: 'rejected' });
    expect(store.entries.get(key)!.reason).toBe('no chords');

    await pending();
    expect(await checkNextSeed({ store, random }, async () => ({ song: null, chordAttempts: tab4uDown }))).toMatchObject({ status: 'rejected' });
    expect(store.entries.get(key)!.reason).toBe('not found');

    await pending();
    const nagnuMarked = [{ sourceId: 'nagnu', outcome: 'rate-limited' as const, detail: 'nagnu: marked as blocking our server' }];
    const noChords = song({ sources: { lyrics: 'lrclib' } });
    expect(await checkNextSeed({ store, random }, async () => ({ song: noChords, chordAttempts: nagnuMarked }))).toMatchObject({ status: 'rejected' });
    expect(store.entries.get(key)!.reason).toBe('no chords');

    // Lyrics that failed for a moment (e.g. our own pace limit) are tried again, not reported as missing.
    await pending();
    const lrclibBusy = [{ sourceId: 'lrclib', outcome: 'transient' as const, detail: 'lrclib.net: outbound limit reached' }];
    expect(await checkNextSeed({ store, random }, async () => ({ song: null, chordAttempts: tab4uDown, lyricsAttempts: lrclibBusy }))).toMatchObject({
      status: 'pending',
      busy: ['lrclib.net: outbound limit reached', 'tab4u'],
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
