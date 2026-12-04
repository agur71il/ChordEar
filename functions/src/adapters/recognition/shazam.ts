import { randomUUID } from 'node:crypto';
import { SourceError } from '@chordear/core';
import { getJson, type HttpOptions } from '../../http';
import { decodeWithFfmpeg, needsFfmpeg, PCM_SAMPLE_RATE } from './audio';
import { postJson } from './post';
import type { RecognitionMatch, Recognizer } from './types';

export interface ShazamSignature {
  uri: string;
  samplems: number;
}

export interface ShazamResponse {
  matches?: { id: string; offset: number; timeskew?: number; frequencyskew?: number }[];
  track?: {
    key?: string;
    title?: string;
    subtitle?: string;
    isrc?: string;
    sections?: { type?: string; metadata?: { title?: string; text?: string }[] }[];
    hub?: { actions?: { type?: string; id?: string }[] };
  };
  retryms?: number;
}

/** Shazam signatures cover at most ~12 s; we always sign from the clip start so `offset` refers to it. */
const MAX_SIGNATURE_SECONDS = 12;
const BASE_URL = 'https://amp.shazam.com/discovery/v5/en/US/android/-/tag';
const QUERY = 'sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3';

export interface SignatureOptions {
  decodePcm?: (audio: Uint8Array) => Promise<Float32Array>;
}

/**
 * Builds a Shazam fingerprint with shazamio-core (Rust/WASM port of SongRec). Its built-in decoder handles
 * WAV/MP3/MP4-AAC/FLAC/Ogg-Vorbis; WebM/Opus (Chrome/Firefox MediaRecorder) is decoded with ffmpeg first.
 */
export async function createShazamSignature(
  audio: Uint8Array,
  mimeType: string,
  { decodePcm = (a) => decodeWithFfmpeg(a, { maxSeconds: MAX_SIGNATURE_SECONDS }) }: SignatureOptions = {},
): Promise<ShazamSignature | null> {
  const { DecodedSignature, recognizeBytes } = await import('shazamio-core');
  if (!needsFfmpeg(audio, mimeType)) {
    try {
      const signatures = recognizeBytes(audio, 0, MAX_SIGNATURE_SECONDS);
      const first = signatures[0];
      const result = first ? { uri: first.uri, samplems: first.samplems } : null;
      signatures.forEach((s) => s.free());
      if (result) return result;
    } catch {
      // Unsupported by the WASM decoder: fall through to ffmpeg.
    }
  }
  const pcm = await decodePcm(audio);
  if (pcm.length < PCM_SAMPLE_RATE) return null;
  const signature = DecodedSignature.new(pcm.subarray(0, MAX_SIGNATURE_SECONDS * PCM_SAMPLE_RATE), PCM_SAMPLE_RATE, 1);
  try {
    return { uri: signature.uri, samplems: signature.samplems };
  } finally {
    signature.free();
  }
}

export function toRecognitionMatch(response: ShazamResponse): RecognitionMatch | null {
  if (!Array.isArray(response.matches)) throw new SourceError('format-changed', 'shazam: missing matches');
  const match = response.matches[0];
  const track = response.track;
  if (!match || !track) return null;
  if (typeof track.title !== 'string' || typeof track.subtitle !== 'string' || typeof match.offset !== 'number') {
    throw new SourceError('format-changed', 'shazam: unexpected track shape');
  }
  const song = track.sections?.find((s) => s.type === 'SONG');
  const album = song?.metadata?.find((m) => m.title === 'Album')?.text;
  return {
    title: track.title,
    artist: track.subtitle,
    ...(album ? { album } : {}),
    ...(track.isrc ? { isrc: track.isrc } : {}),
    offsetMs: Math.max(0, Math.round(match.offset * 1000)),
    provider: 'shazam',
  };
}

/** Apple Music track id from the Shazam hub, used to look up the duration (Shazam itself doesn't return it). */
export function appleMusicId(response: ShazamResponse): string | undefined {
  return response.track?.hub?.actions?.find((a) => a.type === 'applemusicplay' && a.id)?.id;
}

/** Free, keyless iTunes Lookup API. Best effort: any failure just leaves the duration unknown. */
async function lookupDurationMs(trackId: string, http: HttpOptions): Promise<number | undefined> {
  try {
    const data = await getJson<{ results?: { trackTimeMillis?: number }[] }>(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(trackId)}`,
      'itunes',
      { timeoutMs: 4000, ...http },
    );
    const ms = data?.results?.[0]?.trackTimeMillis;
    return typeof ms === 'number' && ms > 0 ? ms : undefined;
  } catch {
    return undefined;
  }
}

export interface ShazamOptions extends HttpOptions {
  sign?: (audio: Uint8Array, mimeType: string) => Promise<ShazamSignature | null>;
  timezone?: string;
  now?: () => number;
  /** Fetch the track duration from the iTunes Lookup API (default true). */
  lookupDuration?: boolean;
}

/** Unofficial Shazam "tag" endpoint (the one the mobile apps use), as in SongRec / shazamio. Free, no key. */
export function createShazamRecognizer(options: ShazamOptions = {}): Recognizer {
  const { sign = createShazamSignature, timezone = 'Europe/London', now = Date.now, lookupDuration = true, ...http } =
    options;
  return {
    id: 'shazam',
    async recognize(audio, mimeType) {
      const signature = await sign(audio, mimeType);
      if (!signature) return null;
      const url = `${BASE_URL}/${randomUUID().toUpperCase()}/${randomUUID().toUpperCase()}?${QUERY}`;
      const body = JSON.stringify({ timezone, signature, timestamp: now(), context: {}, geolocation: {} });
      const response = await postJson<ShazamResponse>(url, body, 'shazam', {
        ...http,
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'en',
          'X-Shazam-Platform': 'IPHONE',
          'X-Shazam-AppVersion': '14.1.0',
        },
      });
      const match = toRecognitionMatch(response);
      const trackId = appleMusicId(response);
      if (match && lookupDuration && trackId) {
        const durationMs = await lookupDurationMs(trackId, http);
        if (durationMs) match.durationMs = durationMs;
      }
      return match;
    },
  };
}
