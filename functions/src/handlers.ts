import { SourceError } from '@chordear/core';
import { decodeChordsId, MAX_CHORDS_ID_LENGTH } from './adapters/chords/chordsId';
import { LRCLIB_ID } from './adapters/lyrics/lrclib';
import type { RecognitionChain } from './adapters/recognition/chain';
import type { VideoRequest } from './adapters/video/youtube';
import { songCacheKey } from './cache';
import type { CandidatesFn, CandidatesRequest } from './candidatesService';
import {
  hashIp,
  logOnlyFeedbackStore,
  MAX_FEEDBACK_BYTES,
  parseFeedback,
  type FeedbackRecord,
  type FeedbackStore,
  type IncompleteSong,
} from './feedback';
import { RateLimiter } from './rateLimit';
import type { SearchFn, SearchRequest, SearchResult } from './searchService';
import { CHORDS_SOURCE_IDS, getSong, type SongData, type SongRequest, type SongServiceDeps } from './songService';
import { MAX_USAGE_BYTES, parseInstall, parsePlayer, parseUsage, songStat, STAT_INSTALL, STAT_PLAYER, STAT_SONG, STAT_USAGE, type LookupInfo } from './stats';
import type { VideoFn, VideoListFn } from './videoService';

export interface HandlerRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  /** Raw bytes for /recognize; parsed JSON (or raw JSON bytes/text) for /song. */
  body: Buffer | Uint8Array | string | object | null | undefined;
  /** Client IP as seen by the platform; falls back to X-Forwarded-For. */
  ip?: string;
}

export interface HandlerResponse {
  status: number;
  json: unknown;
  headers?: Record<string, string>;
}

export type Handler = (req: HandlerRequest) => Promise<HandlerResponse>;

export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_LENGTH = 200;
const MAX_DURATION_MS = 60 * 60_000;
/** audio/wav (web client), audio/x-wav, audio/mp4, audio/webm, …; Safari may say video/mp4; untyped blobs are octet-stream. */
const AUDIO_TYPE = /^(audio\/[\w.+-]+|video\/(webm|mp4)|application\/octet-stream)\b/i;

export interface HandlerDeps {
  recognizer: RecognitionChain;
  song: SongServiceDeps;
  /** Text search (iTunes + LRCLIB); omitted = 501. */
  search?: SearchFn;
  /** Lyrics/chords candidates for a manual pick; omitted = 501. */
  candidates?: CandidatesFn;
  /** YouTube lookup; omitted = 501. */
  video?: VideoFn;
  /** "Surprise me": random checked songs from the pool; omitted = 501. */
  surprise?: (request: SurpriseRequest) => Promise<SearchResult[]>;
  surpriseLimiter?: RateLimiter;
  /** Called after a song is served (best effort): good songs join the surprise pool. */
  onSongServed?: (song: SongData) => Promise<void>;
  /**
   * Chord sites the server does not ask right now (marked as blocking us, temporarily or permanently). Sent with every
   * song (`blockedSites`) so the app can mark them in the chords-source menu. From memory: no extra read.
   */
  blockedSites?: () => string[];
  /** Called when an identified song is served without lyrics or chords, or not found (best effort): auto report. */
  onSongIncomplete?: (info: IncompleteSong) => Promise<void>;
  /** Called after a song rating is stored (best effort): badly rated songs leave the surprise pool. */
  onSongRated?: (song: { title: string; artist: string }, ratings: { lyrics?: number; chords?: number }) => Promise<void>;
  /** Versions to choose from (`/video` with `list: true`); omitted = empty list. */
  videos?: VideoListFn;
  recognizeLimiter?: RateLimiter;
  songLimiter?: RateLimiter;
  feedbackLimiter?: RateLimiter;
  searchLimiter?: RateLimiter;
  candidatesLimiter?: RateLimiter;
  videoLimiter?: RateLimiter;
  statsLimiter?: RateLimiter;
  /** Where ratings go; default: log only. */
  feedbackStore?: FeedbackStore;
  /** Salt for hashing client IPs in feedback records (never stored raw). */
  ipSalt?: string;
  log?: (message: string, data?: unknown) => void;
}

export interface Handlers {
  recognize: Handler;
  song: Handler;
  feedback: Handler;
  search: Handler;
  candidates: Handler;
  video: Handler;
  surprise: Handler;
  stats: Handler;
}

function header(req: HandlerRequest, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

export function clientIp(req: HandlerRequest): string {
  return req.ip || header(req, 'x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

const error = (status: number, code: string, headers?: Record<string, string>): HandlerResponse => ({
  status,
  json: { error: code },
  ...(headers ? { headers } : {}),
});

function limited(limiter: RateLimiter | undefined, req: HandlerRequest): HandlerResponse | null {
  const waitMs = limiter?.take(clientIp(req)) ?? 0;
  return waitMs > 0 ? error(429, 'rate-limited', { 'Retry-After': String(Math.ceil(waitMs / 1000)) }) : null;
}

function toBytes(body: HandlerRequest['body']): Uint8Array | null {
  if (body instanceof Uint8Array) return body;
  if (typeof body === 'string') return new TextEncoder().encode(body);
  return null;
}

function parseJsonBody(body: HandlerRequest['body']): unknown {
  if (body instanceof Uint8Array || typeof body === 'string') {
    try {
      return JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body));
    } catch {
      return undefined;
    }
  }
  return body;
}

const isText = (v: unknown, allowEmpty: boolean): v is string =>
  typeof v === 'string' && v.length <= MAX_TEXT_LENGTH && (allowEmpty || v.trim().length > 0);

const isDuration = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_DURATION_MS;

const asObject = (body: unknown): Record<string, unknown> | null =>
  typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;

/** `{ title, artist, durationMs? }` shared by /song, /candidates and /video; null when invalid. */
function parseSongNames(body: Record<string, unknown>): CandidatesRequest | null {
  const { title, artist, durationMs } = body;
  if (!isText(title, false) || !isText(artist, true)) return null;
  if (durationMs !== undefined && !isDuration(durationMs)) return null;
  return {
    title: title.trim(),
    artist: artist.trim(),
    ...(durationMs !== undefined ? { durationMs: Math.round(durationMs) } : {}),
  };
}

/** Validates the /song body; returns null when invalid (including a chordsId whose URL is not on its site). */
export function parseSongRequest(body: unknown): SongRequest | null {
  const object = asObject(body);
  const names = object && parseSongNames(object);
  if (!object || !names) return null;
  const { chordsSource, chordsId, lyricsId, lyricsOnly } = object;
  if (lyricsOnly !== undefined && typeof lyricsOnly !== 'boolean') return null;
  if (chordsSource !== undefined && !(CHORDS_SOURCE_IDS as readonly unknown[]).includes(chordsSource)) return null;
  if (chordsId !== undefined && (typeof chordsId !== 'string' || chordsId.length > MAX_CHORDS_ID_LENGTH || !decodeChordsId(chordsId))) {
    return null;
  }
  if (lyricsId !== undefined && (typeof lyricsId !== 'string' || !LRCLIB_ID.test(lyricsId))) return null;
  return {
    ...names,
    ...(chordsSource !== undefined ? { chordsSource: chordsSource as string } : {}),
    ...(chordsId !== undefined ? { chordsId: chordsId as string } : {}),
    ...(lyricsId !== undefined ? { lyricsId: lyricsId as string } : {}),
    ...(lyricsOnly ? { lyricsOnly: true } : {}),
  };
}

/** `{ query?, title?, artist?, lang? }` with a non-empty query or title; null when invalid. */
export function parseSearchRequest(body: unknown): SearchRequest | null {
  const object = asObject(body);
  if (!object) return null;
  const { query, title, artist, lang } = object;
  for (const v of [query, title, artist]) if (v !== undefined && !isText(v, true)) return null;
  if (lang !== undefined && lang !== 'he' && lang !== 'en') return null;
  const q = (query as string | undefined)?.trim() ?? '';
  const t = (title as string | undefined)?.trim() ?? '';
  const a = (artist as string | undefined)?.trim() ?? '';
  if (!q && !t) return null;
  return {
    ...(q ? { query: q } : {}),
    ...(t ? { title: t } : {}),
    ...(a ? { artist: a } : {}),
    ...(lang ? { lang: lang as 'he' | 'en' } : {}),
  };
}

export interface SurpriseRequest {
  lang: 'he' | 'en';
  /** Result ids of the previous draw. */
  exclude: string[];
}

/** `{ lang, exclude? }` (at most 30 short ids: the songs of the draws the device keeps); null when invalid. */
export function parseSurpriseRequest(body: unknown): SurpriseRequest | null {
  const object = asObject(body);
  if (!object || (object.lang !== 'he' && object.lang !== 'en')) return null;
  const exclude = object.exclude ?? [];
  if (!Array.isArray(exclude) || exclude.length > 30 || !exclude.every((id) => typeof id === 'string' && id.length <= 400)) return null;
  return { lang: object.lang, exclude: exclude as string[] };
}

export function parseCandidatesRequest(body: unknown): CandidatesRequest | null {
  const object = asObject(body);
  return object && parseSongNames(object);
}

/** `{ title, artist, durationMs?, list?, exclude?, device? }`; `exclude`: up to 10 video ids that would not play on the device. */
export function parseVideoRequest(body: unknown): (VideoRequest & { list?: boolean; exclude?: string[]; device?: string }) | null {
  const names = parseCandidatesRequest(body);
  if (!names) return null;
  const { list, exclude, device } = body as { list?: unknown; exclude?: unknown; device?: unknown };
  if (list !== undefined && typeof list !== 'boolean') return null;
  if (exclude !== undefined && (!Array.isArray(exclude) || exclude.length > 10 || !exclude.every((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id)))) {
    return null;
  }
  if (device !== undefined && (typeof device !== 'string' || !/^[\w-]{1,64}$/.test(device))) return null;
  return {
    ...names,
    ...(list ? { list } : {}),
    ...(Array.isArray(exclude) && exclude.length ? { exclude: exclude as string[] } : {}),
    ...(device ? { device } : {}),
  };
}

export function createHandlers(deps: HandlerDeps): Handlers {
  const log = deps.log ?? (() => {});

  /** POST + rate limit + JSON validation around one service call. */
  function jsonHandler<Q>(
    name: string,
    limiter: RateLimiter | undefined,
    parse: (body: unknown) => Q | null,
    run: ((query: Q) => Promise<unknown>) | undefined,
  ): Handler {
    return async (req) => {
      if (req.method !== 'POST') return error(405, 'method-not-allowed', { Allow: 'POST' });
      const tooMany = limited(limiter, req);
      if (tooMany) return tooMany;
      const query = parse(parseJsonBody(req.body));
      if (!query) return error(400, 'invalid-request');
      if (!run) return error(501, 'not-implemented');
      try {
        return { status: 200, json: await run(query) };
      } catch (cause) {
        log(`${name} failed`, String(cause));
        return cause instanceof SourceError ? error(502, `${name}-unavailable`) : error(500, 'internal');
      }
    };
  }

  return {
    search: jsonHandler('search', deps.searchLimiter, parseSearchRequest, deps.search && (async (q) => ({ results: await deps.search!(q) }))),
    candidates: jsonHandler('candidates', deps.candidatesLimiter, parseCandidatesRequest, deps.candidates),
    surprise: jsonHandler('surprise', deps.surpriseLimiter, parseSurpriseRequest, deps.surprise && (async (q) => ({ results: await deps.surprise!(q) }))),
    video: jsonHandler(
      'video',
      deps.videoLimiter,
      parseVideoRequest,
      deps.video &&
        (async ({ list, ...q }) => (list ? { videos: deps.videos ? await deps.videos(q) : [] } : { video: await deps.video!(q) })),
    ),

    async recognize(req) {
      if (req.method !== 'POST') return error(405, 'method-not-allowed', { Allow: 'POST' });
      const tooMany = limited(deps.recognizeLimiter, req);
      if (tooMany) return tooMany;

      const contentType = header(req, 'content-type') ?? '';
      if (!AUDIO_TYPE.test(contentType)) return error(415, 'unsupported-media-type');
      const declared = Number(header(req, 'content-length'));
      if (declared > MAX_AUDIO_BYTES) return error(413, 'too-large');
      const audio = toBytes(req.body);
      if (!audio || audio.length === 0) return error(400, 'empty-body');
      if (audio.length > MAX_AUDIO_BYTES) return error(413, 'too-large');

      const mimeType = contentType.split(';')[0]!.trim().toLowerCase();
      try {
        const { match, attempts } = await deps.recognizer.recognize(audio, mimeType);
        log('recognize', {
          attempts,
          found: Boolean(match),
          ...(match
            ? { title: match.title, artist: match.artist, provider: match.provider, ...(match.genre ? { genre: match.genre } : {}) }
            : {}),
          bytes: audio.length,
          ...wavStats(audio),
        });
        if (!match && attempts.length > 0 && !attempts.some((a) => a.outcome === 'not-found')) {
          // The clip's format can't be decoded here (e.g. WebM/Opus without ffmpeg).
          if (attempts.some((a) => a.outcome === 'unsupported-audio')) return error(415, 'unsupported-audio');
          // Every recognizer failed (none answered "no match"): report an outage rather than a miss.
          return error(502, 'recognition-unavailable');
        }
        return {
          status: 200,
          json: {
            match: match
              ? {
                  title: match.title,
                  artist: match.artist,
                  ...(match.durationMs ? { durationMs: match.durationMs } : {}),
                  offsetMs: match.offsetMs,
                  ...(match.provider ? { provider: match.provider } : {}),
                  ...(match.genre ? { genre: match.genre } : {}),
                }
              : null,
          },
        };
      } catch (cause) {
        log('recognize failed', String(cause));
        return error(500, 'internal');
      }
    },

    async song(req) {
      if (req.method !== 'POST') return error(405, 'method-not-allowed', { Allow: 'POST' });
      const tooMany = limited(deps.songLimiter, req);
      if (tooMany) return tooMany;

      const query = parseSongRequest(parseJsonBody(req.body));
      if (!query) return error(400, 'invalid-request');
      const started = Date.now();
      try {
        let attempts: IncompleteSong['attempts'] | undefined;
        let lookup: LookupInfo | undefined;
        const song = await getSong(query, {
          ...deps.song,
          onIncomplete: (info) => {
            attempts = { lyrics: info.lyrics, chords: info.chords };
            deps.song.onIncomplete?.(info);
          },
          // The first call describes the request itself (a retry under other names calls it again).
          onLookup: (info) => {
            lookup ??= info;
          },
        });
        log(STAT_SONG, songStat(query, song, lookup, Date.now() - started));
        // A lyrics-only quick look is not the song the user gets: the full request (with the chords) is the one judged.
        if (song && deps.onSongServed && !query.lyricsOnly) await deps.onSongServed(song).catch((e: unknown) => log('surprise pool failed', String(e)));
        // A song that was identified (title + artist) but is shown without lyrics or chords, or not at all, is reported
        // automatically. A source the user picked by hand (chordsSource / picked sheet or lyrics) is their own choice.
        const missing = !song ? 'both' : !song.sources.lyrics ? 'lyrics' : !song.sources.chords ? 'chords' : null;
        // A lyrics-only request (the app's quick first look) never has chords: the full request is the one judged.
        const picked = query.chordsSource || query.chordsId || query.lyricsId || query.lyricsOnly;
        if (missing && deps.onSongIncomplete && query.artist.trim() && !picked) {
          await deps
            .onSongIncomplete({
              title: query.title,
              artist: query.artist,
              missing,
              ...(song ? { song } : {}),
              ...(attempts ? { attempts } : {}),
            })
            .catch((e: unknown) => log('auto report failed', String(e)));
        }
        if (!song) return error(404, 'not-found');
        const blocked = deps.blockedSites?.() ?? [];
        return { status: 200, json: blocked.length ? { ...song, blockedSites: blocked } : song };
      } catch (cause) {
        log('song failed', String(cause));
        return error(500, 'internal');
      }
    },

    async feedback(req) {
      if (req.method !== 'POST') return error(405, 'method-not-allowed', { Allow: 'POST' });
      const tooMany = limited(deps.feedbackLimiter, req);
      if (tooMany) return tooMany;

      if (Number(header(req, 'content-length')) > MAX_FEEDBACK_BYTES) return error(413, 'too-large');
      const raw = req.body instanceof Uint8Array || typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? null);
      const size = typeof raw === 'string' ? new TextEncoder().encode(raw).length : raw.length;
      if (size > MAX_FEEDBACK_BYTES) return error(413, 'too-large');
      const feedback = parseFeedback(parseJsonBody(req.body));
      if (!feedback) return error(400, 'invalid-request');

      const record: FeedbackRecord = { ...feedback, ipHash: hashIp(clientIp(req), deps.ipSalt ?? 'chordear') };
      // What the server serves for this song if it is still cached (best effort; free-text searches may miss).
      const cache = deps.song.cache;
      const song = feedback.song;
      if (cache && song) {
        try {
          const cached = await cache.get(songCacheKey({ title: song.title, artist: song.artist }));
          record.server = cached
            ? { cached: true, sources: cached.sources, synced: cached.synced, lineCount: cached.lines.length }
            : { cached: false };
        } catch {
          // Diagnostics only.
        }
      }
      try {
        const id = await (deps.feedbackStore ?? logOnlyFeedbackStore).add(record);
        if (song && feedback.kind === 'song' && deps.onSongRated) {
          const { lyrics, chords } = feedback.ratings;
          await deps
            .onSongRated(song, { ...(lyrics !== undefined ? { lyrics } : {}), ...(chords !== undefined ? { chords } : {}) })
            .catch((e: unknown) => log('surprise pool failed', String(e)));
        }
        const context = feedback.context as { origin?: unknown; recognition?: { provider?: unknown }; app?: { version?: unknown } };
        log('feedback', {
          id,
          kind: feedback.kind,
          ...(feedback.category ? { category: feedback.category } : {}),
          ratings: feedback.ratings,
          ...(song
            ? { song: `${song.artist} – ${song.title}`, lang: song.lang, synced: song.synced, sources: song.sources }
            : {}),
          ...(record.server ? { server: record.server } : {}),
          origin: context.origin,
          provider: context.recognition?.provider,
          version: context.app?.version,
          ...(feedback.comment ? { comment: feedback.comment.slice(0, 200) } : {}),
        });
        return { status: 201, json: { id } };
      } catch (cause) {
        log('feedback failed', String(cause));
        return error(500, 'internal');
      }
    },

    // The app's usage report (sendBeacon when the user leaves a song) or a step of installing the app: only logged.
    async stats(req) {
      if (req.method !== 'POST') return error(405, 'method-not-allowed', { Allow: 'POST' });
      const tooMany = limited(deps.statsLimiter, req);
      if (tooMany) return tooMany;
      if (Number(header(req, 'content-length')) > MAX_USAGE_BYTES) return error(413, 'too-large');
      const body = parseJsonBody(req.body);
      const install = parseInstall(body);
      if (install) {
        log(STAT_INSTALL, { ...install, ua: (header(req, 'user-agent') ?? '').slice(0, 200) });
        return { status: 204, json: null };
      }
      const player = parsePlayer(body);
      if (player) {
        log(STAT_PLAYER, { ...player, ua: (header(req, 'user-agent') ?? '').slice(0, 200) });
        return { status: 204, json: null };
      }
      const usage = parseUsage(body);
      if (!usage) return error(400, 'invalid-request');
      log(STAT_USAGE, usage);
      return { status: 204, json: null };
    },
  };
}

/**
 * Default limits per minute per IP: 40 recognitions and 60 song lookups (the web app sends up to 3 clips
 * per listening window, up to 2 windows per listen), 10 feedbacks, 30 searches, 20 candidate and 20 video lookups,
 * 30 usage reports.
 */
export function createDefaultLimiters(): Pick<
  HandlerDeps,
  'recognizeLimiter' | 'songLimiter' | 'feedbackLimiter' | 'searchLimiter' | 'candidatesLimiter' | 'videoLimiter' | 'surpriseLimiter' | 'statsLimiter'
> {
  return {
    recognizeLimiter: new RateLimiter({ capacity: 40, windowMs: 60_000 }),
    songLimiter: new RateLimiter({ capacity: 60, windowMs: 60_000 }),
    feedbackLimiter: new RateLimiter({ capacity: 10, windowMs: 60_000 }),
    searchLimiter: new RateLimiter({ capacity: 30, windowMs: 60_000 }),
    candidatesLimiter: new RateLimiter({ capacity: 20, windowMs: 60_000 }),
    surpriseLimiter: new RateLimiter({ capacity: 30, windowMs: 60_000 }),
    videoLimiter: new RateLimiter({ capacity: 20, windowMs: 60_000 }),
    statsLimiter: new RateLimiter({ capacity: 30, windowMs: 60_000 }),
  };
}

/** CORS: the web app is served same-origin by Firebase Hosting; also allow the project's hosting domains and localhost dev. */
/** Duration and loudness of a 16-bit PCM WAV, for diagnosing "not found" (silent/too quiet mic). {} otherwise. */
export function wavStats(audio: Uint8Array): { seconds?: number; rms?: number; peak?: number } {
  const ascii = (o: number) => String.fromCharCode(audio[o]!, audio[o + 1]!, audio[o + 2]!, audio[o + 3]!);
  if (audio.length < 44 || ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') return {};
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  const rate = view.getUint32(24, true);
  const channels = view.getUint16(22, true) || 1;
  if (view.getUint16(34, true) !== 16 || !rate) return {};
  const samples = Math.floor((audio.length - 44) / 2);
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < samples; i++) {
    const x = view.getInt16(44 + i * 2, true) / 32768;
    sum += x * x;
    peak = Math.max(peak, Math.abs(x));
  }
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return {
    seconds: Math.round((samples / channels / rate) * 100) / 100,
    rms: samples ? round(Math.sqrt(sum / samples)) : 0,
    peak: round(peak),
  };
}

export function isAllowedOrigin(origin: string, projectId: string | undefined, extra: readonly string[] = []): boolean {
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  if (extra.includes(origin)) return true;
  if (!projectId) return false;
  return origin === `https://${projectId}.web.app` || origin === `https://${projectId}.firebaseapp.com`;
}

const ROUTES: readonly (keyof Handlers)[] = ['recognize', 'song', 'feedback', 'search', 'candidates', 'video', 'surprise', 'stats'];

/** `/api/song` via a Hosting rewrite, `/song` when the function URL is called directly. */
export function routeName(path: string): keyof Handlers | null {
  const name = path.split('?')[0]!.replace(/^\/api(?=\/)/, '').replace(/\/+$/, '');
  return ROUTES.find((r) => name === `/${r}`) ?? null;
}

export const isRouteName = (value: unknown): value is keyof Handlers => (ROUTES as readonly unknown[]).includes(value);
