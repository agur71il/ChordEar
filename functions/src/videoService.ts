import { apiSearch, pickVideo, scrapeSearch, VIDEO_ID, type VideoInfo, type VideoRequest } from './adapters/video/youtube';
import { CACHE_TTL_MS, songCacheKey, type JsonCache } from './cache';
import type { HttpOptions } from './http';

export type VideoFn = (request: VideoRequest) => Promise<VideoInfo | null>;

export interface VideoServiceOptions {
  /** Persistent cache of found videos (Firestore `videos/{song key}` on Firebase). */
  cache?: JsonCache<VideoInfo>;
  /** YouTube Data API v3 key; without it (or when the API fails) the results page is scraped. */
  apiKey?: string;
  http?: HttpOptions;
  now?: () => number;
  log?: (message: string, data?: unknown) => void;
}

const MISS_TTL_MS = 6 * 60 * 60_000;
const MAX_MEMORY_ENTRIES = 1000;

/** Finds the official audio/video of a song on YouTube; hits are cached 30 days, misses 6 hours (memory only). */
export function createVideoService(options: VideoServiceOptions = {}): VideoFn {
  const { cache, apiKey, now = Date.now, log = () => {} } = options;
  const http: HttpOptions = { timeoutMs: 8000, ...options.http };
  const memory = new Map<string, { at: number; video: VideoInfo | null }>();
  const remember = (key: string, video: VideoInfo | null) => {
    memory.delete(key);
    memory.set(key, { at: now(), video });
    if (memory.size > MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value!);
  };

  return async (request) => {
    const key = songCacheKey({ title: request.title, artist: request.artist });
    const hit = memory.get(key);
    if (hit && now() - hit.at <= (hit.video ? CACHE_TTL_MS : MISS_TTL_MS)) return hit.video;
    if (cache) {
      try {
        const cached = await cache.get(key);
        if (cached && VIDEO_ID.test(cached.id)) {
          remember(key, cached);
          return cached;
        }
      } catch (error) {
        log('video cache failed', String(error));
      }
    }

    let video: VideoInfo | null | undefined;
    if (apiKey) {
      try {
        video = pickVideo(await apiSearch(request, apiKey, http), request);
      } catch (error) {
        log('youtube api failed, scraping', String(error));
      }
    }
    if (video === undefined) video = pickVideo(await scrapeSearch(request, http), request);

    remember(key, video);
    if (video && cache) {
      try {
        await cache.set(key, video);
      } catch (error) {
        log('video cache failed', String(error));
      }
    }
    return video;
  };
}
