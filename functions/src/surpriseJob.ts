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
/** At most 3 requests per site in any minute (the run spacing below keeps runs at least 100 s apart). */
const CHECK_LIMIT_PER_MINUTE = 3;
const CHECK_JITTER_MS = 20_000;

/**
 * Background check of the "Surprise me" seed songs: every 2 minutes (after a random 0-20 s delay) one waiting song is
 * looked up like a user would (filling the song cache too). Each run makes about 2-3 requests per site, so a site sees
 * about 1-1.5 requests a minute on average and never more than 3 in a minute. The first run imports the seed list.
 */
export const checkSurpriseSongs = onSchedule(
  { schedule: 'every 2 minutes', region: 'me-west1', timeoutSeconds: 110, memory: '512MiB', maxInstances: 1, retryCount: 0 },
  async () => {
    // This instance only runs the check: a strict per-site limit for all its requests.
    setOutboundLimiter(new SlidingWindowLimiter(CHECK_LIMIT_PER_MINUTE, 60_000));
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
      const found = await getSong(query, { ...deps, onIncomplete: (info) => (chordAttempts = info.chords) });
      // The first chord site's sheet fits few lines: try the other sites, and serve users the best one too.
      const song = found ? await withBestChords(found, deps, MIN_MATCHED_SHARE) : null;
      if (song && song !== found) {
        await deps.cache?.set(songCacheKey(query), song).catch((e: unknown) => logger.warn('surprise cache write failed', String(e)));
        logger.info('surprise song got better chords', { ...query, chords: song.sources.chords });
      }
      return { song, chordAttempts };
    });
    if (result) logger.info('surprise song checked', result);
  },
);