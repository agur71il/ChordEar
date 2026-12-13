import { pickVideo, apiSearch, type VideoInfo, type VideoRequest } from './adapters/video/youtube';
import type { HttpOptions } from './http';

/**
 * Proactive YouTube search for "Surprise me" songs that have no video yet, using only what is left of the free daily
 * quota: it runs only in the last hour before the quota resets, and stops before the day's total use (users' searches
 * included) would pass 90% of the free 10,000 units. API only (never the results page); any error stops it.
 */
export const DAILY_UNITS = 10_000;
export const FILL_BUDGET = 0.9 * DAILY_UNITS;
/** Usage data in Cloud Monitoring arrives a few minutes late. */
export const SAFETY_MARGIN = 400;
/** search.list (100) + videos.list (1); a search that finds nothing is repeated once with the title alone. */
export const SEARCH_UNITS = 101;
export const MAX_UNITS_PER_SONG = 2 * SEARCH_UNITS;
/** The window: from 60 to 5 minutes before the reset. */
const WINDOW_START_MS = 60 * 60_000;
const WINDOW_END_MS = 5 * 60_000;
/** Songs looked at per run (each costs one Firestore read): a full pass over the pool takes several days. */
const MAX_CHECKS_PER_RUN = 300;
const DAY_MS = 86_400_000;
const BUCKET_S = 300;

/** Time since the last midnight in Pacific time, when the YouTube quota resets. */
export function sinceQuotaReset(now: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date(now))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, Number(p.value)]),
  ) as { hour: number; minute: number; second: number };
  return ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000 + (now % 1000);
}

/** Whether `now` is in the last hour before the quota resets (and when that window closes). */
export function fillWindow(now: number): { open: boolean; lastReset: number; closesAt: number } {
  const since = sinceQuotaReset(now);
  const nextReset = now - since + DAY_MS;
  const left = nextReset - now;
  return { open: left <= WINDOW_START_MS && left > WINDOW_END_MS, lastReset: now - since, closesAt: nextReset - WINDOW_END_MS };
}

/** Units the project used since `start`: YouTube API requests from Cloud Monitoring (searches 100, others 1). */
export async function youtubeUnitsSince(
  start: number,
  end: number,
  { project, token, fetchFn = fetch }: { project: string; token: string; fetchFn?: typeof fetch },
): Promise<number> {
  const params = new URLSearchParams({
    filter: 'metric.type="serviceruntime.googleapis.com/api/request_count" AND resource.labels.service="youtube.googleapis.com"',
    'interval.startTime': new Date(start).toISOString(),
    'interval.endTime': new Date(end).toISOString(),
    // 5-minute buckets, counting only those that end after `start`: one bucket for the whole span was once answered
    // with the previous quota day's total (the run on 2026-12-13 saw 8,580 units instead of 202 and searched nothing).
    'aggregation.alignmentPeriod': `${BUCKET_S}s`,
    'aggregation.perSeriesAligner': 'ALIGN_SUM',
    'aggregation.crossSeriesReducer': 'REDUCE_SUM',
    'aggregation.groupByFields': 'resource.label.method',
  });
  const res = await fetchFn(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`monitoring ${res.status}`);
  const data = (await res.json()) as {
    timeSeries?: { resource?: { labels?: Record<string, string> }; points?: { interval?: { endTime?: string }; value?: { int64Value?: string } }[] }[];
  };
  let units = 0;
  for (const series of data.timeSeries ?? []) {
    const count = (series.points ?? [])
      .filter((p) => !p.interval?.endTime || Date.parse(p.interval.endTime) > start)
      .reduce((sum, p) => sum + Number(p.value?.int64Value ?? 0), 0);
    units += count * (/Search/i.test(series.resource?.labels?.method ?? '') ? 100 : 1);
  }
  return units;
}

/** Access token of the function's service account (metadata server). */
export async function metadataToken(fetchFn: typeof fetch = fetch): Promise<string> {
  const res = await fetchFn('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' },
  });
  if (!res.ok) throw new Error(`metadata ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

/** API-only search of one song (title-only retry when nothing is found), with the units it used. */
export async function searchVideoApi(request: VideoRequest, apiKey: string, http: HttpOptions = {}) {
  let units = SEARCH_UNITS;
  let video = pickVideo(await apiSearch(request, apiKey, http), request);
  if (!video && request.artist.trim()) {
    units += SEARCH_UNITS;
    video = pickVideo(await apiSearch({ ...request, artist: '' }, apiKey, http), request);
  }
  return { video, units };
}

export interface FillSong {
  rand: number;
  title: string;
  artist: string;
}

export interface VideoFillDeps {
  /** Checked pool songs after `rand` in `rand` order. */
  nextSongs(afterRand: number, limit: number): Promise<FillSong[]>;
  /** A video (or a "none found" mark) is already stored for the song. */
  hasVideo(song: FillSong): Promise<boolean>;
  search(song: FillSong): Promise<{ video: VideoInfo | null; units: number }>;
  /** Stores the video, or a "none found" mark (null) so the song isn't searched again. */
  save(song: FillSong, video: VideoInfo | null): Promise<void>;
  cursor: { get(): Promise<number>; set(rand: number): Promise<void> };
  /** The day's total use so far (all searches, users' included). */
  usedUnits(): Promise<number>;
  now?: () => number;
  deadline: number;
}

export type FillStop = 'budget' | 'deadline' | 'done' | 'error';

export async function fillVideos(deps: VideoFillDeps) {
  const { now = Date.now } = deps;
  const result = { checked: 0, searched: 0, found: 0, units: 0, used: 0, stopped: 'done' as FillStop, error: undefined as string | undefined };
  try {
    result.used = await deps.usedUnits();
  } catch (error) {
    return { ...result, stopped: 'error' as FillStop, error: String(error) };
  }
  let cursor = await deps.cursor.get();
  const start = cursor;
  let wrapped = false;
  try {
    outer: while (result.checked < MAX_CHECKS_PER_RUN) {
      const batch = await deps.nextSongs(cursor, 10);
      if (batch.length === 0) {
        if (wrapped || start === 0) break;
        wrapped = true;
        cursor = 0;
        continue;
      }
      for (const song of batch) {
        // One pass at most per run: back where it started.
        if (wrapped && song.rand > start) break outer;
        if (now() >= deps.deadline) {
          result.stopped = 'deadline';
          break outer;
        }
        result.checked++;
        if (!(await deps.hasVideo(song))) {
          // The next search must leave the day's total below 90% of the quota (with a margin for late data).
          if (result.used + result.units + MAX_UNITS_PER_SONG + SAFETY_MARGIN > FILL_BUDGET) {
            result.stopped = 'budget';
            break outer;
          }
          const { video, units } = await deps.search(song);
          result.searched++;
          result.units += units;
          if (video) result.found++;
          await deps.save(song, video);
        }
        cursor = song.rand;
        if (result.checked >= MAX_CHECKS_PER_RUN) break outer;
      }
    }
  } catch (error) {
    result.stopped = 'error';
    result.error = String(error);
  }
  await deps.cursor.set(cursor);
  return result;
}
