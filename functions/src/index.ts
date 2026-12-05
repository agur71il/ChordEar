import { getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onRequest } from 'firebase-functions/v2/https';
import { createItunesAliasFinder } from './adapters/lyrics/itunesAliases';
import { createDefaultRecognitionChain } from './adapters/recognition';
import type { VideoInfo } from './adapters/video/youtube';
import { FirestoreCache } from './cache';
import { createCandidatesService } from './candidatesService';
import type { FeedbackStore } from './feedback';
import { createDefaultLimiters, createHandlers, isAllowedOrigin, routeName, type HandlerRequest, type Handlers } from './handlers';
import { createSearchService } from './searchService';
import { createDefaultSongDeps } from './songService';
import { createVideoListService, createVideoService } from './videoService';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { SlidingWindowLimiter, setOutboundLimiter } from './hostLimiter';
import { addPlayed, addRating, checkNextSeed, poolKey, sampleSurprise, seedPool } from './surprisePool';
import { MAX_SEED_SONGS, SEED_VERSION, seedSongs } from './surpriseSeed';
import { FirestorePoolStore } from './surpriseStore';
import { getSong } from './songService';
import type { Attempt } from '@chordear/core';

let handlers: Handlers | undefined;

const firestore = () => {
  if (getApps().length === 0) initializeApp();
  return getFirestore();
};

/** Built on first request so that loading the module (deploy analysis, tests) never touches firebase-admin. */
function getHandlers(): Handlers {
  if (!handlers) {
    const db = firestore;
    const cache = new FirestoreCache(db);
    // `feedback/{auto-id}`; read with `npm run feedback:report` (clients have no access, see firestore.rules).
    const feedbackStore: FeedbackStore = {
      add: async (record) => (await db().collection('feedback').add({ ...record, createdAt: FieldValue.serverTimestamp() })).id,
    };
    const songDeps = createDefaultSongDeps(cache);
    const poolStore = new FirestorePoolStore(db);
    const pooled = new Set<string>();
    handlers = createHandlers({
      recognizer: createDefaultRecognitionChain(),
      song: {
        ...songDeps,
        onCacheError: (e) => logger.warn('song cache failed', String(e)),
        onIncomplete: (info) => logger.warn('song incomplete', info),
      },
      // Nagnu / E-Chords often block the server: searched only by the song lookup, not on every keystroke search.
      search: createSearchService({
        chordSources: (songDeps.chordSources ?? []).filter((s) => s.id === 'tab4u' || s.id === 'ultimate-guitar'),
      }),
      candidates: createCandidatesService({ chordSources: songDeps.chordSources ?? [], findAliases: createItunesAliasFinder() }),
      video: createVideoService({
        cache: new FirestoreCache<VideoInfo>(db, { collection: 'videos' }),
        ...(process.env.YOUTUBE_API_KEY ? { apiKey: process.env.YOUTUBE_API_KEY } : {}),
        log: (message, data) => logger.warn(message, data),
      }),
      videos: createVideoListService({
        ...(process.env.YOUTUBE_API_KEY ? { apiKey: process.env.YOUTUBE_API_KEY } : {}),
        log: (message, data) => logger.warn(message, data),
      }),
      ...createDefaultLimiters(),
      surprise: ({ lang, exclude }) => sampleSurprise({ store: poolStore }, lang, 5, exclude),
      onSongServed: async (song) => {
        const key = poolKey(song.title, song.artist);
        // One pool write per song per server instance is enough.
        if (pooled.has(key)) return;
        pooled.add(key);
        if (pooled.size > 5000) pooled.clear();
        await addPlayed({ store: poolStore }, song);
      },
      onSongRated: (song, ratings) => addRating({ store: poolStore }, song, ratings),
      feedbackStore,
      ipSalt: process.env.FEEDBACK_IP_SALT || process.env.GCLOUD_PROJECT || 'chordear',
      log: (message, data) => logger.info(message, data),
    });
  }
  return handlers;
}

export const api = onRequest(
  { region: 'me-west1', memory: '512MiB', timeoutSeconds: 60, maxInstances: 3 },
  async (req, res) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin, process.env.GCLOUD_PROJECT)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', 'POST');
      res.set('Access-Control-Allow-Headers', 'Content-Type');
      res.set('Access-Control-Max-Age', '3600');
      res.status(204).send('');
      return;
    }

    const name = routeName(req.path);
    if (!name) {
      res.status(404).json({ error: 'not-found' });
      return;
    }
    const request: HandlerRequest = {
      method: req.method,
      headers: req.headers,
      // The framework parses JSON into req.body; audio is only available as rawBody.
      body: name === 'recognize' ? req.rawBody : (req.body ?? req.rawBody),
      ...(req.ip ? { ip: req.ip } : {}),
    };
    const response = await getHandlers()[name](request);
    res.set('Cache-Control', 'no-store');
    for (const [key, value] of Object.entries(response.headers ?? {})) res.set(key, value);
    res.status(response.status).json(response.json);
  },
);

/** At most 3 requests per site in any minute (the run spacing below keeps runs at least 100 s apart). */
const CHECK_LIMIT_PER_MINUTE = 3;
const CHECK_JITTER_MS = 20_000;

/**
 * Background check of the "Surprise me" seed songs: every 2 minutes (after a random 0-20 s delay) one waiting song is
 * looked up like a user would (filling the song cache too). Each run makes about 2-3 requests per site, so a site sees
 * about 1-1.5 requests a minute on average and never more than 3 in a minute. The first run imports the seed list.
 */
export const checkSurpriseSongs = onSchedule(
  { schedule: 'every 2 minutes', region: 'me-west1', timeoutSeconds: 90, memory: '512MiB', maxInstances: 1, retryCount: 0 },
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
      const song = await getSong(query, { ...deps, onIncomplete: (info) => (chordAttempts = info.chords) });
      return { song, chordAttempts };
    });
    if (result) logger.info('surprise song checked', result);
  },
);