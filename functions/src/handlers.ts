import type { RecognitionChain } from './adapters/recognition/chain';
import { RateLimiter } from './rateLimit';
import { CHORDS_SOURCE_IDS, getSong, type SongRequest, type SongServiceDeps } from './songService';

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
  recognizeLimiter?: RateLimiter;
  songLimiter?: RateLimiter;
  log?: (message: string, data?: unknown) => void;
}

export interface Handlers {
  recognize: Handler;
  song: Handler;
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

/** Validates the /song body; returns null when invalid. */
export function parseSongRequest(body: unknown): SongRequest | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { title, artist, durationMs, chordsSource } = body as Record<string, unknown>;
  if (!isText(title, false) || !isText(artist, true)) return null;
  if (
    durationMs !== undefined &&
    (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0 || durationMs > MAX_DURATION_MS)
  ) {
    return null;
  }
  if (chordsSource !== undefined && !(CHORDS_SOURCE_IDS as readonly unknown[]).includes(chordsSource)) return null;
  return {
    title: title.trim(),
    artist: artist.trim(),
    ...(durationMs !== undefined ? { durationMs: Math.round(durationMs) } : {}),
    ...(chordsSource !== undefined ? { chordsSource: chordsSource as string } : {}),
  };
}

export function createHandlers(deps: HandlerDeps): Handlers {
  const log = deps.log ?? (() => {});

  return {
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
        log('recognize', { attempts, found: Boolean(match), bytes: audio.length, ...wavStats(audio) });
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
      try {
        const song = await getSong(query, deps.song);
        return song ? { status: 200, json: song } : error(404, 'not-found');
      } catch (cause) {
        log('song failed', String(cause));
        return error(500, 'internal');
      }
    },
  };
}

/**
 * Default limits: 40 recognitions and 60 song lookups per minute per IP. The web app sends up to 3 clips
 * per listening window (progressive recognition), up to 2 windows per listen.
 */
export function createDefaultLimiters(): Pick<HandlerDeps, 'recognizeLimiter' | 'songLimiter'> {
  return {
    recognizeLimiter: new RateLimiter({ capacity: 40, windowMs: 60_000 }),
    songLimiter: new RateLimiter({ capacity: 60, windowMs: 60_000 }),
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

/** `/api/song` via a Hosting rewrite, `/song` when the function URL is called directly. */
export function routeName(path: string): keyof Handlers | null {
  const name = path.split('?')[0]!.replace(/^\/api(?=\/)/, '').replace(/\/+$/, '');
  if (name === '/recognize') return 'recognize';
  if (name === '/song') return 'song';
  return null;
}
