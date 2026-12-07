import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Attempt } from '@chordear/core';
import { FirestoreCache, songCacheKey } from './cache';
import { PacedLimiter, setOutboundLimiter } from './hostLimiter';
import { BlockList } from './blockedSites';
import { firestore, firestoreBlockedSites } from './db';
import { createDefaultSongDeps, getSong, withBestChords } from './songService';
import { checkNextSeed, MIN_MATCHED_SHARE, seedPool } from './surprisePool';
import { MAX_SEED_SONGS, SEED_VERSION, seedSongs } from './surpriseSeed';
import { FirestorePoolStore } from './surpriseStore';
/** A request waits up to this long for its turn (paced requests to one site are about 2 minutes apart). */
const CHECK_MAX_WAIT_MS = 10 * 60_000;
const CHECK_JITTER_MS = 20_000;
/** Kept across runs of the same instance, so the pacing spans runs too. */
const checkLimiter = new PacedLimiter(CHECK_MAX_WAIT_MS);

/**
 * Background check of the "Surprise me" seed songs. NOT DEPLOYED since 2026-12-07 (the seed check is finished); export it
 * from index.ts to resume. Every 30 minutes one waiting song is looked up like a user would (filling the song cache
 * too). Every site is paced to the rule for automated requests: 0.5 a minute on average, never two within 60 s
 * (PacedLimiter). Sites marked as blocking our server are not requested. The first run imports the seed list.
 */
export const checkSurpriseSongs = onSchedule(
  { schedule: 'every 30 minutes', region: 'me-west1', timeoutSeconds: 1500, memory: '512MiB', maxInstances: 1, retryCount: 0 },
  async () => {
    // This instance only runs the check: the strict pacing applies to all its requests.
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
    const deps = createDefaultSongDeps(new FirestoreCache(firestore), new BlockList(firestoreBlockedSites(firestore)));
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