import { apiSearch, pickVideo, rankVideos, scrapeSearch, VIDEO_ID, type VideoInfo, type VideoRequest } from './adapters/video/youtube';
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
const LIST_TTL_MS = 30 * 60_000;

export type VideoListFn = (request: VideoRequest) => Promise<VideoInfo[]>;

/**
 * YouTube results via the Data API (with a key), falling back to scraping the results page. A search that finds
 * nothing is repeated with the song title alone: YouTube returns nothing at all for some words (a band named
 * "מוניקה סקס"), and the results still have to match the song and artist.
 */
async function searchYoutube(
  request: VideoRequest,
  apiKey: string | undefined,
  http: HttpOptions,
  log: (message: string, data?: unknown) => void,
): Promise<VideoInfo[]> {
  const found = await searchOnce(request, apiKey, http, log);
  if (found.length > 0 || !request.artist.trim()) return found;
  return searchOnce({ ...request, artist: '' }, apiKey, http, log);
}

async function searchOnce(
  request: VideoRequest,
  apiKey: string | undefined,
  http: HttpOptions,
  log: (message: string, data?: unknown) => void,
): Promise<VideoInfo[]> {
  if (apiKey) {
    try {
      const videos = await apiSearch(request, apiKey, http);
      if (videos.length > 0) return videos;
      // Nothing playable outside YouTube through the API: the results page may still list the song.
    } catch (error) {
      log('youtube api failed, scraping', String(error));
    }
  }
  return scrapeSearch(request, http);
}

/** Versions of a song to choose from for background playback (best first); cached 30 minutes in memory. */
export function createVideoListService(options: VideoServiceOptions = {}): VideoListFn {
  const { apiKey, now = Date.now, log = () => {} } = options;
  const http: HttpOptions = { timeoutMs: 8000, ...options.http };
  const memory = new Map<string, { at: number; videos: VideoInfo[] }>();
  return async (request) => {
    const key = songCacheKey({ title: request.title, artist: request.artist });
    const hit = memory.get(key);
    if (hit && now() - hit.at <= LIST_TTL_MS) return hit.videos;
    const videos = rankVideos(await searchYoutube(request, apiKey, http, log), request);
    memory.delete(key);
    memory.set(key, { at: now(), videos });
    if (memory.size > MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value!);
    return videos;
  };
}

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

    const video = pickVideo(await searchYoutube(request, apiKey, http, log), request);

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
