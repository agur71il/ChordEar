import { normalizeText, similarity, SourceError } from '@chordear/core';
import { getJson, getText, type HttpOptions } from '../../http';

export interface VideoRequest {
  title: string;
  artist: string;
  durationMs?: number;
}

/** Must match `VideoInfo` in web/src/api/types.ts. */
export interface VideoInfo {
  provider: 'youtube';
  id: string;
  title: string;
  channel?: string;
  durationMs?: number;
  /**
   * Version of the picking rules the stored video was chosen (or replaced) under. Videos stored before the current
   * rules that look live / long are searched again once, from the leftover daily quota (videoFill.ts).
   */
  pick?: number;
}

/** Bumped when the picking rules improve (2: prefer the original recording over live versions and long clips). */
export const PICK_VERSION = 2;

export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const SOURCE_ID = 'youtube';
const RESULTS_URL = 'https://www.youtube.com/results';
const API_URL = 'https://www.googleapis.com/youtube/v3';
/** `sp` filter: videos only. */
const VIDEOS_ONLY = 'EgIQAQ==';
/** Keeps the EU consent interstitial away; sent only to youtube.com. */
const SCRAPE_HEADERS = {
  'Accept-Language': 'en-US,en;q=0.9,he;q=0.8',
  Accept: 'text/html,application/xhtml+xml',
  Cookie: 'CONSENT=YES+cb; SOCS=CAI',
};

/** A live performance: the strongest sign of a non-original recording. Skipped unless the query has the word too. */
const LIVE = [
  'live',
  'live session',
  'in concert',
  'concert',
  'unplugged',
  'session',
  'sessions',
  'tiny desk',
  'live lounge',
  'festival',
  'performance',
  'performs',
  'tour',
  'rehearsal',
  'bootleg',
  'לייב',
  'הופעה',
  'בהופעה',
  'מהופעה',
  'הופעה חיה',
  'מופע',
  'במופע',
  'קונצרט',
  'בקונצרט',
];

/** Other words that mark a non-original recording or not just the song; skipped unless the query has them too. */
const UNWANTED = [
  'cover',
  'karaoke',
  'lyrics',
  'lyric',
  'instrumental',
  'remix',
  'acoustic',
  'reaction',
  'tutorial',
  'lesson',
  'chords',
  'sped up',
  'slowed',
  'nightcore',
  '8d',
  'full album',
  'medley',
  'mashup',
  'extended',
  'interview',
  'documentary',
  'behind the scenes',
  'making of',
  'קאבר',
  'קריוקי',
  'מילים',
  'מחרוזת',
  'אלבום מלא',
  'ראיון',
];

/** Without the song's length, a video longer than this is likely a long clip (intro, skit) or more than the song. */
const LONG_VIDEO_MS = 7 * 60_000;
const VERY_LONG_VIDEO_MS = 10 * 60_000;

/** Parses "4:33" / "1:02:03" to ms. */
export function parseClock(text: string | undefined): number | undefined {
  if (!text || !/^\d+(:\d{1,2}){1,2}$/.test(text.trim())) return undefined;
  return text.trim().split(':').reduce((acc, part) => acc * 60 + Number(part), 0) * 1000;
}

/** Parses an ISO 8601 duration ("PT4M33S", "P1DT2H") to ms. */
export function parseIsoDuration(text: unknown): number | undefined {
  if (typeof text !== 'string') return undefined;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text);
  if (!m) return undefined;
  const [d, h, min, s] = m.slice(1).map((x) => Number(x ?? 0));
  return (((d! * 24 + h!) * 60 + min!) * 60 + s!) * 1000;
}

/** Extracts the JSON object literal assigned by `<marker> = {…}` (string-aware brace matching). */
export function extractJsonAfter(html: string, marker: string): unknown {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const assign = new RegExp(`(?:var\\s+${escaped}|window\\[["']${escaped}["']\\]|\\b${escaped})\\s*=\\s*\\{`).exec(html);
  if (!assign) return undefined;
  const start = assign.index + assign[0].length - 1;
  let depth = 0;
  let inString = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

type Runs = { runs?: { text?: unknown }[]; simpleText?: unknown } | undefined;
const runsText = (t: Runs): string =>
  typeof t?.simpleText === 'string' ? t.simpleText : (t?.runs ?? []).map((r) => (typeof r.text === 'string' ? r.text : '')).join('');

/** `videoRenderer`s of a results page, in page order (a depth-first walk over `ytInitialData`). */
export function parseSearchPage(html: string): VideoInfo[] {
  if (/consent\.youtube\.com|<form[^>]+action="https:\/\/consent\./.test(html) && !html.includes('ytInitialData')) {
    throw new SourceError('rate-limited', `${SOURCE_ID}: consent page`);
  }
  if (/www\.google\.com\/sorry|g-recaptcha|unusual traffic/i.test(html) && !html.includes('ytInitialData')) {
    throw new SourceError('rate-limited', `${SOURCE_ID}: captcha page`);
  }
  const data = extractJsonAfter(html, 'ytInitialData');
  if (!data) throw new SourceError('format-changed', `${SOURCE_ID}: ytInitialData not found`);

  const out: VideoInfo[] = [];
  const seen = new Set<string>();
  const stack: unknown[] = [data];
  let budget = 200_000;
  while (stack.length && budget-- > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    if (typeof node !== 'object' || node === null) continue;
    const r = (node as { videoRenderer?: Record<string, unknown> }).videoRenderer;
    if (r && typeof r === 'object') {
      const id = r.videoId;
      const title = runsText(r.title as Runs).trim();
      if (typeof id === 'string' && VIDEO_ID.test(id) && title && !seen.has(id)) {
        seen.add(id);
        const channel = runsText((r.ownerText ?? r.longBylineText) as Runs).trim();
        const durationMs = parseClock(runsText(r.lengthText as Runs));
        out.push({ provider: 'youtube', id, title, ...(channel ? { channel } : {}), ...(durationMs ? { durationMs } : {}) });
      }
      continue;
    }
    const values = Object.values(node);
    for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
  }
  return out;
}

const hasWord = (text: string, word: string) => ` ${normalizeText(text)} `.includes(` ${normalizeText(word)} `);

/** Score of one result for the song, or null when it is not plausibly the song. */
export function scoreVideo(video: VideoInfo, request: VideoRequest, position: number): number | null {
  const query = `${request.title} ${request.artist}`;
  const videoTitle = normalizeText(video.title);
  const songTitle = normalizeText(request.title);
  const titleMatch = (songTitle.length > 0 && ` ${videoTitle} `.includes(` ${songTitle} `)) || similarity(video.title, request.title) >= 0.5;
  const channel = video.channel ?? '';
  const channelName = channel.replace(/\s*-\s*Topic$/i, '').replace(/vevo$/i, '').trim();
  const artistMatch =
    request.artist.trim() !== '' &&
    (similarity(channelName, request.artist) >= 0.6 ||
      hasWord(channelName, request.artist) ||
      hasWord(request.artist, channelName) ||
      ` ${videoTitle} `.includes(` ${normalizeText(request.artist)} `));

  let durationFit: boolean | undefined;
  if (request.durationMs && video.durationMs) {
    const diff = Math.abs(video.durationMs - request.durationMs);
    durationFit = diff <= Math.max(10_000, request.durationMs * 0.08);
  }
  if (!titleMatch && !(durationFit && (artistMatch || position < 3))) return null;

  let score = (titleMatch ? 2 : 0) + (artistMatch ? 1 : 0);
  // The original recording: the label's "- Topic" channel (album audio) first, then VEVO / "official audio".
  if (/\s-\sTopic$/i.test(channel)) score += 1;
  else if (/vevo$/i.test(channel.replace(/\s/g, ''))) score += 0.8;
  if (/\bofficial\b|רשמי/i.test(video.title)) score += 0.3;
  if (/\baudio\b|אודיו/i.test(video.title) && !UNWANTED.some((w) => hasWord(video.title, w))) score += 0.5;
  if (durationFit === true) score += 1.5;
  if (durationFit === false && request.durationMs && video.durationMs) {
    // Much longer than the song (a clip with an intro or skit, a live jam, several songs): the longer, the lower.
    const longer = (video.durationMs - request.durationMs) / request.durationMs;
    score -= 1.5 + (longer > 0 ? Math.min(2.5, longer * 5) : 0);
  }
  if (durationFit === undefined && video.durationMs && video.durationMs > LONG_VIDEO_MS) {
    score -= video.durationMs > VERY_LONG_VIDEO_MS ? 2.5 : 1;
  }
  if (nonOriginalWord(video.title, query, LIVE)) score -= 3;
  else if (nonOriginalWord(video.title, query, UNWANTED)) score -= 2;
  return score + 0.3 * Math.max(0, 1 - position / 20);
}

const nonOriginalWord = (title: string, query: string, words: readonly string[]) =>
  words.some((w) => hasWord(title, w) && !hasWord(query, w));

/**
 * A stored video that looks like a live version or a long clip of the song (not asked for in its names), or is
 * longer than 10 minutes: worth searching again under the current rules.
 */
export function looksNonOriginal(video: VideoInfo, song: VideoRequest): boolean {
  const query = `${song.title} ${song.artist}`;
  return (
    nonOriginalWord(video.title, query, LIVE) ||
    nonOriginalWord(video.title, query, UNWANTED) ||
    (video.durationMs !== undefined && video.durationMs > VERY_LONG_VIDEO_MS)
  );
}

/** Best official-looking result (duration fit, "- Topic"/VEVO/artist channel, no live/cover/lyrics); null if none fits. */
export function pickVideo(videos: readonly VideoInfo[], request: VideoRequest): VideoInfo | null {
  let best: { video: VideoInfo; score: number } | null = null;
  videos.forEach((video, i) => {
    const score = scoreVideo(video, request, i);
    if (score !== null && (!best || score > best.score)) best = { video, score };
  });
  const picked = (best as { video: VideoInfo } | null)?.video;
  return picked ? { ...picked, pick: PICK_VERSION } : null;
}

/**
 * Versions to choose from: plausible results best first (the one pickVideo would play leads), then the rest in
 * YouTube's order, so a live or cover version the user wants is still listed.
 */
export function rankVideos(videos: readonly VideoInfo[], request: VideoRequest, max = 12): VideoInfo[] {
  const scored = videos.map((video, i) => ({ video, i, score: scoreVideo(video, request, i) }));
  const plausible = scored.filter((s) => s.score !== null).sort((a, b) => b.score! - a.score! || a.i - b.i);
  const rest = scored.filter((s) => s.score === null);
  return [...plausible, ...rest].slice(0, max).map((s) => s.video);
}

const searchQuery = (r: VideoRequest) => `${r.artist} ${r.title}`.replace(/\s+/g, ' ').trim();

/** Scrapes the (video-only) results page; no API key needed. */
export async function scrapeSearch(request: VideoRequest, http: HttpOptions = {}): Promise<VideoInfo[]> {
  const params = new URLSearchParams({ search_query: searchQuery(request), sp: VIDEOS_ONLY });
  const html = await getText(`${RESULTS_URL}?${params}`, SOURCE_ID, { ...http, headers: { ...SCRAPE_HEADERS, ...http.headers } });
  return html ? parseSearchPage(html) : [];
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

interface ApiSearchItem {
  id?: { videoId?: unknown };
  snippet?: { title?: unknown; channelTitle?: unknown };
}

/**
 * YouTube Data API v3: search.list (10 videos) + videos.list for durations. Only videos that may play outside
 * youtube.com (embeddable + syndicated: many label videos refuse embedded playback on phones), and no SafeSearch
 * filtering – band names like "מוניקה סקס" otherwise return nothing; results still have to match the song.
 */
export async function apiSearch(request: VideoRequest, apiKey: string, http: HttpOptions = {}): Promise<VideoInfo[]> {
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    maxResults: '10',
    videoEmbeddable: 'true',
    videoSyndicated: 'true',
    safeSearch: 'none',
    q: searchQuery(request),
    key: apiKey,
  });
  const search = await getJson<{ items?: ApiSearchItem[] }>(`${API_URL}/search?${params}`, SOURCE_ID, http);
  const videos: VideoInfo[] = [];
  for (const item of search?.items ?? []) {
    const id = item.id?.videoId;
    const title = item.snippet?.title;
    if (typeof id !== 'string' || !VIDEO_ID.test(id) || typeof title !== 'string') continue;
    const channel = typeof item.snippet?.channelTitle === 'string' ? decodeHtmlEntities(item.snippet.channelTitle) : '';
    videos.push({ provider: 'youtube', id, title: decodeHtmlEntities(title), ...(channel ? { channel } : {}) });
  }
  if (videos.length === 0) return videos;
  const details = await getJson<{ items?: { id?: unknown; contentDetails?: { duration?: unknown } }[] }>(
    `${API_URL}/videos?${new URLSearchParams({ part: 'contentDetails', id: videos.map((v) => v.id).join(','), key: apiKey })}`,
    SOURCE_ID,
    http,
  );
  const durations = new Map((details?.items ?? []).map((d) => [d.id, parseIsoDuration(d.contentDetails?.duration)]));
  return videos.map((v) => {
    const durationMs = durations.get(v.id);
    return durationMs ? { ...v, durationMs } : v;
  });
}
