import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { SourceError, SourceRouter, type Source } from '@chordear/core';
import type { LyricsResult } from './adapters/lyrics/lrclib';
import { createLrclibSource } from './adapters/lyrics/lrclib';
import { FirestoreCache, songCacheKey } from './cache';
import { PacedLimiter, setOutboundLimiter, type PacedGap } from './hostLimiter';
import { BlockList, probeDueSites } from './blockedSites';
import { firestore, firestoreBlockedSites } from './db';
import { createChordSites, createDefaultSongDeps, getSong, type SongServiceDeps } from './songService';
import { checkSeedRound, seedPool, type SeedChecker } from './surprisePool';
import { MAX_SEED_SONGS, SEED_VERSION, seedSongs } from './surpriseSeed';
import { FirestorePoolStore } from './surpriseStore';
import { looksNonOriginal, PICK_VERSION, type VideoInfo } from './adapters/video/youtube';
import { fillVideos, fillWindow, metadataToken, SEARCH_UNITS, searchVideoApi, youtubeUnitsSince } from './videoFill';
import { STAT_SITE, STAT_VIDEO } from './stats';

/** A request waits up to this long for its turn (paced requests to one chord site are about 2 minutes apart). */
const CHECK_MAX_WAIT_MS = 10 * 60_000;
const CHECK_JITTER_MS = 20_000;
/** No new song is started after this much of a round (the function may run 25 minutes). */
const ROUND_MS = 15 * 60_000;
/** Lyrics hosts may be asked a bit more often than chord sites: 10–20 s apart (chord sites: 60–180 s). */
const LYRICS_GAP: PacedGap = [10_000, 20_000];
/** Kept across runs of the same instance, so the pacing spans runs too. */
const checkLimiter = new PacedLimiter(CHECK_MAX_WAIT_MS, undefined, undefined, undefined, undefined, undefined, {
  'lrclib.net': LYRICS_GAP,
  'itunes.apple.com': LYRICS_GAP,
  // The YouTube Data API (a quota, not a site to be polite to): a few seconds apart.
  'www.googleapis.com': [3_000, 6_000],
});
/** The proactive video search may use at most this much of a run. */
const VIDEO_FILL_MS = 10 * 60_000;

/** Proactive YouTube search for checked pool songs, with the leftover quota (see videoFill.ts). */
async function fillPoolVideos(store: FirestorePoolStore) {
  const apiKey = process.env.YOUTUBE_API_KEY;
  const window = fillWindow(Date.now());
  if (!apiKey || !window.open) return;
  const project = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? '';
  const videos = new FirestoreCache<VideoInfo>(firestore, { collection: 'videos', ttlMs: Infinity });
  const cursorDoc = firestore().collection('surpriseMeta').doc('videoFill');
  const result = await fillVideos({
    nextSongs: (after, limit) => store.okAfter(after, limit),
    // A video stored under older rules that looks live or long counts as missing: it is searched again once.
    hasVideo: async (song) => {
      const stored = await videos.get(songCacheKey(song));
      if (!stored) return false;
      return !stored.id || (stored.pick ?? 1) >= PICK_VERSION || !looksNonOriginal(stored, song);
    },
    search: async (song) => {
      const { video, units } = await searchVideoApi({ title: song.title, artist: song.artist }, apiKey);
      logger.info(STAT_VIDEO, {
        source: 'auto',
        title: song.title,
        artist: song.artist,
        kind: 'find',
        apiCalls: units > SEARCH_UNITS ? 2 : 1,
        scrapes: 0,
        units,
        found: Boolean(video),
        ...(video ? { videoId: video.id } : {}),
      });
      return { video, units };
    },
    // A miss is stored with an empty id: users' requests search again, this job doesn't. A search again that finds
    // nothing better keeps the stored video (marked, so it isn't searched again).
    save: async (song, video) => {
      const key = songCacheKey(song);
      if (!video) {
        const stored = await videos.get(key);
        if (stored?.id) return videos.set(key, { ...stored, pick: PICK_VERSION });
      }
      await videos.set(key, video ?? { provider: 'youtube', id: '', title: '' });
    },
    cursor: {
      get: async () => ((await cursorDoc.get()).data()?.rand as number | undefined) ?? 0,
      set: async (rand) => void (await cursorDoc.set({ rand, at: Date.now() })),
    },
    usedUnits: async () => youtubeUnitsSince(window.lastReset, Date.now(), { project, token: await metadataToken() }),
    deadline: Math.min(window.closesAt, Date.now() + VIDEO_FILL_MS),
  });
  logger.info('video fill', result);
}

/** Lyrics router for one song that notes whether the lyrics source failed for a moment (vs. "not found"). */
function recordingLyrics(source: Source<LyricsResult>) {
  const state = { busy: false };
  const router = new SourceRouter<LyricsResult>([
    {
      ...source,
      fetch: async (query) => {
        try {
          return await source.fetch(query);
        } catch (error) {
          if (error instanceof SourceError && error.kind !== 'format-changed') state.busy = true;
          throw error;
        }
      },
    },
  ]);
  return { router, state };
}

/**
 * Background check of the waiting "Surprise me" seed songs, every 30 minutes. Each round every chord site not marked
 * as blocking us gets at most one song lookup (each song tries its language's sites in priority order, one per round);
 * the songs' lyrics are looked up first, a few per chord site (see checkSeedRound). Every request is paced per site
 * (PacedLimiter): chord sites 60–180 s apart, lyrics hosts 10–20 s apart. The first run imports the seed list.
 *
 * Cost: a run mostly waits for the pacing, and Cloud Run bills the whole run. A sixth of a vCPU (`gcf_gen1` with
 * 256 MiB; the job uses ~0.15 vCPU and ~200 MiB at its peak) makes that wait ~6 times cheaper, and a run with no
 * waiting song ends at once.
 */
export const checkSurpriseSongs = onSchedule(
  {
    schedule: 'every 30 minutes',
    region: 'me-west1',
    timeoutSeconds: 1500,
    memory: '256MiB',
    cpu: 'gcf_gen1',
    maxInstances: 1,
    retryCount: 0,
  },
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
    await fillPoolVideos(store).catch((e: unknown) => logger.warn('video fill failed', String(e)));
    // Temporarily marked chord sites: one re-check each when due (10 min, 12, 24 and 48 h after the mark).
    const blockList = new BlockList(firestoreBlockedSites(firestore), {
      onChange: (event) => logger.warn(STAT_SITE, event),
      onError: (e) => logger.warn('blocked sites store failed', String(e)),
    });
    await blockList.ready();
    const probes = await probeDueSites(blockList, createChordSites()).catch((e: unknown) => {
      logger.warn('site re-check failed', String(e));
      return [];
    });
    // The marks after this run, for the statistics dashboard (no Firestore read there).
    logger.info(STAT_SITE, { event: 'state', marks: blockList.blocked(), ...(probes.length ? { probes } : {}) });
    // Nothing waiting: end before any (billed) wait.
    if ((await store.query({ status: 'pending' }, Math.random(), 1)).length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * CHECK_JITTER_MS));
    const cache = new FirestoreCache(firestore);
    // No Hebrew-names lookup: it searches Tab4U, which would add chord-site requests.
    const { findHebrewNames: _skip, ...base } = createDefaultSongDeps(undefined, blockList, {
      onPause: (site, ms, reason) => logger.info(STAT_SITE, { event: 'paused', site, minutes: Math.round(ms / 60_000), reason }),
    });
    const lrclib = createLrclibSource();
    const sites = (base.chordSources ?? []).filter((s) => !blockList.isBlocked(s.id)).map(({ id, langs }) => ({ id, langs }));

    const checker: SeedChecker = {
      lyrics: async (query) => {
        const { router, state } = recordingLyrics(lrclib);
        // With the cache: a song users already opened complete needs no request at all.
        const song = await getSong({ ...query, lyricsOnly: true }, { ...base, lyrics: router, cache });
        return { song, busy: state.busy };
      },
      chords: async (query, siteId) => {
        let chordAttempts: Awaited<ReturnType<SeedChecker['chords']>>['chordAttempts'] = [];
        const deps: SongServiceDeps = { ...base, onIncomplete: (info) => (chordAttempts = info.chords) };
        const song = await getSong({ ...query, chordsSource: siteId }, deps);
        return { song, chordAttempts };
      },
      // Users asking for the song get this sheet from the cache.
      accepted: async (song, query) => {
        const keys = new Set([songCacheKey(query), songCacheKey(song)]);
        for (const key of keys) await cache.set(key, song).catch((e: unknown) => logger.warn('surprise cache write failed', String(e)));
      },
    };
    const results = await checkSeedRound({ store, deadline: Date.now() + ROUND_MS }, sites, checker);
    logger.info('surprise round checked', { sites: sites.map((s) => s.id), results });
  },
);