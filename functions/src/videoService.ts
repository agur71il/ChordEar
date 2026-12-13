import { apiSearch, PICK_VERSION, pickVideo, rankVideos, scrapeSearch, VIDEO_ID, type VideoInfo, type VideoRequest } from './adapters/video/youtube';
import { CACHE_TTL_MS, songCacheKey, type JsonCache } from './cache';
import type { HttpOptions } from './http';

export type VideoFn = (request: VideoRequest & { exclude?: readonly string[]; device?: string }) => Promise<VideoInfo | null>;

/** One YouTube search made for a request (for the statistics): who asked, for which song, what it cost. */
export interface VideoSearchInfo {
  title: string;
  artist: string;
  /** find: a song's video; replace: another version after one wouldn't play; list: versions for the picker. */
  kind: 'find' | 'replace' | 'list';
  /** The app's random device id, when the app sent it. */
  device?: string;
  /** Data API calls and results-page scrapes made. */
  apiCalls: number;
  scrapes: number;
  /** Quota units: a search 100, the video details 1 (only when the search found videos). The results page: 0. */
  units: number;
  found: boolean;
  videoId?: string;
}

export interface VideoServiceOptions {
  /** Persistent cache of found videos (Firestore `videos/{song key}` on Firebase, kept for good). */
  cache?: JsonCache<VideoInfo>;
  /** Versions of the song (memory-cached), used to replace a video that would not play. */
  list?: VideoListFn;
  /** YouTube Data API v3 key; without it (or when the API fails) the results page is scraped. */
  apiKey?: string;
  http?: HttpOptions;
  now?: () => number;
  log?: (message: string, data?: unknown) => void;
  /** Called after each request that searched YouTube (not for answers from the caches). */
  onSearch?: (info: VideoSearchInfo) => void;
}

const MISS_TTL_MS = 6 * 60 * 60_000;
const MAX_MEMORY_ENTRIES = 1000;
const LIST_TTL_MS = 30 * 60_000;

export type VideoListFn = (request: VideoRequest & { device?: string; reason?: 'replace' }) => Promise<VideoInfo[]>;

interface SearchCount {
  apiCalls: number;
  scrapes: number;
  units: number;
}

/**
 * YouTube results via the Data API (with a key), falling back to scraping the results page only when the API fails.
 * A search that finds nothing is repeated once with the song title alone: YouTube returns nothing at all for some
 * words (a band named "מוניקה סקס"), and the results still have to match the song and artist. At most 2 requests to
 * YouTube per lookup, the second only after an empty answer.
 */
async function searchYoutube(
  request: VideoRequest,
  apiKey: string | undefined,
  http: HttpOptions,
  log: (message: string, data?: unknown) => void,
  count: SearchCount,
): Promise<VideoInfo[]> {
  const found = await searchOnce(request, apiKey, http, log, count);
  if (found.length > 0 || !request.artist.trim()) return found;
  return searchOnce({ ...request, artist: '' }, apiKey, http, log, count);
}

async function searchOnce(
  request: VideoRequest,
  apiKey: string | undefined,
  http: HttpOptions,
  log: (message: string, data?: unknown) => void,
  count: SearchCount,
): Promise<VideoInfo[]> {
  if (apiKey) {
    count.apiCalls++;
    count.units += 100;
    try {
      const videos = await apiSearch(request, apiKey, http);
      if (videos.length) count.units += 1;
      return videos;
    } catch (error) {
      log('youtube api failed, scraping', String(error));
    }
  }
  count.scrapes++;
  return scrapeSearch(request, http);
}

const newCount = (): SearchCount => ({ apiCalls: 0, scrapes: 0, units: 0 });

/** Versions of a song to choose from for background playback (best first); cached 30 minutes in memory. */
export function createVideoListService(options: VideoServiceOptions = {}): VideoListFn {
  const { apiKey, now = Date.now, log = () => {}, onSearch } = options;
  const http: HttpOptions = { timeoutMs: 8000, ...options.http };
  const memory = new Map<string, { at: number; videos: VideoInfo[] }>();
  return async ({ device, reason, ...request }) => {
    const key = songCacheKey({ title: request.title, artist: request.artist });
    const hit = memory.get(key);
    if (hit && now() - hit.at <= LIST_TTL_MS) return hit.videos;
    const count = newCount();
    const videos = rankVideos(await searchYoutube(request, apiKey, http, log, count), request);
    onSearch?.({
      title: request.title,
      artist: request.artist,
      kind: reason ?? 'list',
      ...(device ? { device } : {}),
      ...count,
      found: videos.length > 0,
      ...(videos[0] ? { videoId: videos[0].id } : {}),
    });
    memory.delete(key);
    memory.set(key, { at: now(), videos });
    if (memory.size > MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value!);
    return videos;
  };
}

/**
 * Finds the official audio/video of a song on YouTube. A found video is kept for good (the YouTube search costs a
 * hundredth of the free daily quota, so every song is searched once); misses are remembered 6 hours (memory only).
 * `exclude`: videos that would not play on the user's device – the next version is picked and replaces the stored one.
 */
export function createVideoService(options: VideoServiceOptions = {}): VideoFn {
  const { cache, list, apiKey, now = Date.now, log = () => {}, onSearch } = options;
  const http: HttpOptions = { timeoutMs: 8000, ...options.http };
  const memory = new Map<string, { at: number; video: VideoInfo | null }>();
  const remember = (key: string, video: VideoInfo | null) => {
    memory.delete(key);
    memory.set(key, { at: now(), video });
    if (memory.size > MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value!);
  };

  return async ({ exclude = [], device, ...request }) => {
    const key = songCacheKey({ title: request.title, artist: request.artist });
    const usable = (video: VideoInfo | null | undefined): video is VideoInfo => !!video && !exclude.includes(video.id);
    const hit = memory.get(key);
    if (hit && now() - hit.at <= (hit.video ? CACHE_TTL_MS : MISS_TTL_MS) && (hit.video === null ? exclude.length === 0 : usable(hit.video))) {
      return hit.video;
    }
    if (cache) {
      try {
        const cached = await cache.get(key);
        if (cached && VIDEO_ID.test(cached.id) && usable(cached)) {
          remember(key, cached);
          return cached;
        }
      } catch (error) {
        log('video cache failed', String(error));
      }
    }

    let video: VideoInfo | null;
    if (exclude.length > 0 && list) {
      // The list service reports its own search (kind 'replace'); a cached list costs nothing.
      video = (await list({ ...request, ...(device ? { device } : {}), reason: 'replace' })).find(usable) ?? null;
    } else {
      const count = newCount();
      const videos = await searchYoutube(request, apiKey, http, log, count);
      video = exclude.length > 0 ? (rankVideos(videos, request).find(usable) ?? null) : pickVideo(videos, request);
      onSearch?.({
        title: request.title,
        artist: request.artist,
        kind: exclude.length > 0 ? 'replace' : 'find',
        ...(device ? { device } : {}),
        ...count,
        found: Boolean(video),
        ...(video ? { videoId: video.id } : {}),
      });
    }

    // Marked with the rules it was chosen under, so the background job never searches it again.
    if (video && !video.pick) video = { ...video, pick: PICK_VERSION };
    // A replacement that found nothing leaves the stored video for other devices (it may play there).
    if (video || exclude.length === 0) remember(key, video);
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
