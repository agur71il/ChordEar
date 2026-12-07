import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Attempt } from '@chordear/core';
import { FirestoreCache, songCacheKey } from './cache';
import { SlidingWindowLimiter, setOutboundLimiter } from './hostLimiter';
import { firestore } from './db';
import { createDefaultSongDeps, getSong, withBestChords } from './songService';
import { checkNextSeed, MIN_MATCHED_SHARE, seedPool } from './surprisePool';
import { MAX_SEED_SONGS, SEED_VERSION, seedSongs } from './surpriseSeed';
import { FirestorePoolStore } from './surpriseStore';
/** At most 3 requests per site in any minute. */
const CHECK_LIMIT_PER_MINUTE = 3;
/** A request over the limit waits for a free slot (a Hebrew lookup asks LRCLIB several times) instead of failing. */
const CHECK_MAX_WAIT_MS = 90_000;
const CHECK_JITTER_MS = 20_000;
/** Kept across runs of the same instance, so the per-minute window spans runs too. */
const checkLimiter = new SlidingWindowLimiter(CHECK_LIMIT_PER_MINUTE, 60_000, Date.now, CHECK_MAX_WAIT_MS);

/**
 * Background check of the "Surprise me" seed songs: every 4 minutes (after a random 0-20 s delay) one waiting song is
 * looked up like a user would (filling the song cache too). A run makes up to about 6 requests per site, paced to at
 * most 3 in any minute, so a site sees about 1.5 requests a minute on average. The first run imports the seed list.
 */
export const checkSurpriseSongs = onSchedule(
  { schedule: 'every 4 minutes', region: 'me-west1', timeoutSeconds: 230, memory: '512MiB', maxInstances: 1, retryCount: 0 },
  async () => {
    // This instance only runs the check: a strict per-site limit for all its requests.
    setOutboundLimiter(checkLimiter);
    const store = new FirestorePoolStore(firestore);
    const meta = firestore().collection('surpriseMeta').doc('seed');
    const version = ((await meta.get()).data()?.version as number | undefined) ?? 0;
    if (version < SEED_VERSION) {
      const added = await seedPool({ store }, seedSongs().slice(0, MAX_SEED_SONGS));
      await meta.set({ version: SEED_VERSION, added, at: Date.now() });
      logger.info('surprise seed imported', { added });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.random() * CHECK_JITTER_MS));
    const deps = createDefaultSongDeps(new FirestoreCache(firestore));
    const result = await checkNextSeed({ store }, async (query) => {
      let chordAttempts: Attempt[] = [];
      let lyricsAttempts: Attempt[] = [];
      const found = await getSong(query, {
        ...deps,
        onIncomplete: (info) => {
          chordAttempts = info.chords;
          lyricsAttempts = info.lyrics;
        },
      });
      // The first chord site's sheet fits few lines: try the other sites, and serve users the best one too.
      const song = found ? await withBestChords(found, deps, MIN_MATCHED_SHARE) : null;
      if (song && song !== found) {
        await deps.cache?.set(songCacheKey(query), song).catch((e: unknown) => logger.warn('surprise cache write failed', String(e)));
        logger.info('surprise song got better chords', { ...query, chords: song.sources.chords });
      }
      return { song, chordAttempts, lyricsAttempts };
    });
    if (result) logger.info('surprise song checked', result);
  },
);