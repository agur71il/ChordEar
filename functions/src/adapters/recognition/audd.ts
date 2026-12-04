import { SourceError } from '@chordear/core';
import type { HttpOptions } from '../../http';
import { postJson } from './post';
import type { RecognitionMatch, Recognizer } from './types';

export interface AuddResult {
  artist?: string;
  title?: string;
  album?: string;
  release_date?: string;
  label?: string;
  timecode?: string;
  song_link?: string;
}

export interface AuddResponse {
  status?: 'success' | 'error';
  result?: AuddResult | null;
  error?: { error_code?: number; error_message?: string };
}

const API_URL = 'https://api.audd.io/';
/** 900 invalid token, 901 no token + limit reached, 902 token limit reached. */
const LIMIT_CODES = new Set([900, 901, 902]);
/** 300: fingerprinting failed, usually because the clip is too short/quiet — i.e. nothing to match. */
const NO_FINGERPRINT_CODE = 300;

/** "mm:ss" or "h:mm:ss" → ms. */
export function parseTimecode(timecode: string): number {
  const parts = timecode.trim().split(':');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) {
    throw new SourceError('format-changed', `audd: unexpected timecode "${timecode}"`);
  }
  return Math.round(parts.reduce((acc, p) => acc * 60 + Number(p), 0) * 1000);
}

export function toRecognitionMatch(response: AuddResponse): RecognitionMatch | null {
  if (response.status === 'error') {
    const code = response.error?.error_code;
    const message = `audd: error ${code}: ${response.error?.error_message ?? ''}`.trim();
    if (code === NO_FINGERPRINT_CODE) return null;
    if ((code !== undefined && LIMIT_CODES.has(code)) || /limit/i.test(message)) {
      throw new SourceError('rate-limited', message);
    }
    throw new SourceError('transient', message);
  }
  if (response.status !== 'success') throw new SourceError('format-changed', 'audd: missing status');
  const result = response.result;
  if (!result) return null;
  if (typeof result.title !== 'string' || typeof result.artist !== 'string') {
    throw new SourceError('format-changed', 'audd: unexpected result shape');
  }
  return {
    title: result.title,
    artist: result.artist,
    ...(result.album ? { album: result.album } : {}),
    offsetMs: result.timecode ? parseTimecode(result.timecode) : 0,
    provider: 'audd',
  };
}

function fileName(mimeType: string): string {
  if (/webm/i.test(mimeType)) return 'clip.webm';
  if (/mp4|aac|m4a/i.test(mimeType)) return 'clip.m4a';
  if (/ogg|opus/i.test(mimeType)) return 'clip.ogg';
  if (/wav/i.test(mimeType)) return 'clip.wav';
  if (/mpeg|mp3/i.test(mimeType)) return 'clip.mp3';
  return 'clip.bin';
}

export interface AuddOptions extends HttpOptions {
  /** Defaults to env `AUDD_API_TOKEN`, else AudD's shared 'test' token (a handful of requests/day). */
  apiToken?: string;
}

/** AudD standard endpoint: accepts the raw MediaRecorder upload, no decoding needed. */
export function createAuddRecognizer(options: AuddOptions = {}): Recognizer {
  const { apiToken = process.env.AUDD_API_TOKEN || 'test', ...http } = options;
  return {
    id: 'audd',
    async recognize(audio, mimeType) {
      const form = new FormData();
      form.set('api_token', apiToken);
      form.set('file', new Blob([audio.slice()], { type: mimeType }), fileName(mimeType));
      const response = await postJson<AuddResponse>(API_URL, form, 'audd', http);
      return toRecognitionMatch(response);
    },
  };
}
