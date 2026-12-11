import type { SyncClock } from '@chordear/core'
import type { SongData } from '../api/types'
import type { SongSession } from '../feedback/context'
import { isStandalone } from '../platform'

/**
 * Anonymous usage statistics of one song view (no personal data: the song, how long it was open and played,
 * the app's random device id). Sent to /api/stats when the user leaves the song or the app goes to the background;
 * the server only writes it to its log (`npm run stats:dashboard` reads it). Must match UsageStat in
 * functions/src/stats.ts.
 */
export interface UsageReport {
  sid: string
  device: string
  title: string
  artist: string
  lang: 'he' | 'en'
  origin: SongSession['origin']
  surprise?: boolean
  genre?: string
  lyrics?: string
  chords?: string
  synced: boolean
  lines: number
  chordLines: number
  openMs: number
  playedMs: number
  maxLine: number
  video?: boolean
  generated?: boolean
  rated?: boolean
  chordsPending?: boolean
  sourceChanges: number
  resyncs: number
  uiLang?: string
  version?: string
  standalone?: boolean
  mobile?: boolean
  end: 'leave' | 'hidden'
}

/** What the song screen shows right now (from App's view). */
export interface UsageView {
  session: SongSession
  song: SongData
  clock: SyncClock
  video?: boolean
  generating?: boolean
  rated?: boolean
  chordsPending?: boolean
}

export interface UsageTrack {
  sid: string
  session: SongSession
  song: SongData
  openMs: number
  playedMs: number
  maxLine: number
  video: boolean
  generated: boolean
  /** Rated during this view (the song may have been rated on an earlier visit). */
  rated: boolean
  ratedBefore: boolean
  chordsPending: boolean
  lastTick: number
  /** openMs at the last report: nothing new to send when unchanged. */
  sentOpenMs: number
}

/** Views shorter than this (a quick look, a mistaken tap) are not reported. */
export const MIN_REPORT_MS = 3000
/** A longer gap between ticks (a frozen background tab, a sleeping phone) counts as this much at most. */
const MAX_TICK_MS = 5000
const MAX_MS = 6 * 3600_000
const MAX_LINES = 5000
const cap = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s)

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export function startTrack(view: UsageView, now: number): UsageTrack {
  return {
    sid: randomId(),
    session: view.session,
    song: view.song,
    openMs: 0,
    playedMs: 0,
    maxLine: 0,
    video: Boolean(view.video),
    generated: Boolean(view.generating),
    rated: false,
    ratedBefore: Boolean(view.rated),
    chordsPending: Boolean(view.chordsPending),
    lastTick: now,
    sentOpenMs: 0,
  }
}

/** The view changed within the same session (chords arrived, another source, video, rating): keep the latest. */
export function updateTrack(track: UsageTrack, view: UsageView): void {
  track.song = view.song
  track.video ||= Boolean(view.video)
  track.generated ||= Boolean(view.generating)
  track.rated ||= Boolean(view.rated) && !track.ratedBefore
}

/** Index of the line at `positionMs` (the last line that started), 0 before the first. */
export function lineAt(lines: readonly { timeMs: number }[], positionMs: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid]!.timeMs <= positionMs) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/** Adds the time since the last tick: open while the page is visible, played while the song's clock also runs. */
export function tick(track: UsageTrack, now: number, state: { visible: boolean; running: boolean; positionMs: number }): void {
  const elapsed = Math.min(Math.max(0, now - track.lastTick), MAX_TICK_MS)
  track.lastTick = now
  if (!state.visible) return
  track.openMs += elapsed
  if (state.running) {
    track.playedMs += elapsed
    track.maxLine = Math.max(track.maxLine, lineAt(track.song.lines, state.positionMs))
  }
}

export interface UsageEnv {
  device: string
  uiLang: string
  version: string
  standalone: boolean
  mobile: boolean
}

export function usageEnv(device: string, uiLang: string): UsageEnv {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  return {
    device,
    uiLang,
    version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    standalone: isStandalone(),
    mobile: /Mobi|Android|iPhone|iPad/i.test(ua),
  }
}

/** The report to send now, or null when the view was too short or nothing changed since the last report. */
export function takeReport(track: UsageTrack, env: UsageEnv, end: UsageReport['end']): UsageReport | null {
  if (track.openMs < MIN_REPORT_MS || track.openMs === track.sentOpenMs) return null
  track.sentOpenMs = track.openMs
  const { song, session } = track
  return {
    sid: track.sid,
    device: env.device,
    title: cap(song.title, 200),
    artist: cap(song.artist, 200),
    lang: song.lang,
    origin: session.origin,
    ...(session.surprise ? { surprise: true } : {}),
    ...(session.genre ? { genre: cap(session.genre, 40) } : {}),
    ...(song.sources.lyrics ? { lyrics: cap(song.sources.lyrics, 32) } : {}),
    ...(song.sources.chords ? { chords: cap(song.sources.chords, 32) } : {}),
    synced: song.synced,
    lines: Math.min(song.lines.length, MAX_LINES),
    chordLines: Math.min(song.lines.filter((l) => l.segments.some((s) => s.chord)).length, MAX_LINES),
    openMs: Math.round(Math.min(track.openMs, MAX_MS)),
    playedMs: Math.round(Math.min(track.playedMs, MAX_MS)),
    maxLine: Math.min(track.maxLine, MAX_LINES),
    ...(track.video ? { video: true } : {}),
    ...(track.generated ? { generated: true } : {}),
    ...(track.rated ? { rated: true } : {}),
    ...(track.chordsPending ? { chordsPending: true } : {}),
    sourceChanges: Math.min(session.chordSourcesTried.length, 100),
    resyncs: Math.min(session.micResyncs.length, 1000),
    uiLang: cap(env.uiLang, 8),
    version: cap(env.version, 40),
    standalone: env.standalone,
    mobile: env.mobile,
    end,
  }
}

export type PostUsage = (report: UsageReport) => void

/** sendBeacon (survives closing the page); text/plain needs no CORS preflight. Fire and forget. */
export function createUsagePoster(baseUrl = ''): PostUsage {
  const url = `${baseUrl.replace(/\/+$/, '')}/api/stats`
  return (report) => {
    const body = JSON.stringify(report)
    try {
      if (typeof navigator !== 'undefined' && navigator.sendBeacon?.(url, new Blob([body], { type: 'text/plain' }))) return
      void fetch(url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {})
    } catch {
      // Statistics are best effort.
    }
  }
}
