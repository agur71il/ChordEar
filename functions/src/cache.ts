import { normalizeText } from '@chordear/core';
import type { Firestore } from 'firebase-admin/firestore';
import type { SongData } from './songService';

export interface SongCache {
  get(key: string): Promise<SongData | null>;
  set(key: string, value: SongData): Promise<void>;
}

export interface CacheKeyQuery {
  title: string;
  artist: string;
  chordsSource?: string;
}

/** Firestore doc ids are limited to 1500 bytes; normalized keys never contain '/' or '__'. */
const MAX_KEY_LENGTH = 300;

/** `artist|title` (normalized: case, niqqud, punctuation, whitespace), plus `|chordsSource` when forced. */
export function songCacheKey({ title, artist, chordsSource }: CacheKeyQuery): string {
  const parts = [normalizeText(artist), normalizeText(title)];
  if (chordsSource) parts.push(normalizeText(chordsSource).replace(/\s/g, '-'));
  return parts.join('|').slice(0, MAX_KEY_LENGTH);
}

export class MemoryCache implements SongCache {
  readonly entries = new Map<string, SongData>();

  async get(key: string): Promise<SongData | null> {
    return this.entries.get(key) ?? null;
  }

  async set(key: string, value: SongData): Promise<void> {
    this.entries.set(key, value);
  }
}

export const CACHE_TTL_MS = 30 * 24 * 60 * 60_000;

interface CachedDoc {
  json: string;
  updatedAt: number;
}

export interface FirestoreCacheOptions {
  collection?: string;
  ttlMs?: number;
  now?: () => number;
}

/** Stores songs as JSON in `songs/{key}`; entries older than the TTL are treated as misses (and overwritten). */
export class FirestoreCache implements SongCache {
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

  async get(key: string): Promise<SongData | null> {
    const snapshot = await this.doc(key).get();
    const data = snapshot.data() as Partial<CachedDoc> | undefined;
    if (!data || typeof data.json !== 'string' || typeof data.updatedAt !== 'number') return null;
    if (this.now() - data.updatedAt > this.ttlMs) return null;
    return JSON.parse(data.json) as SongData;
  }

  async set(key: string, value: SongData): Promise<void> {
    const doc: CachedDoc = { json: JSON.stringify(value), updatedAt: this.now() };
    await this.doc(key).set(doc);
  }
}
