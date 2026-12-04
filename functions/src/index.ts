import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onRequest } from 'firebase-functions/v2/https';
import { createDefaultRecognitionChain } from './adapters/recognition';
import { FirestoreCache } from './cache';
import { createDefaultLimiters, createHandlers, isAllowedOrigin, type HandlerRequest, type Handlers } from './handlers';
import { createDefaultSongDeps } from './songService';

let handlers: Handlers | undefined;

/** Built on first request so that loading the module (deploy analysis, tests) never touches firebase-admin. */
function getHandlers(): Handlers {
  if (!handlers) {
    const cache = new FirestoreCache(() => {
      if (getApps().length === 0) initializeApp();
      return getFirestore();
    });
    handlers = createHandlers({
      recognizer: createDefaultRecognitionChain(),
      song: { ...createDefaultSongDeps(cache), onCacheError: (e) => logger.warn('song cache failed', String(e)) },
      ...createDefaultLimiters(),
      log: (message, data) => logger.info(message, data),
    });
  }
  return handlers;
}

/** `/api/song` via the Hosting rewrite, `/song` when the function URL is called directly. */
function route(path: string): keyof Handlers | null {
  const name = path.replace(/^\/api(?=\/)/, '').replace(/\/+$/, '');
  if (name === '/recognize') return 'recognize';
  if (name === '/song') return 'song';
  return null;
}

export const api = onRequest(
  { region: 'europe-west1', memory: '512MiB', timeoutSeconds: 60, maxInstances: 3 },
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

    const name = route(req.path);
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
