import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { MemoryCache } from '../../cache';
import { createVideoService } from '../../videoService';
import {
  apiSearch,
  extractJsonAfter,
  looksNonOriginal,
  parseClock,
  parseIsoDuration,
  parseSearchPage,
  PICK_VERSION,
  pickVideo,
  rankVideos,
  scrapeSearch,
  type VideoInfo,
} from './youtube';

const resultsHtml = readFileSync(new URL('./__fixtures__/youtube-results-yellow.html', import.meta.url), 'utf8');
const yellow = { title: 'Yellow', artist: 'Coldplay', durationMs: 269_000 };
const OFFICIAL = 'yKNxeF4KMsY';

const v = (id: string, title: string, channel: string, durationMs?: number): VideoInfo => ({
  provider: 'youtube',
  id,
  title,
  channel,
  ...(durationMs ? { durationMs } : {}),
});

describe('youtube results page (contract)', () => {
  it('parses videoRenderers from ytInitialData in page order', () => {
    const videos = parseSearchPage(resultsHtml);
    expect(videos.length).toBe(10);
    expect(videos[0]).toEqual({ provider: 'youtube', id: OFFICIAL, title: 'Coldplay - Yellow (Official Video)', channel: 'Coldplay', durationMs: 273_000 });
    for (const video of videos) expect(video.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it('picks the official video over lyrics videos and live versions', () => {
    expect(pickVideo(parseSearchPage(resultsHtml), yellow)?.id).toBe(OFFICIAL);
  });

  it('detects consent and captcha pages as rate limiting, and a changed page as format change', () => {
    const consent = '<html><form action="https://consent.youtube.com/save" method="POST"></form></html>';
    expect(() => parseSearchPage(consent)).toThrow(expect.objectContaining({ kind: 'rate-limited' }));
    const sorry = '<html><script src="https://www.google.com/recaptcha/api.js"></script><div class="g-recaptcha"></div>Our systems have detected unusual traffic</html>';
    expect(() => parseSearchPage(sorry)).toThrow(expect.objectContaining({ kind: 'rate-limited' }));
    expect(() => parseSearchPage('<html>nothing</html>')).toThrow(expect.objectContaining({ kind: 'format-changed' }));
  });

  it('sends consent cookie and Accept-Language, videos-only filter', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(resultsHtml));
    await scrapeSearch(yellow, { fetchFn });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe('https://www.youtube.com/results?search_query=Coldplay+Yellow&sp=EgIQAQ%3D%3D');
    expect(init!.headers).toMatchObject({ Cookie: expect.stringContaining('CONSENT=YES+'), 'Accept-Language': expect.any(String) });
  });
});

describe('pickVideo', () => {
  it('prefers "- Topic" and VEVO channels with a fitting duration', () => {
    const videos = [
      v('aaaaaaaaaaa', 'Yellow (Live)', 'Coldplay', 300_000),
      v('bbbbbbbbbbb', 'Yellow', 'Coldplay - Topic', 268_000),
      v('ccccccccccc', 'Coldplay - Yellow (Lyrics)', 'Lyrics Hub', 268_000),
    ];
    expect(pickVideo(videos, yellow)?.id).toBe('bbbbbbbbbbb');
    expect(pickVideo([v('ddddddddddd', 'Coldplay - Yellow', 'ColdplayVEVO', 271_000), ...videos.slice(2)], yellow)?.id).toBe('ddddddddddd');
  });

  it('keeps unwanted versions when the query asks for them', () => {
    const videos = [v('aaaaaaaaaaa', 'Yellow (Live)', 'Coldplay', 300_000), v('bbbbbbbbbbb', 'Yellow', 'Coldplay', 268_000)];
    expect(pickVideo(videos, { title: 'Yellow (Live)', artist: 'Coldplay', durationMs: 300_000 })?.id).toBe('aaaaaaaaaaa');
  });

  it('returns null when nothing is plausibly the song', () => {
    expect(pickVideo([v('aaaaaaaaaaa', 'Cooking pasta', 'Chef', 600_000)], yellow)).toBeNull();
    expect(pickVideo([], yellow)).toBeNull();
  });

  it('prefers the original recording over live performances, even from the artist with a near duration', () => {
    const videos = [
      v('aaaaaaaaaaa', 'Coldplay - Yellow (Live at Glastonbury 2016)', 'Coldplay', 275_000),
      v('bbbbbbbbbbb', 'Coldplay - Yellow | Tiny Desk Concert', 'NPR Music', 270_000),
      v('ccccccccccc', 'שלמה ארצי - ירח בהופעה', 'שלמה ארצי', 270_000),
      v('ddddddddddd', 'Coldplay - Yellow', 'Coldplay', 290_000),
    ];
    expect(pickVideo(videos, yellow)?.id).toBe('ddddddddddd');
    const yareach = { title: 'ירח', artist: 'שלמה ארצי', durationMs: 270_000 };
    expect(pickVideo([videos[2]!, v('eeeeeeeeeee', 'שלמה ארצי - ירח', 'שלמה ארצי', 285_000)], yareach)?.id).toBe('eeeeeeeeeee');
  });

  it('prefers the song-length recording over a long clip, the more so the longer the clip', () => {
    const clip = v('aaaaaaaaaaa', 'Coldplay - Yellow (Official Video)', 'ColdplayVEVO', 420_000);
    const edit = v('bbbbbbbbbbb', 'Coldplay - Yellow (Radio Edit)', 'Coldplay', 230_000);
    expect(pickVideo([clip, edit], yellow)?.id).toBe('bbbbbbbbbbb');
    // Without the song's length: a video over 10 minutes loses to a plain one.
    const long = v('ccccccccccc', 'Coldplay - Yellow (Official Video)', 'Coldplay', 12 * 60_000);
    expect(pickVideo([long, v('ddddddddddd', 'Coldplay - Yellow', 'Coldplay', 270_000)], { title: 'Yellow', artist: 'Coldplay' })?.id).toBe('ddddddddddd');
  });

  it('marks the pick with the rules version and tells live / long stored videos apart', () => {
    expect(pickVideo([v('bbbbbbbbbbb', 'Yellow', 'Coldplay - Topic', 268_000)], yellow)?.pick).toBe(PICK_VERSION);
    expect(looksNonOriginal(v('aaaaaaaaaaa', 'Yellow (Live in Paris)', 'Coldplay'), yellow)).toBe(true);
    expect(looksNonOriginal(v('aaaaaaaaaaa', 'Yellow', 'Coldplay', 11 * 60_000), yellow)).toBe(true);
    expect(looksNonOriginal(v('aaaaaaaaaaa', 'Coldplay - Yellow (Official Video)', 'Coldplay', 273_000), yellow)).toBe(false);
    // A song with the word in its name ("Live Forever") is not a live version.
    expect(looksNonOriginal(v('aaaaaaaaaaa', 'Oasis - Live Forever', 'Oasis'), { title: 'Live Forever', artist: 'Oasis' })).toBe(false);
  });
});

describe('rankVideos', () => {
  it('lists the version pickVideo plays first, other plausible versions next and unrelated results last', () => {
    const videos = [
      v('aaaaaaaaaaa', 'Cooking pasta', 'Chef', 600_000),
      v('bbbbbbbbbbb', 'Yellow (Live)', 'Coldplay', 300_000),
      v('ccccccccccc', 'Yellow', 'Coldplay - Topic', 268_000),
    ];
    expect(rankVideos(videos, yellow).map((x) => x.id)).toEqual(['ccccccccccc', 'bbbbbbbbbbb', 'aaaaaaaaaaa']);
    expect(rankVideos(videos, yellow, 1).map((x) => x.id)).toEqual([pickVideo(videos, yellow)!.id]);
  });
});

describe('helpers', () => {
  it('parses durations', () => {
    expect(parseClock('4:33')).toBe(273_000);
    expect(parseClock('1:02:03')).toBe(3_723_000);
    expect(parseClock('LIVE')).toBeUndefined();
    expect(parseIsoDuration('PT4M33S')).toBe(273_000);
    expect(parseIsoDuration('PT1H')).toBe(3_600_000);
    expect(parseIsoDuration('nope')).toBeUndefined();
  });

  it('extracts the assigned JSON even with braces inside strings', () => {
    expect(extractJsonAfter('<script>var ytInitialData = {"a":"}{\\"","b":{"c":1}};</script>', 'ytInitialData')).toEqual({ a: '}{"', b: { c: 1 } });
    expect(extractJsonAfter('ytInitialData is mentioned; window["ytInitialData"] = {"x":2};', 'ytInitialData')).toEqual({ x: 2 });
  });
});

describe('YouTube Data API', () => {
  const apiFetch = () =>
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/search?')) {
        return Response.json({
          items: [
            { id: { videoId: OFFICIAL }, snippet: { title: 'Coldplay - Yellow (Official Video)', channelTitle: 'Coldplay' } },
            { id: { videoId: 'bad id' }, snippet: { title: 'x', channelTitle: 'y' } },
            { id: { videoId: 'q7mlB-adMBc' }, snippet: { title: 'Coldplay - Yellow (Lyrics) &amp; more', channelTitle: 'Dan &#39;Music&#39;' } },
          ],
        });
      }
      return Response.json({ items: [{ id: OFFICIAL, contentDetails: { duration: 'PT4M33S' } }, { id: 'q7mlB-adMBc', contentDetails: { duration: 'PT4M29S' } }] });
    });

  it('searches and reads durations', async () => {
    const fetchFn = apiFetch();
    const videos = await apiSearch(yellow, 'KEY', { fetchFn });
    expect(videos).toEqual([
      { provider: 'youtube', id: OFFICIAL, title: 'Coldplay - Yellow (Official Video)', channel: 'Coldplay', durationMs: 273_000 },
      { provider: 'youtube', id: 'q7mlB-adMBc', title: 'Coldplay - Yellow (Lyrics) & more', channel: "Dan 'Music'", durationMs: 269_000 },
    ]);
    expect(String(fetchFn.mock.calls[1]![0])).toContain(`id=${OFFICIAL}%2Cq7mlB-adMBc`);
    // Only videos that may play outside youtube.com, without SafeSearch dropping band names like "מוניקה סקס".
    const search = new URL(String(fetchFn.mock.calls[0]![0])).searchParams;
    expect([search.get('videoEmbeddable'), search.get('videoSyndicated'), search.get('safeSearch')]).toEqual(['true', 'true', 'none']);
  });
});

describe('video service', () => {
  it('searches once more, by the song title alone, when the full search finds nothing – and never scrapes then', async () => {
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const query = url.searchParams.get('q') ?? '';
      if (url.pathname.endsWith('/videos')) return Response.json({ items: [{ id: OFFICIAL, contentDetails: { duration: 'PT4M33S' } }] });
      if (query.includes('Coldplay')) return Response.json({ items: [] });
      return Response.json({ items: [{ id: { videoId: OFFICIAL }, snippet: { title: 'Coldplay - Yellow (Official Video)', channelTitle: 'Coldplay' } }] });
    });
    const video = await createVideoService({ apiKey: 'KEY', http: { fetchFn } })(yellow);
    expect(video?.id).toBe(OFFICIAL);
    const urls = fetchFn.mock.calls.map(([input]) => new URL(String(input)));
    expect(urls.every((u) => u.hostname === 'www.googleapis.com')).toBe(true);
    expect(urls.map((u) => u.searchParams.get('q')).filter(Boolean)).toEqual(['Coldplay Yellow', 'Yellow']);
  });

  it('asks YouTube at most twice when nothing is found', async () => {
    const fetchFn = vi.fn(async () => Response.json({ items: [] }));
    expect(await createVideoService({ apiKey: 'KEY', http: { fetchFn } })(yellow)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('uses the API when a key is set and falls back to scraping when it fails', async () => {
    const fetchFn = vi.fn(async (input: string | URL | Request) =>
      String(input).includes('googleapis.com') ? new Response('quota', { status: 403 }) : new Response(resultsHtml),
    );
    const video = await createVideoService({ apiKey: 'KEY', http: { fetchFn } })(yellow);
    expect(video?.id).toBe(OFFICIAL);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('caches hits (persistent + memory) and propagates scrape failures', async () => {
    const cache = new MemoryCache<VideoInfo>();
    const fetchFn = vi.fn(async () => new Response(resultsHtml));
    const find = createVideoService({ cache, http: { fetchFn } });
    const first = await find(yellow);
    expect(await find(yellow)).toEqual(first);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect([...cache.entries.values()]).toEqual([first]);

    const fresh = createVideoService({ cache, http: { fetchFn } });
    expect(await fresh(yellow)).toEqual(first);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const blocked = createVideoService({ http: { fetchFn: async () => new Response('', { status: 429 }) } });
    await expect(blocked(yellow)).rejects.toBeInstanceOf(SourceError);
  });

  it('reports every YouTube search (who, song, units) and nothing for answers from the cache', async () => {
    const cache = new MemoryCache<VideoInfo>();
    const onSearch = vi.fn();
    const fetchFn = vi.fn(async (input: string | URL | Request) =>
      new URL(String(input)).pathname.endsWith('/videos')
        ? Response.json({ items: [{ id: OFFICIAL, contentDetails: { duration: 'PT4M33S' } }] })
        : Response.json({ items: [{ id: { videoId: OFFICIAL }, snippet: { title: 'Coldplay - Yellow (Official Video)', channelTitle: 'Coldplay' } }] }),
    );
    const find = createVideoService({ cache, apiKey: 'KEY', http: { fetchFn }, onSearch });
    await find({ ...yellow, device: 'dev-1' });
    expect(onSearch).toHaveBeenCalledWith({ title: yellow.title, artist: yellow.artist, kind: 'find', device: 'dev-1', apiCalls: 1, scrapes: 0, units: 101, found: true, videoId: OFFICIAL });
    await find({ ...yellow, device: 'dev-2' });
    await createVideoService({ cache, apiKey: 'KEY', http: { fetchFn }, onSearch })(yellow);
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('replaces a stored video that would not play with the next version, and keeps it when there is none', async () => {
    const cache = new MemoryCache<VideoInfo>();
    const v = (id: string): VideoInfo => ({ provider: 'youtube', id, title: 'Coldplay - Yellow', channel: 'Coldplay' });
    const list = vi.fn(async () => [v('aaaaaaaaaaa'), v('bbbbbbbbbbb')]);
    const fetchFn = vi.fn(async () => new Response(resultsHtml));
    const find = createVideoService({ cache, list, http: { fetchFn } });
    const stored = await find(yellow);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const next = await find({ ...yellow, exclude: [stored!.id, 'aaaaaaaaaaa'] });
    expect(next?.id).toBe('bbbbbbbbbbb');
    expect(list).toHaveBeenCalledTimes(1);
    expect(await createVideoService({ cache, http: { fetchFn } })(yellow)).toEqual(next);

    list.mockResolvedValueOnce([v('bbbbbbbbbbb')]);
    expect(await find({ ...yellow, exclude: ['bbbbbbbbbbb'] })).toBeNull();
    expect(await createVideoService({ cache, http: { fetchFn } })(yellow)).toEqual(next);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
