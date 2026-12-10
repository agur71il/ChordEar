import { FieldValue } from 'firebase-admin/firestore';
import { firestore, firestoreBlockedSites } from './db';
import { logger } from 'firebase-functions';
import { onRequest } from 'firebase-functions/v2/https';
import { createItunesAliasFinder } from './adapters/lyrics/itunesAliases';
import { createDefaultRecognitionChain } from './adapters/recognition';
import type { VideoInfo } from './adapters/video/youtube';
import { FirestoreCache } from './cache';
import { createCandidatesService } from './candidatesService';
import { autoReport, type FeedbackStore } from './feedback';
import { createDefaultLimiters, createHandlers, isAllowedOrigin, routeName, type HandlerRequest, type Handlers } from './handlers';
import { createSearchService } from './searchService';
import { createDefaultSongDeps } from './songService';
import { createVideoListService, createVideoService } from './videoService';
import { BlockList } from './blockedSites';
import { addPlayed, addRating, createSurpriseSampler, poolKey } from './surprisePool';
import { FirestorePoolStore } from './surpriseStore';

let handlers: Handlers | undefined;


/** Built on first request so that loading the module (deploy analysis, tests) never touches firebase-admin. */
function getHandlers(): Handlers {
  if (!handlers) {
    const db = firestore;
    const cache = new FirestoreCache(db);
    // `feedback/{auto-id}`; read with `npm run feedback:report` (clients have no access, see firestore.rules).
    const feedbackStore: FeedbackStore = {
      add: async (record) => (await db().collection('feedback').add({ ...record, createdAt: FieldValue.serverTimestamp() })).id,
    };
    const blockList = new BlockList(firestoreBlockedSites(db), {
      onMarked: (id, site) => logger.error('chord site marked as blocking our server: not requested any more', { id, ...site }),
      onError: (e) => logger.warn('blocked sites store failed', String(e)),
    });
    const songDeps = createDefaultSongDeps(cache, blockList);
    const poolStore = new FirestorePoolStore(db);
    const pooled = new Set<string>();
    // The pool's song list is read once per instance (and every few hours), not on every draw.
    const surprise = createSurpriseSampler({ store: poolStore });
    handlers = createHandlers({
      recognizer: createDefaultRecognitionChain(),
      song: {
        ...songDeps,
        onCacheError: (e) => logger.warn('song cache failed', String(e)),
        onIncomplete: (info) => logger.warn('song incomplete', info),
      },
      // Nagnu / E-Chords often block the server: searched only by the song lookup, not on every keystroke search.
      // Unichord is searched in its daily-cached catalog, so it adds no request per search.
      search: createSearchService({
        chordSources: (songDeps.chordSources ?? []).filter((s) => ['tab4u', 'ultimate-guitar', 'unichord'].includes(s.id)),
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
      surprise: ({ lang, exclude }) => surprise(lang, 5, exclude),
      // Songs users play join the pool from the data they were served: no extra request to any site.
      onSongServed: async (song) => {
        const key = poolKey(song.title, song.artist);
        // One pool write per song per server instance is enough.
        if (pooled.has(key)) return;
        pooled.add(key);
        if (pooled.size > 5000) pooled.clear();
        await addPlayed({ store: poolStore }, song);
      },
      onSongRated: (song, ratings) => addRating({ store: poolStore }, song, ratings),
      // Identified songs served without lyrics or chords (or not found): one document per song per day, counting repeats.
      onSongIncomplete: async (info) => {
        const { id, report } = autoReport(info);
        // createdAt = the latest occurrence (the report tool sorts by it); count = occurrences that day.
        await db()
          .collection('feedback')
          .doc(id)
          .set({ ...report, count: FieldValue.increment(1), createdAt: FieldValue.serverTimestamp() }, { merge: true });
      },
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

// The background check of the "Surprise me" seed songs (surpriseJob.ts) is stopped: the seed check is finished (2026-12-07).
// To resume, export checkSurpriseSongs from './surpriseJob' again (it paces every site to 0.5 requests a minute).
