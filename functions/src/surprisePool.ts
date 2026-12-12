import { normalizeText, type Lang } from '@chordear/core';
import type { Attempt } from '@chordear/core';
import { BLOCKED_DETAIL } from './blockedSites';
import type { SearchResult } from './searchService';
import type { SongData } from './songService';

/**
 * "Surprise me" song pool (Firestore `surprise/{key}`): well-known seed songs, checked in the background at a slow,
 * paced rate (checkSeedRound), plus every song users open that came out well. Songs rated badly by users are taken out.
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
  /** Chord sites the background check asked without a good fit. */
  tried?: string[];
  /** LRCLIB track with the song's synced lyrics, found by the background check. */
  lyricsId?: string;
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
  /** All checked songs (names only): reads every checked song, so only used to rebuild the song list below. */
  listOk(): Promise<PoolSong[]>;
  /** The checked songs saved as one document (one read for the whole list); null when not saved yet. */
  getSongList(): Promise<SongList | null>;
  putSongList(list: SongList): Promise<void>;
  /** Read-modify-write of one entry (a transaction on Firestore). */
  update(key: string, change: (entry: PoolEntry | null) => PoolEntry | null): Promise<void>;
}

/** Same key for the same song however it is spelled (case, niqqud, punctuation). */
export const poolKey = (title: string, artist: string) => `${normalizeText(artist)}|${normalizeText(title)}`.slice(0, 300);

/**
 * Lowest share of sung lines with chords for a song to be offered. Empty lines (instrumental breaks) and fillers
 * ("la la la", "oh yeah", "לה לה") don't count: they carry no chords on a sheet. Measured 2026-12-12 on 183 songs:
 * bad sheets sit at 0–43%, songs users found good at 64% and up (at 70% of all lines, Wonderwall, Hallelujah and
 * Karma Police were rejected).
 */
export const MIN_MATCHED_SHARE = 0.6;
/** Ratings (1..5) below this average, over at least MIN_RATINGS ratings, take a song out of the pool. */
export const MIN_AVERAGE_RATING = 2;
export const MIN_RATINGS = 5;
/** Background checks that may be retried (site busy) before a seed song is given up. */
export const MAX_ATTEMPTS = 4;

const FILLER_WORD = /^(la+|na+|o+h*|ah+|yeah|yea|ye+|hey|whoa|woah|wo+|uh+|mm+|hm+|da+|doo+|ba+|לה|נה|או+|אה|הו|הי|יה|אוו|אייה|דה|בה|ממ+)$/;

/** A line of only vocal fillers ("La, la, la", "Oh, yeah", "או-או"). */
export function isFillerLine(text: string): boolean {
  const words = normalizeText(text).split(' ').filter(Boolean);
  return words.length > 0 && words.every((w) => FILLER_WORD.test(w));
}

/** Share of the sung lines (not empty, not fillers) matched to the chord sheet. */
export function matchedShare(song: SongData): number {
  const sung = song.lines.filter((l) => l.text.trim() && !isFillerLine(l.text));
  return sung.length ? sung.filter((l) => l.matched).length / sung.length : 0;
}

/** Synced lyrics and chords from a chord site on most sung lines. */
export function isGoodForSurprise(song: SongData): boolean {
  if (!song.sources.lyrics || !song.sources.chords || song.sources.chords === 'generated' || !song.synced) return false;
  return matchedShare(song) >= MIN_MATCHED_SHARE;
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

/**
 * A song a user was served joins the pool when it is good for "Surprise me" (or approves a waiting seed song).
 * Returns what happened: 'added' (new in the pool), 'approved' (a waiting seed song) or null (no change).
 */
export async function addPlayed(deps: PoolDeps, song: SongData): Promise<'added' | 'approved' | null> {
  if (!isGoodForSurprise(song)) return null;
  const { random = Math.random, now = Date.now } = deps;
  // The transaction may run the change more than once: the last run is the one stored.
  let outcome: 'added' | 'approved' | null = null;
  await deps.store.update(poolKey(song.title, song.artist), (entry) => {
    if (!entry) {
      outcome = 'added';
      return { title: song.title, artist: song.artist, lang: song.lang, origin: 'played', status: 'ok', rand: random(), checkedAt: now() };
    }
    outcome = entry.status === 'pending' ? 'approved' : null;
    return entry.status === 'pending' ? { ...entry, status: 'ok', checkedAt: now() } : null;
  });
  return outcome;
}

/**
 * onSongServed for one server instance: each good song is written to the pool once (addPlayed). A song served without
 * being good (e.g. no chords yet) is not remembered, so a later good version of it still joins.
 */
export function createPoolRecorder(
  deps: PoolDeps & { maxRemembered?: number; onChange?: (song: SongData, outcome: 'added' | 'approved') => void },
): (song: SongData) => Promise<void> {
  const { maxRemembered = 5000, onChange } = deps;
  const pooled = new Set<string>();
  return async (song) => {
    if (!isGoodForSurprise(song)) return;
    const key = poolKey(song.title, song.artist);
    if (pooled.has(key)) return;
    pooled.add(key);
    if (pooled.size > maxRemembered) pooled.clear();
    const outcome = await addPlayed(deps, song);
    if (outcome) onChange?.(song, outcome);
  };
}

/** Records a user's rating of a pooled song (songs not in the pool are ignored). */
export async function addRating(deps: PoolDeps, song: { title: string; artist: string }, ratings: { lyrics?: number; chords?: number }) {
  if (typeof ratings.lyrics !== 'number' && typeof ratings.chords !== 'number') return;
  await deps.store.update(poolKey(song.title, song.artist), (entry) => (entry ? applyRating(entry, ratings) : null));
}

export interface PoolSong {
  key: string;
  title: string;
  artist: string;
  lang: Lang;
}

export interface SongList {
  at: number;
  songs: PoolSong[];
}

const toResult = (s: PoolSong): SearchResult => ({
  id: `surprise:${s.key}`,
  title: s.title,
  artist: s.artist,
  lang: s.lang,
  source: 'surprise',
  available: { chords: true, lyrics: 'synced' },
});

/** `count` items picked at random (a partial Fisher–Yates shuffle). */
function pickRandom<T>(items: readonly T[], count: number, random: () => number): T[] {
  const out = [...items];
  const n = Math.min(count, out.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(random() * (out.length - i));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out.slice(0, n);
}

/**
 * `count` songs drawn at random from the whole list, mostly in `lang` (3 of 5), skipping `exclude` (result ids of
 * earlier draws) while enough others are left. Fewer when the list is small.
 */
export function drawSurprise(
  songs: readonly PoolSong[],
  lang: Lang,
  count = 5,
  exclude: readonly string[] = [],
  random: () => number = Math.random,
): SearchResult[] {
  const skip = new Set(exclude.map((id) => id.replace(/^surprise:/, '')));
  const fresh = songs.filter((s) => !skip.has(s.key));
  const pool = fresh.length >= count ? fresh : songs;
  const ownCount = Math.ceil((count * 3) / 5);
  const own = pickRandom(pool.filter((s) => s.lang === lang), ownCount, random);
  const rest = pickRandom(pool.filter((s) => s.lang !== lang), count - own.length, random);
  // Too few of the other language: fill up from the own one.
  const more = pickRandom(pool.filter((s) => s.lang === lang && !own.includes(s)), count - own.length - rest.length, random);
  return pickRandom([...own, ...rest, ...more], count, random).map(toResult);
}

/** How long a server instance keeps the song list in memory. */
export const POOL_LIST_TTL_MS = 6 * 60 * 60_000;
/** How old the saved song list may get before it is rebuilt from the pool (songs added or taken out show up then). */
export const SONG_LIST_MAX_AGE_MS = 24 * 60 * 60_000;

/**
 * The checked songs for "Surprise me", read cheaply: Firestore bills each document read, so the list is kept as one
 * document (one read when a server instance starts) and rebuilt from the whole pool (a read per song) at most once a
 * day.
 */
async function loadSongList(store: PoolStore, now: number): Promise<PoolSong[]> {
  const saved = await store.getSongList();
  if (saved && now - saved.at <= SONG_LIST_MAX_AGE_MS) return saved.songs;
  const songs = await store.listOk();
  // Best effort: the next instance rebuilds it otherwise.
  await store.putSongList({ at: now, songs }).catch(() => {});
  return songs;
}

/**
 * "Surprise me" for one server instance: the song list is loaded once (see loadSongList) and kept in memory, so each
 * draw picks from the whole pool without reading Firestore again.
 */
export function createSurpriseSampler(deps: PoolDeps & { ttlMs?: number }) {
  const { random = Math.random, now = Date.now, ttlMs = POOL_LIST_TTL_MS } = deps;
  let cached: { at: number; songs: Promise<PoolSong[]> } | null = null;
  return async (lang: Lang, count = 5, exclude: readonly string[] = []): Promise<SearchResult[]> => {
    if (!cached || now() - cached.at > ttlMs) {
      const entry = { at: now(), songs: loadSongList(deps.store, now()) };
      cached = entry;
      // A failed read is not kept: the next draw tries again.
      entry.songs.catch(() => {
        if (cached === entry) cached = null;
      });
    }
    return drawSurprise(await cached.songs, lang, count, exclude, random);
  };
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

/** A chord site the background check may ask (not marked as blocking us), in priority order. */
export interface ChordSite {
  id: string;
  langs: readonly Lang[];
}

export interface SeedChecker {
  /** Lyrics only (a complete cached song is returned as is); `busy` = the lyrics source failed for a moment. */
  lyrics(query: { title: string; artist: string }): Promise<{ song: SongData | null; busy: boolean }>;
  /** The song with chords from `siteId` only, against the LRCLIB track `lyricsId` when known. */
  chords(query: { title: string; artist: string; lyricsId?: string }, siteId: string): Promise<{ song: SongData | null; chordAttempts: Attempt[] }>;
  /** A song that passed the check (asked for as `query`): kept in the song cache for users. */
  accepted?(song: SongData, query: { title: string; artist: string }): Promise<void>;
}

/** Lyrics lookups per chord site in one round: songs without synced lyrics are given up before any chord site is asked. */
export const LYRICS_CHECKS_PER_SITE = 2;
/** Waiting songs read per round to share among the chord sites. */
export const ROUND_CANDIDATES = 60;

export interface RoundResult {
  key: string;
  status: PoolStatus;
  /** The chord site asked ('' when the song was settled by its lyrics or the cache). */
  site: string;
  reason?: string;
  busy?: string[];
}

const failedNow = (attempts: Attempt[]) =>
  attempts.filter(
    (a) => (a.outcome === 'transient' || a.outcome === 'rate-limited' || a.outcome === 'skipped') && !a.detail?.includes(BLOCKED_DETAIL),
  );

/**
 * One round of the background check of waiting seed songs: each chord site gets at most one song lookup, and the
 * songs' lyrics are looked up first (at most LYRICS_CHECKS_PER_SITE per site). A song tries its language's sites in
 * priority order, one per round; it is given up when it has no synced lyrics or every site was tried without a good
 * fit. Busy sites leave it waiting; after MAX_ATTEMPTS busy answers it is given up.
 */
export async function checkSeedRound(
  deps: PoolDeps & { deadline?: number },
  sites: readonly ChordSite[],
  checker: SeedChecker,
): Promise<RoundResult[]> {
  const { random = Math.random, now = Date.now, deadline = Infinity } = deps;
  if (sites.length === 0) return [];
  const pending = await deps.store.query({ status: 'pending' }, random(), ROUND_CANDIDATES);
  const claimed = new Set<string>();
  const results: RoundResult[] = [];
  let lyricsLeft = LYRICS_CHECKS_PER_SITE * sites.length;
  const untried = (e: PoolEntry) => sites.filter((s) => s.langs.includes(e.lang) && !e.tried?.includes(s.id));

  // A song whose next site (in its language's order) is this one comes first; any other untried song after that.
  const pick = (site: ChordSite) => {
    const open = pending.filter(
      (p) => !claimed.has(p.key) && (p.entry.lyricsId || lyricsLeft > 0) && untried(p.entry).some((s) => s.id === site.id),
    );
    const next = open.find((p) => untried(p.entry)[0]?.id === site.id) ?? open[0];
    if (next) claimed.add(next.key);
    return next;
  };

  const save = async (key: string, entry: PoolEntry, site: string, reason?: string, busy?: string[]) => {
    await deps.store.put(key, entry);
    results.push({ key, status: entry.status, site, ...(reason ? { reason } : {}), ...(busy?.length ? { busy } : {}) });
  };
  const busyAgain = (entry: PoolEntry): PoolEntry =>
    (entry.attempts ?? 0) + 1 < MAX_ATTEMPTS
      ? { ...entry, attempts: (entry.attempts ?? 0) + 1, checkedAt: now() }
      : { ...entry, status: 'rejected', reason: 'sites busy', checkedAt: now() };

  await Promise.all(
    sites.map(async (site) => {
      while (now() < deadline) {
        const next = pick(site);
        if (!next) return;
        const query = { title: next.entry.title, artist: next.entry.artist };
        let entry = next.entry;
        if (!entry.lyricsId) {
          lyricsLeft--;
          const { song, busy } = await checker.lyrics(query);
          if (song && isGoodForSurprise(song)) {
            await save(next.key, { ...entry, status: 'ok', checkedAt: now() }, '');
            continue;
          }
          if (!song?.sources.lyrics || !song.synced) {
            const reason = song?.sources.lyrics ? 'not synced' : 'not found';
            await save(next.key, busy ? busyAgain(entry) : { ...entry, status: 'rejected', reason, checkedAt: now() }, '', reason, busy ? ['lyrics'] : []);
            continue;
          }
          if (song.sources.lyricsId) entry = { ...entry, lyricsId: song.sources.lyricsId };
        }

        const { song, chordAttempts } = await checker.chords({ ...query, ...(entry.lyricsId ? { lyricsId: entry.lyricsId } : {}) }, site.id);
        const reason = !song ? 'not found' : !song.sources.chords ? 'no chords' : !song.synced ? 'not synced' : 'few lines with chords';
        const busy = failedNow(chordAttempts.filter((a) => a.sourceId === site.id)).map((a) => a.detail ?? a.sourceId);
        if (song && isGoodForSurprise(song)) {
          await checker.accepted?.(song, query);
          await save(next.key, { ...entry, status: 'ok', checkedAt: now() }, site.id);
        } else if (busy.length) {
          await save(next.key, busyAgain(entry), site.id, reason, busy);
        } else {
          const tried = [...(entry.tried ?? []), site.id];
          const done = untried({ ...entry, tried }).length === 0;
          await save(next.key, done ? { ...entry, tried, status: 'rejected', reason, checkedAt: now() } : { ...entry, tried, checkedAt: now() }, site.id, reason);
        }
        // One chord-site lookup per site per round.
        return;
      }
    }),
  );
  return results;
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
  async listOk() {
    return [...this.entries]
      .filter(([, e]) => e.status === 'ok')
      .map(([key, e]) => ({ key, title: e.title, artist: e.artist, lang: e.lang }));
  }
  songList: SongList | null = null;
  async getSongList() {
    return this.songList;
  }
  async putSongList(list: SongList) {
    this.songList = list;
  }
  async update(key: string, change: (entry: PoolEntry | null) => PoolEntry | null) {
    const next = change(this.entries.get(key) ?? null);
    if (next) this.entries.set(key, next);
  }
}
