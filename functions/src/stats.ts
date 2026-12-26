import type { Attempt } from '@chordear/core';
import type { SongData, SongRequest } from './songService';

/**
 * Statistics go to the function's log only (Cloud Logging: free at this volume, no Firestore reads or writes).
 * `npm run stats:dashboard` reads them back. Log messages: STAT_SONG (each /song lookup), STAT_USAGE (how a song
 * was used on screen, sent by the app when the user leaves it), STAT_INSTALL (a step of installing the app).
 */
export const STAT_SONG = 'stat song';
export const STAT_USAGE = 'stat usage';
/** One YouTube search: `source` user (with the app's device id) or auto (the proactive search), song, kind, units. */
export const STAT_VIDEO = 'stat video';
/** A song a user was served joined the "Surprise me" pool (`outcome: added`) or approved a waiting seed song. */
export const STAT_POOL = 'stat pool';
export const STAT_INSTALL = 'stat install';
export const STAT_PLAYER = 'stat player';
/** Chord sites: paused, marked (temporarily / permanently), re-checked, unmarked; and the marks after each job run. */
export const STAT_SITE = 'stat site';

export type LookupInfo = { cached: true } | { cached: false; lyrics: Attempt[]; chords: Attempt[] };

/** `tab4u:found`, `nagnu:timeout`, … – skipped sources (blocked / cooling down) are left out. */
const tried = (attempts: Attempt[]) => attempts.filter((a) => a.outcome !== 'skipped').map((a) => `${a.sourceId}:${a.outcome}`);

/** One /song lookup: what was asked, what was served, from where, how long it took. */
export function songStat(query: SongRequest, song: SongData | null, lookup: LookupInfo | undefined, ms: number) {
  const missing = !song ? 'both' : !song.sources.lyrics ? 'lyrics' : !song.sources.chords ? 'chords' : undefined;
  const picked = query.chordsId ? 'sheet' : query.lyricsId ? 'lyrics' : query.chordsSource ? 'source' : undefined;
  return {
    title: song?.title ?? query.title,
    artist: song?.artist ?? query.artist,
    ...(song ? { lang: song.lang } : {}),
    ...(song && (song.title !== query.title || song.artist !== query.artist) ? { asked: `${query.artist} – ${query.title}` } : {}),
    ms: Math.round(ms),
    mode: query.lyricsOnly ? 'quick' : picked ? `picked-${picked}` : query.artist.trim() ? 'full' : 'free-text',
    ...(query.chordsSource ? { chordsSource: query.chordsSource } : {}),
    ...(lookup ? { cached: lookup.cached } : {}),
    found: Boolean(song),
    ...(missing ? { missing } : {}),
    ...(song?.sources.lyrics ? { lyrics: song.sources.lyrics } : {}),
    ...(song?.sources.chords ? { chords: song.sources.chords } : {}),
    ...(song ? { synced: song.synced, lines: song.lines.length } : {}),
    ...(song ? { chordLines: song.lines.filter((l) => l.segments.some((s) => s.chord)).length } : {}),
    ...(song?.sources.unavailable?.length ? { unavailable: song.sources.unavailable } : {}),
    ...(lookup && !lookup.cached ? { lyricsTried: tried(lookup.lyrics), chordsTried: tried(lookup.chords) } : {}),
  };
}

export interface UsageStat {
  /** Random id of this song view; the app may send it more than once (counts grow): the last one wins. */
  sid: string;
  /** The app's anonymous random device id. */
  device: string;
  title: string;
  artist: string;
  lang: 'he' | 'en';
  origin: 'mic' | 'search' | 'recent' | 'favorite';
  surprise?: boolean;
  genre?: string;
  lyrics?: string;
  chords?: string;
  synced: boolean;
  lines: number;
  chordLines: number;
  /** Time the song screen was visible / its clock running (ms). */
  openMs: number;
  playedMs: number;
  /** Furthest line reached (0-based). */
  maxLine: number;
  video?: boolean;
  generated?: boolean;
  rated?: boolean;
  chordsPending?: boolean;
  sourceChanges: number;
  resyncs: number;
  uiLang?: string;
  version?: string;
  standalone?: boolean;
  mobile?: boolean;
  /** 'leave': the user left the song; 'hidden': the app went to the background (may come back). */
  end: 'leave' | 'hidden';
}

export const MAX_USAGE_BYTES = 4096;
const SIX_HOURS = 6 * 3600_000;

type Field = { kind: 'string'; max: number; optional?: boolean; pattern?: RegExp }
  | { kind: 'int'; min: number; max: number; optional?: boolean }
  | { kind: 'bool'; optional?: boolean }
  | { kind: 'enum'; values: readonly string[]; optional?: boolean };

const ID = /^[\w-]{1,64}$/;
const USAGE_FIELDS: Record<keyof UsageStat, Field> = {
  sid: { kind: 'string', max: 64, pattern: ID },
  device: { kind: 'string', max: 64, pattern: ID },
  title: { kind: 'string', max: 200 },
  artist: { kind: 'string', max: 200 },
  lang: { kind: 'enum', values: ['he', 'en'] },
  origin: { kind: 'enum', values: ['mic', 'search', 'recent', 'favorite'] },
  surprise: { kind: 'bool', optional: true },
  genre: { kind: 'string', max: 40, optional: true },
  lyrics: { kind: 'string', max: 32, optional: true },
  chords: { kind: 'string', max: 32, optional: true },
  synced: { kind: 'bool' },
  lines: { kind: 'int', min: 0, max: 5000 },
  chordLines: { kind: 'int', min: 0, max: 5000 },
  openMs: { kind: 'int', min: 0, max: SIX_HOURS },
  playedMs: { kind: 'int', min: 0, max: SIX_HOURS },
  maxLine: { kind: 'int', min: 0, max: 5000 },
  video: { kind: 'bool', optional: true },
  generated: { kind: 'bool', optional: true },
  rated: { kind: 'bool', optional: true },
  chordsPending: { kind: 'bool', optional: true },
  sourceChanges: { kind: 'int', min: 0, max: 100 },
  resyncs: { kind: 'int', min: 0, max: 1000 },
  uiLang: { kind: 'string', max: 8, optional: true },
  version: { kind: 'string', max: 40, optional: true },
  standalone: { kind: 'bool', optional: true },
  mobile: { kind: 'bool', optional: true },
  end: { kind: 'enum', values: ['leave', 'hidden'] },
};

function valid(field: Field, value: unknown): boolean {
  switch (field.kind) {
    case 'string':
      return typeof value === 'string' && value.length <= field.max && (!field.pattern || field.pattern.test(value));
    case 'int':
      return typeof value === 'number' && Number.isInteger(value) && value >= field.min && value <= field.max;
    case 'bool':
      return typeof value === 'boolean';
    case 'enum':
      return typeof value === 'string' && field.values.includes(value);
  }
}

/** The app's usage report; null when anything is missing, malformed, out of range or unknown. */
export function parseUsage(body: unknown): UsageStat | null {
  return parseFields(body, USAGE_FIELDS) && (body as { title: string }).title.trim() ? (body as UsageStat) : null;
}

/** Install steps the app reports (see web/src/hooks/useInstallPrompt.ts). */
export const INSTALL_STAGES = ['offered', 'prompted', 'accepted', 'dismissed', 'error', 'installed', 'hint'] as const;
export const INSTALL_BROWSERS = ['ios', 'samsung', 'chrome', 'firefox', 'android', 'desktop'] as const;

export interface InstallStat {
  kind: 'install';
  stage: (typeof INSTALL_STAGES)[number];
  browser: (typeof INSTALL_BROWSERS)[number];
  device: string;
  error?: string;
  version?: string;
  uiLang?: string;
}

const INSTALL_FIELDS: Record<keyof InstallStat, Field> = {
  kind: { kind: 'enum', values: ['install'] },
  stage: { kind: 'enum', values: INSTALL_STAGES },
  browser: { kind: 'enum', values: INSTALL_BROWSERS },
  device: { kind: 'string', max: 64, pattern: ID },
  error: { kind: 'string', max: 120, optional: true },
  version: { kind: 'string', max: 40, optional: true },
  uiLang: { kind: 'string', max: 8, optional: true },
};

/** A step of installing the app (so failed installs show up in the log); null when malformed. */
export function parseInstall(body: unknown): InstallStat | null {
  return parseFields(body, INSTALL_FIELDS) ? (body as InstallStat) : null;
}

/** What happened when a YouTube video could not play in the app (see web/src/App.tsx playerUnavailable). */
export const PLAYER_OUTCOMES = ['blocked', 'error', 'switched', 'none-left'] as const;

export interface PlayerStat {
  kind: 'player';
  outcome: (typeof PLAYER_OUTCOMES)[number];
  videoId: string;
  title: string;
  /** The YouTube player's error code (101/150/153: embedding not allowed; 5: HTML5 error; 100: not found). */
  code?: number;
  device: string;
  version?: string;
  uiLang?: string;
}

const PLAYER_FIELDS: Record<keyof PlayerStat, Field> = {
  kind: { kind: 'enum', values: ['player'] },
  outcome: { kind: 'enum', values: PLAYER_OUTCOMES },
  videoId: { kind: 'string', max: 64, pattern: ID },
  title: { kind: 'string', max: 120 },
  code: { kind: 'int', min: 0, max: 10_000, optional: true },
  device: { kind: 'string', max: 64, pattern: ID },
  version: { kind: 'string', max: 40, optional: true },
  uiLang: { kind: 'string', max: 8, optional: true },
};

/** A YouTube video that could not play (so it shows up in the log); null when malformed. */
export function parsePlayer(body: unknown): PlayerStat | null {
  return parseFields(body, PLAYER_FIELDS) ? (body as PlayerStat) : null;
}

function parseFields(body: unknown, fields: Record<string, Field>): boolean {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  const object = body as Record<string, unknown>;
  if (Object.keys(object).some((key) => !(key in fields))) return false;
  for (const [key, field] of Object.entries(fields)) {
    const value = object[key];
    if (value === undefined ? !field.optional : !valid(field, value)) return false;
  }
  return true;
}
