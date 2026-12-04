import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { MAX_RECENT, RECENT_KEY, useRecentSongs } from './useRecentSongs'

describe('useRecentSongs', () => {
  it('stores songs newest first, deduped, and persists them', () => {
    const { result } = renderHook(() => useRecentSongs())
    act(() => result.current.add({ title: 'One', artist: 'A', durationMs: 1000 }))
    act(() => result.current.add({ title: 'Two', artist: 'B' }))
    act(() => result.current.add({ title: 'one ', artist: 'a', durationMs: 1000 }))

    expect(result.current.recent.map((s) => s.title)).toEqual(['one ', 'Two'])
    expect(JSON.parse(localStorage.getItem(RECENT_KEY)!)).toEqual(result.current.recent)
    expect(renderHook(() => useRecentSongs()).result.current.recent).toEqual(result.current.recent)
  })

  it(`keeps only the last ${MAX_RECENT} songs and drops extra fields`, () => {
    const { result } = renderHook(() => useRecentSongs())
    for (let i = 0; i < 12; i++) {
      act(() => result.current.add({ title: `S${i}`, artist: '', lines: [] } as never))
    }
    expect(result.current.recent).toHaveLength(MAX_RECENT)
    expect(result.current.recent[0]).toEqual({ title: 'S11', artist: '' })
    expect(result.current.recent.at(-1)!.title).toBe('S2')
  })

  it('ignores corrupt storage', () => {
    localStorage.setItem(RECENT_KEY, '{not json')
    expect(renderHook(() => useRecentSongs()).result.current.recent).toEqual([])
    localStorage.setItem(RECENT_KEY, JSON.stringify([{ title: 'ok', artist: 'x' }, { title: 3 }, null]))
    expect(renderHook(() => useRecentSongs()).result.current.recent).toEqual([{ title: 'ok', artist: 'x' }])
  })
})
