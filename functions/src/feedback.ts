import { createHash, randomUUID } from 'node:crypto';
import type { Attempt } from '@chordear/core';
import type { SongData } from './songService';

/** User ratings (1–5); a missing category means "not rated". */
export const RATING_KEYS = ['detection', 'lyrics', 'sync', 'key', 'chords'] as const;
export type RatingKey = (typeof RATING_KEYS)[number];
export type Ratings = Partial<Record<RatingKey, number>>;

export const MAX_FEEDBACK_BYTES = 16 * 1024;
export const MAX_COMMENT_LENGTH = 1000;
const MAX_TEXT = 200;
const MAX_SHORT = 64;
const MAX_CONTEXT_STRING = 500;
const MAX_CONTEXT_ARRAY = 50;
const MAX_CONTEXT_DEPTH = 4;
const CONTEXT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export interface FeedbackSong {
  title: string;
  artist: string;
  lang?: string;
  durationMs?: number;
  synced?: boolean;
  sources: { lyrics?: string; chords?: string };
  lineCount?: number;
  chordLineCount?: number;
}

export type ContextValue = string | number | boolean | null | ContextValue[] | { [key: string]: ContextValue };

/**
 * 'song' = a rating of the song on screen; 'general' = a free comment from the home screen; 'report' = "report a
 * problem" from any screen (comment optional); 'auto' = written by the server itself (a song found but not shown in
 * full), never accepted from clients.
 */
export const FEEDBACK_KINDS = ['song', 'general', 'report'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number] | 'auto';
export const GENERAL_CATEGORIES = ['bug', 'idea', 'missing-song', 'other'] as const;
export type GeneralCategory = (typeof GENERAL_CATEGORIES)[number];

export interface FeedbackRequest {
  kind: FeedbackKind;
  /** General comments only. */
  category?: GeneralCategory;
  ratings: Ratings;
  comment?: string;
  /** Required for song ratings; optional for general comments (the last song opened, if any). */
  song?: FeedbackSong;
  /** Diagnostics collected by the client (recognition, playback, settings, app). */
  context: Record<string, ContextValue>;
  /** Anonymous random id per device (no personal data). */
  deviceId?: string;
  /** Client time of the rating (ISO); differs from the server time when sent from the offline queue. */
  clientTs?: string;
}

/** What gets stored (Firestore `feedback` collection) besides the server timestamp. */
export interface FeedbackRecord extends FeedbackRequest {
  ipHash: string;
  /** What the server cache had for this song when the rating arrived (best effort). */
  server?: { cached: boolean; sources?: { lyrics?: string; chords?: string }; synced?: boolean; lineCount?: number };
}

export interface FeedbackStore {
  /** Saves the record and returns its id. */
  add(record: FeedbackRecord): Promise<string>;
}

/** Used when no database is configured (Vercel): the structured log line is the record. */
export const logOnlyFeedbackStore: FeedbackStore = {
  add: async () => randomUUID(),
};

export function hashIp(ip: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const optText = (v: unknown, max: number): v is string | undefined => v === undefined || (typeof v === 'string' && v.length <= max);

function onlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(obj).every((k) => allowed.includes(k));
}

/** Plain JSON with bounded depth, sizes and Firestore-safe keys; anything else is rejected. */
function isContextValue(value: unknown, depth: number): value is ContextValue {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= MAX_CONTEXT_STRING;
  if (depth >= MAX_CONTEXT_DEPTH) return false;
  if (Array.isArray(value)) return value.length <= MAX_CONTEXT_ARRAY && value.every((v) => isContextValue(v, depth + 1));
  if (isObject(value)) {
    const entries = Object.entries(value);
    return entries.length <= MAX_CONTEXT_ARRAY && entries.every(([k, v]) => CONTEXT_KEY.test(k) && isContextValue(v, depth + 1));
  }
  return false;
}

function parseSong(value: unknown): FeedbackSong | null {
  if (!isObject(value)) return null;
  const allowed = ['title', 'artist', 'lang', 'durationMs', 'synced', 'sources', 'lineCount', 'chordLineCount'];
  if (!onlyKeys(value, allowed)) return null;
  const { title, artist, lang, durationMs, synced, sources = {}, lineCount, chordLineCount } = value;
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_TEXT) return null;
  if (typeof artist !== 'string' || artist.length > MAX_TEXT) return null;
  if (!optText(lang, 8)) return null;
  if (durationMs !== undefined && !isInt(durationMs, 0, 4 * 60 * 60_000)) return null;
  if (synced !== undefined && typeof synced !== 'boolean') return null;
  if (lineCount !== undefined && !isInt(lineCount, 0, 100_000)) return null;
  if (chordLineCount !== undefined && !isInt(chordLineCount, 0, 100_000)) return null;
  if (!isObject(sources) || !onlyKeys(sources, ['lyrics', 'chords'])) return null;
  if (!optText(sources.lyrics, MAX_SHORT) || !optText(sources.chords, MAX_SHORT)) return null;
  return {
    title: title.trim(),
    artist: artist.trim(),
    ...(lang !== undefined ? { lang } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(synced !== undefined ? { synced } : {}),
    sources: {
      ...(sources.lyrics !== undefined ? { lyrics: sources.lyrics } : {}),
      ...(sources.chords !== undefined ? { chords: sources.chords } : {}),
    },
    ...(lineCount !== undefined ? { lineCount } : {}),
    ...(chordLineCount !== undefined ? { chordLineCount } : {}),
  };
}

/**
 * Validates a /feedback body (already size-checked): integer ratings 1–5 or absent, at least one rating
 * or a non-empty comment, capped text lengths and a bounded `context` object. Null when invalid.
 */
export function parseFeedback(body: unknown): FeedbackRequest | null {
  if (
    !isObject(body) ||
    !onlyKeys(body, ['kind', 'category', 'ratings', 'comment', 'song', 'context', 'deviceId', 'clientTs'])
  ) {
    return null;
  }
  const { kind = 'song', category, ratings = {}, comment, song, context = {}, deviceId, clientTs } = body;
  if (!(FEEDBACK_KINDS as readonly unknown[]).includes(kind)) return null;
  const general = kind === 'general';
  const report = kind === 'report';
  if (category !== undefined && (!general || !GENERAL_CATEGORIES.includes(category as GeneralCategory))) return null;
  if (!isObject(ratings) || !onlyKeys(ratings, RATING_KEYS)) return null;
  const parsedRatings: Ratings = {};
  for (const key of RATING_KEYS) {
    const value = ratings[key];
    if (value === undefined || value === null) continue;
    if (!isInt(value, 1, 5)) return null;
    parsedRatings[key] = value;
  }
  if (!optText(comment, MAX_COMMENT_LENGTH)) return null;
  const trimmed = comment?.trim() ?? '';
  // A general comment is the text itself; a problem report may have no text (its context is the report); a song
  // rating needs at least one rating or a comment.
  if (general || report) {
    if ((general && !trimmed) || Object.keys(parsedRatings).length > 0) return null;
  } else if (Object.keys(parsedRatings).length === 0 && !trimmed) {
    return null;
  }
  const parsedSong = song === undefined && (general || report) ? undefined : parseSong(song);
  if (parsedSong === null) return null;
  if (!isObject(context) || !isContextValue(context, 0)) return null;
  if (deviceId !== undefined && (typeof deviceId !== 'string' || !/^[\w-]{1,64}$/.test(deviceId))) return null;
  if (clientTs !== undefined && (typeof clientTs !== 'string' || clientTs.length > 40 || Number.isNaN(Date.parse(clientTs)))) {
    return null;
  }
  return {
    kind: kind as FeedbackKind,
    ...(category !== undefined ? { category: category as GeneralCategory } : {}),
    ratings: parsedRatings,
    ...(trimmed ? { comment: trimmed } : {}),
    ...(parsedSong ? { song: parsedSong } : {}),
    context: context as Record<string, ContextValue>,
    ...(deviceId !== undefined ? { deviceId } : {}),
    ...(clientTs !== undefined ? { clientTs } : {}),
  };
}

/** An identified song served without lyrics or chords, or not found (handlers.ts → automatic report). */
export interface IncompleteSong {
  title: string;
  artist: string;
  missing: 'lyrics' | 'chords' | 'both';
  song?: SongData;
  attempts?: { lyrics: Attempt[]; chords: Attempt[] };
}

/** Firestore fields of an automatic report (kind 'auto') besides the counters/timestamps the store adds. */
export interface AutoReport {
  kind: 'auto';
  category: 'missing-lyrics' | 'missing-chords' | 'not-shown';
  song: FeedbackSong;
  context: { attempts: { lyrics: string[]; chords: string[] }; unavailable?: string[]; chordsUrl?: string };
}

const attemptText = (a: Attempt) => `${a.sourceId}: ${a.outcome}${a.detail ? ` (${a.detail.slice(0, 160)})` : ''}`;

/**
 * One report per song per day: the id is derived from the day and the song, so repeats (any server instance) only
 * bump a counter on the same document instead of adding new ones.
 */
export function autoReport(info: IncompleteSong, now = new Date()): { id: string; report: AutoReport } {
  const key = `${info.artist.trim().toLowerCase()}|${info.title.trim().toLowerCase()}`;
  const id = `auto-${now.toISOString().slice(0, 10)}-${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
  const { song } = info;
  return {
    id,
    report: {
      kind: 'auto',
      category: info.missing === 'both' ? 'not-shown' : info.missing === 'lyrics' ? 'missing-lyrics' : 'missing-chords',
      song: {
        title: info.title.slice(0, MAX_TEXT),
        artist: info.artist.slice(0, MAX_TEXT),
        ...(song
          ? {
              lang: song.lang,
              synced: song.synced,
              sources: {
                ...(song.sources.lyrics ? { lyrics: song.sources.lyrics } : {}),
                ...(song.sources.chords ? { chords: song.sources.chords } : {}),
              },
              lineCount: song.lines.length,
              chordLineCount: song.lines.filter((l) => l.segments.some((s) => s.chord)).length,
            }
          : { sources: {} }),
      },
      context: {
        attempts: {
          lyrics: (info.attempts?.lyrics ?? []).slice(0, 10).map(attemptText),
          chords: (info.attempts?.chords ?? []).slice(0, 10).map(attemptText),
        },
        ...(song?.sources.unavailable?.length ? { unavailable: song.sources.unavailable } : {}),
        ...(song?.sources.chordsUrl ? { chordsUrl: song.sources.chordsUrl } : {}),
      },
    },
  };
}
