import { describe, expect, it, vi } from 'vitest';
import type { VideoInfo } from './adapters/video/youtube';
import { FILL_BUDGET, fillVideos, fillWindow, MAX_UNITS_PER_SONG, SAFETY_MARGIN, SEARCH_UNITS, sinceQuotaReset, youtubeUnitsSince, type FillSong } from './videoFill';

const video = (id: string): VideoInfo => ({ provider: 'youtube', id, title: id });

function setup(
  songCount: number,
  { used = 0, stored = new Set<number>(), now = (): number => 0, deadline = Infinity }: { used?: number; stored?: Set<number>; now?: () => number; deadline?: number } = {},
) {
  const songs: FillSong[] = Array.from({ length: songCount }, (_, i) => ({ rand: (i + 1) / (songCount + 1), title: `t${i}`, artist: 'a' }));
  let cursor = 0;
  const saved: { song: FillSong; video: VideoInfo | null }[] = [];
  const search = vi.fn(async (song: FillSong) => ({ video: song.title === 't1' ? null : video(song.title), units: SEARCH_UNITS }));
  const deps = {
    nextSongs: async (after: number, limit: number) => songs.filter((s) => s.rand > after).slice(0, limit),
    hasVideo: async (song: FillSong) => stored.has(song.rand) || saved.some((s) => s.song === song),
    search,
    save: async (song: FillSong, v: VideoInfo | null) => void saved.push({ song, video: v }),
    cursor: { get: async () => cursor, set: async (r: number) => void (cursor = r) },
    usedUnits: async () => used,
    now,
    deadline,
  };
  return { deps, songs, saved, search, cursor: () => cursor };
}

describe('quota window', () => {
  it('opens in the last hour before midnight Pacific time (10:00 in Israel in winter)', () => {
    const at = (iso: string) => Date.parse(iso);
    expect(sinceQuotaReset(at('2026-12-11T08:00:00Z'))).toBe(0);
    expect(fillWindow(at('2026-12-12T06:59:00Z')).open).toBe(false);
    expect(fillWindow(at('2026-12-12T07:01:00Z')).open).toBe(true);
    expect(fillWindow(at('2026-12-12T07:54:00Z')).open).toBe(true);
    expect(fillWindow(at('2026-12-12T07:56:00Z')).open).toBe(false);
    expect(fillWindow(at('2026-12-12T07:30:00Z'))).toMatchObject({ lastReset: at('2026-12-11T08:00:00Z'), closesAt: at('2026-12-12T07:55:00Z') });
  });
});

describe('fillVideos', () => {
  it('searches songs without a video, stores misses too, and skips songs that have one', async () => {
    const { deps, saved, search, songs, cursor } = setup(4, { stored: new Set([1 / 5]) });
    const result = await fillVideos(deps);
    expect(result).toMatchObject({ checked: 4, searched: 3, found: 2, units: 3 * SEARCH_UNITS, stopped: 'done' });
    expect(search).toHaveBeenCalledTimes(3);
    expect(saved.map((s) => s.video?.id ?? null)).toEqual([null, 't2', 't3']);
    expect(cursor()).toBe(songs[3]!.rand);
  });

  it('stops before the day passes 90% of the free quota, counting users and itself', async () => {
    const used = FILL_BUDGET - SAFETY_MARGIN - MAX_UNITS_PER_SONG - 2 * SEARCH_UNITS;
    const { deps, search, songs, cursor } = setup(10, { used });
    const result = await fillVideos(deps);
    expect(result.stopped).toBe('budget');
    expect(search).toHaveBeenCalledTimes(3);
    expect(result.used + result.units + SAFETY_MARGIN).toBeLessThanOrEqual(FILL_BUDGET);
    // The next run starts with the song it didn't search.
    expect(cursor()).toBe(songs[2]!.rand);
  });

  it('does not search at all when the quota is already near 90% or usage is unknown', async () => {
    const near = setup(3, { used: FILL_BUDGET - 300 });
    expect((await fillVideos(near.deps)).stopped).toBe('budget');
    expect(near.search).not.toHaveBeenCalled();

    const unknown = setup(3);
    unknown.deps.usedUnits = async () => Promise.reject(new Error('monitoring 403'));
    expect((await fillVideos(unknown.deps)).stopped).toBe('error');
    expect(unknown.search).not.toHaveBeenCalled();
  });

  it('stops on the first API error and at the deadline', async () => {
    const failing = setup(3);
    failing.search.mockRejectedValueOnce(new Error('quota exceeded'));
    const result = await fillVideos(failing.deps);
    expect(result).toMatchObject({ stopped: 'error', searched: 0 });
    expect(failing.cursor()).toBe(0);

    let t = 0;
    const late = setup(5, { now: () => (t += 1000), deadline: 2500 });
    expect((await fillVideos(late.deps)).stopped).toBe('deadline');
    expect(late.search).toHaveBeenCalledTimes(2);
  });

  it('starts over from the beginning after the last song, once per run', async () => {
    const { deps, search, songs } = setup(3);
    await deps.cursor.set(songs[1]!.rand);
    const result = await fillVideos(deps);
    expect(search).toHaveBeenCalledTimes(3);
    expect(result.checked).toBe(3);
  });
});

describe('youtubeUnitsSince', () => {
  it('weighs searches 100 units and other calls 1, from Cloud Monitoring', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      Response.json({
        timeSeries: [
          { resource: { labels: { method: 'youtube.api.v3.V3DataSearchService.List' } }, points: [{ value: { int64Value: '7' } }] },
          { resource: { labels: { method: 'youtube.api.v3.V3DataVideoService.List' } }, points: [{ value: { int64Value: '6' } }] },
        ],
      }),
    );
    expect(await youtubeUnitsSince(0, 3_600_000, { project: 'p', token: 't', fetchFn })).toBe(706);
    const url = decodeURIComponent(String(fetchFn.mock.calls[0]![0]));
    expect(url).toContain('youtube.googleapis.com');
    expect(fetchFn.mock.calls[0]![1]?.headers).toEqual({ Authorization: 'Bearer t' });
    await expect(youtubeUnitsSince(0, 1, { project: 'p', token: 't', fetchFn: async () => new Response('', { status: 403 }) })).rejects.toThrow();
  });

  it('counts only 5-minute buckets that end after the quota reset (not the previous quota day)', async () => {
    const reset = Date.parse('2026-12-12T08:00:00Z');
    const point = (end: string, n: number) => ({ interval: { endTime: end }, value: { int64Value: String(n) } });
    const fetchFn = vi.fn(async (_url: string | URL | Request) =>
      Response.json({
        timeSeries: [
          {
            resource: { labels: { method: 'youtube.api.v3.V3DataSearchService.List' } },
            points: [point('2026-12-12T09:05:00Z', 1), point('2026-12-12T08:00:00Z', 62), point('2026-12-12T07:35:00Z', 23)],
          },
        ],
      }),
    );
    expect(await youtubeUnitsSince(reset, Date.parse('2026-12-13T07:19:00Z'), { project: 'p', token: 't', fetchFn })).toBe(100);
    expect(decodeURIComponent(String(fetchFn.mock.calls[0]![0]))).toContain('alignmentPeriod=300s');
  });
});
