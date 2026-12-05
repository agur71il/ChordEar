import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { FAVORITES_KEY, toggleFavorite, useFavorites } from './useFavorites'

describe('useFavorites', () => {
  it('toggles songs on and off, newest first, and persists them', () => {
    const { result } = renderHook(() => useFavorites())
    act(() => result.current.toggle({ title: 'One', artist: 'A', durationMs: 1000, lang: 'en' }))
    act(() => result.current.toggle({ title: 'Two', artist: 'B' }))

    expect(result.current.favorites.map((s) => s.title)).toEqual(['Two', 'One'])
    expect(result.current.favorites[1]).toMatchObject({ title: 'One', artist: 'A', durationMs: 1000, lang: 'en' })
    expect(result.current.favorites[1]!.addedAt).toEqual(expect.any(Number))
    expect(result.current.isFavorite({ title: '  one ', artist: 'a' })).toBe(true)
    expect(JSON.parse(localStorage.getItem(FAVORITES_KEY)!)).toEqual(result.current.favorites)
    expect(renderHook(() => useFavorites()).result.current.favorites).toEqual(result.current.favorites)

    act(() => result.current.toggle({ title: 'ONE', artist: ' A ' }))
    expect(result.current.favorites.map((s) => s.title)).toEqual(['Two'])
    expect(result.current.isFavorite({ title: 'One', artist: 'A' })).toBe(false)
  })

  it('removes a song', () => {
    const { result } = renderHook(() => useFavorites())
    act(() => result.current.toggle({ title: 'One', artist: 'A' }))
    act(() => result.current.remove({ title: 'one', artist: 'a' }))
    expect(result.current.favorites).toEqual([])
    expect(localStorage.getItem(FAVORITES_KEY)).toBe('[]')
  })

  it('only stores the song reference, not its lyrics', () => {
    const list = toggleFavorite([], { title: 'S', artist: 'X', lines: [] } as never, 5)
    expect(list).toEqual([{ title: 'S', artist: 'X', addedAt: 5 }])
  })

  it('ignores corrupt storage and duplicates', () => {
    localStorage.setItem(FAVORITES_KEY, '{not json')
    expect(renderHook(() => useFavorites()).result.current.favorites).toEqual([])
    localStorage.setItem(
      FAVORITES_KEY,
      JSON.stringify([{ title: 'ok', artist: 'x', addedAt: 1 }, { title: 'OK', artist: 'X', addedAt: 2 }, { title: 3 }, null]),
    )
    expect(renderHook(() => useFavorites()).result.current.favorites).toEqual([{ title: 'ok', artist: 'x', addedAt: 1 }])
  })
})
