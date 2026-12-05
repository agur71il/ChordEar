import { describe, expect, it } from 'vitest'
import { pickSurprise, SURPRISE_POOL } from './surprise'

describe('pickSurprise', () => {
  it('draws 5 different songs, mostly in the UI language, all with chords and synced lyrics', () => {
    const he = pickSurprise('he')
    expect(he).toHaveLength(5)
    expect(new Set(he.map((r) => r.id)).size).toBe(5)
    expect(he.filter((r) => r.lang === 'he')).toHaveLength(3)
    expect(pickSurprise('en').filter((r) => r.lang === 'en')).toHaveLength(3)
    expect(he.every((r) => r.source === 'surprise' && r.available?.chords && r.available.lyrics === 'synced')).toBe(true)
  })

  it('skips the previous draw while enough songs are left', () => {
    const first = pickSurprise('he')
    const second = pickSurprise('he', 5, new Set(first.map((r) => r.id)))
    expect(second.filter((r) => first.some((f) => f.id === r.id))).toEqual([])
    const all = new Set(SURPRISE_POOL.map((s) => `surprise:${s.artist}|${s.title}`))
    expect(pickSurprise('he', 5, all)).toHaveLength(5)
  })
})
