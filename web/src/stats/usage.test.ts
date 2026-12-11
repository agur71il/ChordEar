import { SyncClock } from '@chordear/core'
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SongData } from '../api/types'
import { newSession } from '../feedback/context'
import { lineAt, MIN_REPORT_MS, startTrack, takeReport, tick, type UsageReport, type UsageView } from './usage'
import { useUsageStats } from './useUsageStats'

const song: SongData = {
  title: 'Yellow',
  artist: 'Coldplay',
  lang: 'en',
  synced: true,
  lines: [0, 10_000, 20_000, 30_000].map((timeMs, i) => ({
    timeMs,
    text: `line ${i}`,
    segments: i < 2 ? [{ text: `line ${i}`, chord: 'G' }] : [{ text: `line ${i}` }],
    matched: true,
  })),
  sources: { lyrics: 'lrclib', chords: 'tab4u' },
}
const env = { device: 'dev-1', uiLang: 'he', version: '1.2.3', standalone: false, mobile: true }

describe('usage track', () => {
  it('finds the line at a position', () => {
    expect(lineAt(song.lines, -5)).toBe(0)
    expect(lineAt(song.lines, 10_000)).toBe(1)
    expect(lineAt(song.lines, 99_000)).toBe(3)
    expect(lineAt([], 5)).toBe(0)
  })

  it('counts open time while visible, played time while the clock runs, and caps long gaps', () => {
    const track = startTrack({ session: newSession('search'), song, clock: new SyncClock() }, 0)
    tick(track, 1000, { visible: true, running: false, positionMs: 0 })
    tick(track, 3000, { visible: true, running: true, positionMs: 21_000 })
    tick(track, 4000, { visible: false, running: true, positionMs: 22_000 })
    tick(track, 60_000, { visible: true, running: true, positionMs: 23_000 })
    expect(track).toMatchObject({ openMs: 1000 + 2000 + 5000, playedMs: 2000 + 5000, maxLine: 2 })
  })

  it('reports nothing for a short look or when nothing changed since the last report', () => {
    const session = { ...newSession('mic'), genre: 'Alternative' }
    const track = startTrack({ session, song, clock: new SyncClock(), chordsPending: true }, 0)
    tick(track, MIN_REPORT_MS - 1, { visible: true, running: true, positionMs: 0 })
    expect(takeReport(track, env, 'leave')).toBeNull()
    tick(track, MIN_REPORT_MS + 500, { visible: true, running: true, positionMs: 12_000 })
    expect(takeReport(track, env, 'hidden')).toEqual({
      sid: track.sid, device: 'dev-1', title: 'Yellow', artist: 'Coldplay', lang: 'en', origin: 'mic', genre: 'Alternative',
      lyrics: 'lrclib', chords: 'tab4u', synced: true, lines: 4, chordLines: 2, openMs: MIN_REPORT_MS + 500,
      playedMs: MIN_REPORT_MS + 500, maxLine: 1, chordsPending: true, sourceChanges: 0, resyncs: 0, uiLang: 'he',
      version: '1.2.3', standalone: false, mobile: true, end: 'hidden',
    })
    expect(takeReport(track, env, 'leave')).toBeNull()
  })
})

describe('useUsageStats', () => {
  afterEach(() => vi.useRealTimers())

  it('reports a song view when the user leaves it, with the rating and video given meanwhile', () => {
    vi.useFakeTimers()
    let t = 0
    const now = () => t
    const clock = new SyncClock(now)
    clock.anchor(0)
    const session = { ...newSession('search'), surprise: true }
    const post = vi.fn<(r: UsageReport) => void>()
    const { rerender } = renderHook(({ view }: { view: UsageView | null }) => useUsageStats(view, post, 'en', now), {
      initialProps: { view: { session, song, clock, rated: false } as UsageView | null },
    })
    for (let i = 0; i < 12; i++) {
      t += 1000
      act(() => void vi.advanceTimersByTime(1000))
    }
    rerender({ view: { session, song, clock, rated: true, video: true } })
    expect(post).not.toHaveBeenCalled()
    rerender({ view: null })
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0]![0]).toMatchObject({ origin: 'search', surprise: true, openMs: 12_000, playedMs: 12_000, maxLine: 1, rated: true, video: true, end: 'leave' })
  })

  it('reports again when the app goes to the background, then once more on leaving (same view id)', () => {
    vi.useFakeTimers()
    let t = 0
    const now = () => t
    const clock = new SyncClock(now)
    const post = vi.fn<(r: UsageReport) => void>()
    const view: UsageView = { session: newSession('recent'), song, clock }
    const { rerender } = renderHook(({ v }: { v: UsageView | null }) => useUsageStats(v, post, 'en', now), { initialProps: { v: view as UsageView | null } })
    const advance = (ms: number) => {
      for (let i = 0; i < ms / 1000; i++) {
        t += 1000
        act(() => void vi.advanceTimersByTime(1000))
      }
    }
    advance(4000)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ openMs: 4000, playedMs: 0, end: 'hidden' }))
    advance(60_000)
    visibility.mockReturnValue('visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    advance(2000)
    rerender({ v: null })
    expect(post).toHaveBeenCalledTimes(2)
    const [first, second] = post.mock.calls.map(([r]) => r)
    expect(second).toMatchObject({ sid: first!.sid, openMs: 6000, end: 'leave' })
    visibility.mockRestore()
  })
})
