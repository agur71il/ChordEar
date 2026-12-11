import { createHash } from 'node:crypto';
import { normalizeText } from '@chordear/core';
import type { Firestore } from 'firebase-admin/firestore';
import type { SongData } from './songService';

export interface JsonCache<T> {
  get(key: string): Promise<T | null>;
  set(key: string, value: T): Promise<void>;
}

export type SongCache = JsonCache<SongData>;

export interface CacheKeyQuery {
  title: string;
  artist: string;
  chordsSource?: string;
  /** User-picked chord sheet / LRCLIB track (see /api/candidates). */
  chordsId?: string;
  lyricsId?: string;
}

/** Firestore doc ids are limited to 1500 bytes; normalized keys never contain '/' or '__'. */
const MAX_KEY_LENGTH = 300;

/**
 * `artist|title` (normalized: case, niqqud, punctuation, whitespace), plus `|chordsSource` when forced,
 * `|c=<hash>` for a picked chord sheet and `|l=<id>` for a picked LRCLIB track.
 */
/**
 * Bump when the shape or meaning of cached SongData changes, so stale entries are ignored instead of served for up
 * to CACHE_TTL_MS. v2: capo/key from chord sheets. v3: split/joined sheet lines and inserted missing lines.
 */
export const CACHE_VERSION = 'v3';

export function songCacheKey({ title, artist, chordsSource, chordsId, lyricsId }: CacheKeyQuery): string {
  const parts = [CACHE_VERSION, normalizeText(artist), normalizeText(title)];
  if (chordsSource) parts.push(normalizeText(chordsSource).replace(/\s/g, '-'));
  const base = parts.join('|').slice(0, MAX_KEY_LENGTH);
  const picks = [
    ...(chordsId ? [`c=${createHash('sha256').update(chordsId).digest('hex').slice(0, 24)}`] : []),
    ...(lyricsId ? [`l=${lyricsId.replace(/\D/g, '').slice(0, 12)}`] : []),
  ];
  return [base, ...picks].join('|');
}

export class MemoryCache<T = SongData> implements JsonCache<T> {
  readonly entries = new Map<string, T>();

  async get(key: string): Promise<T | null> {
    return this.entries.get(key) ?? null;
  }

  async set(key: string, value: T): Promise<void> {
    this.entries.set(key, value);
  }
}

/** Complete songs are kept 180 days (lyrics and chord sheets rarely change; every fresh lookup costs CPU time). */
export const CACHE_TTL_MS = 180 * 24 * 60 * 60_000;

interface CachedDoc {
  json: string;
  updatedAt: number;
}

export interface FirestoreCacheOptions {
  collection?: string;
  ttlMs?: number;
  now?: () => number;
}

/** Stores values as JSON in `{collection}/{key}` (default `songs`); entries older than the TTL are treated as misses (and overwritten). */
export class FirestoreCache<T = SongData> implements JsonCache<T> {
  private readonly collection: string;
  private readonly ttlMs: number;
  private readonly now: () => number;

  /** `getDb` is called lazily so firebase-admin is initialized only when the cache is first used. */
  constructor(
    private readonly getDb: () => Firestore,
    options: FirestoreCacheOptions = {},
  ) {
    this.collection = options.collection ?? 'songs';
    this.ttlMs = options.ttlMs ?? CACHE_TTL_MS;
    this.now = options.now ?? Date.now;
  }

  private doc(key: string) {
    return this.getDb().collection(this.collection).doc(key);
  }

  async get(key: string): Promise<T | null> {
    const snapshot = await this.doc(key).get();
    const data = snapshot.data() as Partial<CachedDoc> | undefined;
    if (!data || typeof data.json !== 'string' || typeof data.updatedAt !== 'number') return null;
    if (this.now() - data.updatedAt > this.ttlMs) return null;
    return JSON.parse(data.json) as T;
  }

  async set(key: string, value: T): Promise<void> {
    const doc: CachedDoc = { json: JSON.stringify(value), updatedAt: this.now() };
    await this.doc(key).set(doc);
  }
}
