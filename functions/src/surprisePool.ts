import { normalizeText, type Lang } from '@chordear/core';
import type { Attempt } from '@chordear/core';
import type { SearchResult } from './searchService';
import type { SongData } from './songService';

/**
 * "Surprise me" song pool (Firestore `surprise/{key}`): well-known seed songs, checked in the background at a slow,
 * random pace, plus every song users open that came out well. Songs rated badly by users are taken out.
 */

export type PoolStatus = 'pending' | 'ok' | 'rejected';

export interface RatingStat {
  n: number;
  sum: number;
}

export interface PoolEntry {
  title: string;
  artist: string;
  lang: Lang;
  origin: 'seed' | 'played';
  status: PoolStatus;
  /** Random 0..1 for sampling. */
  rand: number;
  /** Background checks that could not finish (site busy / our own pace limit). */
  attempts?: number;
  reason?: string;
  checkedAt?: number;
  ratings?: { lyrics?: RatingStat; chords?: RatingStat };
}

export interface PoolStore {
  get(key: string): Promise<PoolEntry | null>;
  put(key: string, entry: PoolEntry): Promise<void>;
  /** Only creates; returns false when the key already exists. */
  create(key: string, entry: PoolEntry): Promise<boolean>;
  /** Up to `limit` entries with `status` (and `lang`), in `rand` order starting at `from` (wrapping around). */
  query(filter: { status: PoolStatus; lang?: Lang }, from: number, limit: number): Promise<{ key: string; entry: PoolEntry }[]>;
  /** Read-modify-write of one entry (a transaction on Firestore). */
  update(key: string, change: (entry: PoolEntry | null) => PoolEntry | null): Promise<void>;
}

/** Same key for the same song however it is spelled (case, niqqud, punctuation). */
export const poolKey = (title: string, artist: string) => `${normalizeText(artist)}|${normalizeText(title)}`.slice(0, 300);

/** Lowest share of lyric lines with chords for a song to be offered. */
export const MIN_MATCHED_SHARE = 0.7;
/** Ratings (1..5) below this average, over at least MIN_RATINGS ratings, take a song out of the pool. */
export const MIN_AVERAGE_RATING = 2;
export const MIN_RATINGS = 5;
/** Background checks that may be retried (site busy) before a seed song is given up. */
export const MAX_ATTEMPTS = 4;

/** Synced lyrics and chords from a chord site on most lines. */
export function isGoodForSurprise(song: SongData): boolean {
  if (!song.sources.lyrics || !song.sources.chords || song.sources.chords === 'generated' || !song.synced) return false;
  const matched = song.lines.filter((l) => l.matched).length;
  return song.lines.length > 0 && matched / song.lines.length >= MIN_MATCHED_SHARE;
}

/** Adds a rating; rejects the song once enough ratings average below MIN_AVERAGE_RATING for lyrics or chords. */
export function applyRating(entry: PoolEntry, ratings: { lyrics?: number; chords?: number }): PoolEntry {
  const next: PoolEntry = { ...entry, ratings: { ...entry.ratings } };
  for (const k of ['lyrics', 'chords'] as const) {
    const value = ratings[k];
    if (typeof value !== 'number') continue;
    const stat = next.ratings![k] ?? { n: 0, sum: 0 };
    next.ratings![k] = { n: stat.n + 1, sum: stat.sum + value };
  }
  const bad = (['lyrics', 'chords'] as const).find((k) => {
    const s = next.ratings![k];
    return s && s.n >= MIN_RATINGS && s.sum / s.n < MIN_AVERAGE_RATING;
  });
  if (bad && next.status !== 'rejected') return { ...next, status: 'rejected', reason: `low ${bad} rating` };
  return next;
}

export interface PoolDeps {
  store: PoolStore;
  random?: () => number;
  now?: () => number;
}

/** Records a song a user opened: good songs join the pool (seed songs waiting for their check are confirmed). */
export async function addPlayed(deps: PoolDeps, song: SongData): Promise<void> {
  if (!isGoodForSurprise(song)) return;
  const { random = Math.random, now = Date.now } = deps;
  await deps.store.update(poolKey(song.title, song.artist), (entry) => {
    if (!entry) {
      return { title: song.title, artist: song.artist, lang: song.lang, origin: 'played', status: 'ok', rand: random(), checkedAt: now() };
    }
    return entry.status === 'pending' ? { ...entry, status: 'ok', checkedAt: now() } : null;
  });
}

/** Records a user's rating of a pooled song (songs not in the pool are ignored). */
export async function addRating(deps: PoolDeps, song: { title: string; artist: string }, ratings: { lyrics?: number; chords?: number }) {
  if (typeof ratings.lyrics !== 'number' && typeof ratings.chords !== 'number') return;
  await deps.store.update(poolKey(song.title, song.artist), (entry) => (entry ? applyRating(entry, ratings) : null));
}

const toResult = (key: string, e: PoolEntry): SearchResult => ({
  id: `surprise:${key}`,
  title: e.title,
  artist: e.artist,
  lang: e.lang,
  source: 'surprise',
  available: { chords: true, lyrics: 'synced' },
});

/**
 * `count` random checked songs, mostly in `lang` (3 of 5), skipping the previous draw (`exclude`: result ids).
 * Fewer when the pool is small.
 */
export async function sampleSurprise(deps: PoolDeps, lang: Lang, count = 5, exclude: readonly string[] = []): Promise<SearchResult[]> {
  const { random = Math.random } = deps;
  const skip = new Set(exclude.map((id) => id.replace(/^surprise:/, '')));
  const pick = async (l: Lang, n: number) => {
    if (n <= 0) return [];
    const rows = await deps.store.query({ status: 'ok', lang: l }, random(), n + skip.size);
    return rows.filter((r) => !skip.has(r.key)).slice(0, n);
  };
  const ownCount = Math.ceil((count * 3) / 5);
  const other: Lang = lang === 'he' ? 'en' : 'he';
  const own = await pick(lang, ownCount);
  const rest = await pick(other, count - own.length);
  // Too few of the other language: fill up from the own one.
  const more = own.length + rest.length < count ? (await pick(lang, count)).filter((r) => !own.some((o) => o.key === r.key)) : [];
  const all = [...own, ...rest, ...more].slice(0, count);
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [all[i], all[j]] = [all[j]!, all[i]!];
  }
  return all.map((r) => toResult(r.key, r.entry));
}

/** Adds seed songs that are not in the pool yet (existing entries, e.g. played or rated ones, are kept). */
export async function seedPool(deps: PoolDeps, songs: readonly { title: string; artist: string; lang: Lang; verified?: boolean }[]) {
  const { random = Math.random, now = Date.now } = deps;
  let added = 0;
  for (const s of songs) {
    const created = await deps.store.create(poolKey(s.title, s.artist), {
      title: s.title,
      artist: s.artist,
      lang: s.lang,
      origin: 'seed',
      status: s.verified ? 'ok' : 'pending',
      rand: random(),
      ...(s.verified ? { checkedAt: now() } : {}),
    });
    if (created) added++;
  }
  return added;
}

export type CheckSong = (
  query: { title: string; artist: string },
) => Promise<{ song: SongData | null; chordAttempts: Attempt[]; lyricsAttempts?: Attempt[] }>;

/** Chord sites that answer every server request with 403: their refusal says nothing about a temporary load. */
export const ALWAYS_BLOCKED_SITES: ReadonlySet<string> = new Set(['nagnu', 'e-chords']);

const failedNow = (attempts: Attempt[]) =>
  attempts.filter((a) => (a.outcome === 'transient' || a.outcome === 'rate-limited') && !ALWAYS_BLOCKED_SITES.has(a.sourceId));

/**
 * Checks one waiting seed song with the normal song lookup (which also fills the song cache). Busy / paced-out sites
 * leave it waiting (it is moved to a random new place in the queue); after MAX_ATTEMPTS it is given up. A retry is only
 * made when the busy site could change the outcome: the lyrics source for a song without synced lyrics, a chord site
 * for a song with synced lyrics.
 */
export async function checkNextSeed(
  deps: PoolDeps,
  check: CheckSong,
): Promise<{ key: string; status: PoolStatus; reason?: string; busy?: string[] } | null> {
  const { random = Math.random, now = Date.now } = deps;
  const [next] = await deps.store.query({ status: 'pending' }, random(), 1);
  if (!next) return null;
  const { song, chordAttempts, lyricsAttempts = [] } = await check({ title: next.entry.title, artist: next.entry.artist });
  const busyChords = failedNow(chordAttempts);
  const busyLyrics = failedNow(lyricsAttempts);
  const reason = !song ? 'not found' : !song.sources.chords ? 'no chords' : !song.synced ? 'not synced' : 'few lines with chords';
  const retryHelps = song?.synced ? busyChords.length > 0 : busyLyrics.length > 0;
  let entry: PoolEntry;
  if (song && isGoodForSurprise(song)) entry = { ...next.entry, status: 'ok', checkedAt: now() };
  else if (retryHelps && (next.entry.attempts ?? 0) + 1 < MAX_ATTEMPTS) {
    entry = { ...next.entry, attempts: (next.entry.attempts ?? 0) + 1, rand: random(), checkedAt: now() };
  } else {
    entry = { ...next.entry, status: 'rejected', reason: retryHelps ? 'sites busy' : reason, checkedAt: now() };
  }
  await deps.store.put(next.key, entry);
  const busy = [...busyLyrics, ...busyChords].map((a) => a.detail ?? a.sourceId);
  return {
    key: next.key,
    status: entry.status,
    ...(entry.status === 'ok' ? {} : { reason }),
    ...(busy.length ? { busy } : {}),
  };
}

/** In-memory store for tests and local runs. */
export class MemoryPoolStore implements PoolStore {
  readonly entries = new Map<string, PoolEntry>();
  async get(key: string) {
    return this.entries.get(key) ?? null;
  }
  async put(key: string, entry: PoolEntry) {
    this.entries.set(key, entry);
  }
  async create(key: string, entry: PoolEntry) {
    if (this.entries.has(key)) return false;
    this.entries.set(key, entry);
    return true;
  }
  async query(filter: { status: PoolStatus; lang?: Lang }, from: number, limit: number) {
    const rows = [...this.entries]
      .filter(([, e]) => e.status === filter.status && (!filter.lang || e.lang === filter.lang))
      .sort((a, b) => a[1].rand - b[1].rand);
    const start = rows.findIndex(([, e]) => e.rand >= from);
    const ordered = start < 0 ? rows : [...rows.slice(start), ...rows.slice(0, start)];
    return ordered.slice(0, limit).map(([key, entry]) => ({ key, entry }));
  }
  async update(key: string, change: (entry: PoolEntry | null) => PoolEntry | null) {
    const next = change(this.entries.get(key) ?? null);
    if (next) this.entries.set(key, next);
  }
}
