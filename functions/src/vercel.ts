import type { IncomingMessage, ServerResponse } from 'node:http';
import { createItunesAliasFinder } from './adapters/lyrics/itunesAliases';
import { createDefaultRecognitionChain } from './adapters/recognition';
import type { VideoInfo } from './adapters/video/youtube';
import { MemoryCache } from './cache';
import { createCandidatesService } from './candidatesService';
import { createDefaultLimiters, createHandlers, isAllowedOrigin, isRouteName, MAX_AUDIO_BYTES, routeName, type Handlers } from './handlers';
import { createSearchService } from './searchService';
import { createDefaultSongDeps } from './songService';
import { createVideoService } from './videoService';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID ?? 'chordear';
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

let handlers: Handlers | undefined;

function getHandlers(): Handlers {
  if (!handlers) {
    const songDeps = createDefaultSongDeps(new MemoryCache());
    handlers = createHandlers({
      recognizer: createDefaultRecognitionChain(),
      // Lives as long as the warm instance; enough to avoid re-scraping the same song repeatedly.
      song: { ...songDeps, onCacheError: (e) => console.warn('song cache failed', e) },
      search: createSearchService(),
      candidates: createCandidatesService({ chordSources: songDeps.chordSources ?? [], findAliases: createItunesAliasFinder() }),
      video: createVideoService({
        cache: new MemoryCache<VideoInfo>(),
        ...(process.env.YOUTUBE_API_KEY ? { apiKey: process.env.YOUTUBE_API_KEY } : {}),
        log: (message, data) => console.warn(message, data ?? ''),
      }),
      ...createDefaultLimiters(),
      // No database on Vercel: feedback is only logged (the default store).
      ipSalt: process.env.FEEDBACK_IP_SALT || PROJECT_ID,
      log: (message, data) => console.log(message, JSON.stringify(data ?? {})),
    });
  }
  return handlers;
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > limit) return null;
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function send(res: ServerResponse, status: number, json: unknown, headers: Record<string, string> = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(json));
}

/** Route from the `route` query param (set by the Vercel rewrite) or from the original path. */
export function vercelRoute(url: string): keyof Handlers | 'health' | null {
  const query = new URLSearchParams(url.split('?')[1] ?? '').get('route');
  if (query === 'health' || isRouteName(query)) return query;
  return routeName(url);
}

/** Node (req, res) handler used by the Vercel deployment (no Blaze plan needed). */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin, PROJECT_ID, EXTRA_ORIGINS)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '3600');
    res.statusCode = 204;
    res.end();
    return;
  }

  const name = vercelRoute(req.url ?? '/');
  if (name === 'health') return send(res, 200, { ok: true, service: 'chordear-api' });
  if (!name) return send(res, 404, { error: 'not-found' });

  const body = await readBody(req, MAX_AUDIO_BYTES + 1024);
  if (body === null) return send(res, 413, { error: 'too-large' });

  try {
    const response = await getHandlers()[name]({
      method: req.method ?? 'GET',
      headers: req.headers,
      body,
    });
    send(res, response.status, response.json, response.headers);
  } catch (error) {
    console.error('unhandled', error);
    send(res, 500, { error: 'server' });
  }
}
