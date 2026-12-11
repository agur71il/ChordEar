import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { CACHE_TTL_MS, FirestoreCache, songCacheKey } from './cache';
import type { SongData } from './songService';

describe('songCacheKey', () => {
  it('normalizes case, punctuation, niqqud and whitespace', () => {
    expect(songCacheKey({ title: '  Yellow! ', artist: 'ColdPlay' })).toBe('v3|coldplay|yellow');
    expect(songCacheKey({ title: 'שָׁלוֹם', artist: 'אמן  א׳' })).toBe(songCacheKey({ title: 'שלום', artist: 'אמן א' }));
  });

  it('includes a forced chords source', () => {
    expect(songCacheKey({ title: 'Yellow', artist: 'Coldplay', chordsSource: 'ultimate-guitar' })).toBe(
      'v3|coldplay|yellow|ultimate-guitar',
    );
  });

  it('never produces Firestore-invalid ids', () => {
    expect(songCacheKey({ title: 'a/b __x__', artist: '' })).not.toMatch(/\/|__/);
  });
});

describe('FirestoreCache', () => {
  function fakeDb() {
    const docs = new Map<string, unknown>();
    const db = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: async () => ({ data: () => docs.get(`${name}/${id}`) }),
          set: async (value: unknown) => void docs.set(`${name}/${id}`, value),
        }),
      }),
    };
    return { docs, db: db as unknown as Firestore };
  }
  const song = { title: 'T', artist: 'A', lang: 'en', synced: false, lines: [], sources: {} } satisfies SongData;

  it('stores JSON with updatedAt and expires entries after 180 days', async () => {
    const { docs, db } = fakeDb();
    let now = 1000;
    const cache = new FirestoreCache(() => db, { now: () => now });
    await cache.set('a|t', song);
    expect(docs.get('songs/a|t')).toEqual({ json: JSON.stringify(song), updatedAt: 1000 });
    expect(await cache.get('a|t')).toEqual(song);
    now += 179 * 24 * 60 * 60_000;
    expect(await cache.get('a|t')).toEqual(song);
    now = 1000 + CACHE_TTL_MS + 1;
    expect(await cache.get('a|t')).toBeNull();
    expect(await cache.get('missing')).toBeNull();
  });

  it('never expires with an infinite TTL (found videos)', async () => {
    const { db } = fakeDb();
    let now = 1000;
    const cache = new FirestoreCache(() => db, { collection: 'videos', ttlMs: Infinity, now: () => now });
    await cache.set('a|t', song);
    now += 10 * 365 * 24 * 60 * 60_000;
    expect(await cache.get('a|t')).toEqual(song);
  });
});
