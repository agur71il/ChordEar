import { describe, expect, it } from 'vitest'
import { backupFileName, buildBackup, InvalidBackupError, mergeSongs, parseBackup } from './songsBackup'
import { MAX_RECENT } from './hooks/useRecentSongs'

const fav = (title: string, addedAt: number, artist = 'A') => ({ title, artist, addedAt })

describe('songs backup', () => {
  it('round-trips favorites and recent songs through the exported JSON', () => {
    const saved = { favorites: [{ ...fav('One', 2), lang: 'he' as const }], recent: [{ title: 'Two', artist: 'B', durationMs: 5 }] }
    const backup = buildBackup(saved, new Date('2026-12-05T10:00:00Z'))
    expect(backup).toMatchObject({ app: 'chordear', version: 1, exportedAt: '2026-12-05T10:00:00.000Z' })
    expect(parseBackup(JSON.stringify(backup))).toEqual(saved)
  })

  it('names the file by local date', () => {
    expect(backupFileName(new Date(2026, 0, 7, 23, 59))).toBe('chordear-songs-2026-01-07.json')
  })

  it('rejects files that are not ChordEar backups and skips invalid songs', () => {
    expect(() => parseBackup('{not json')).toThrow(InvalidBackupError)
    expect(() => parseBackup('[]')).toThrow(InvalidBackupError)
    expect(() => parseBackup(JSON.stringify({ app: 'other', version: 1, favorites: [] }))).toThrow(InvalidBackupError)
    expect(() => parseBackup(JSON.stringify({ app: 'chordear', version: 2, favorites: [] }))).toThrow(InvalidBackupError)
    const parsed = parseBackup(
      JSON.stringify({
        app: 'chordear',
        version: 1,
        favorites: [fav('ok', 1), { title: 'no date', artist: 'x' }, null, { ...fav('extra', 3), lines: ['x'] }],
        recent: 'nope',
      }),
    )
    expect(parsed).toEqual({ favorites: [fav('ok', 1), fav('extra', 3)], recent: [] })
  })

  it('merges without duplicates, keeping favorites newest first and the current recent songs on top', () => {
    const current = { favorites: [fav('Mine', 10)], recent: [{ title: 'Mine', artist: 'A' }] }
    const incoming = {
      favorites: [fav(' mine ', 99, 'a'), fav('Old', 5), fav('New', 20)],
      recent: [{ title: 'New', artist: 'A' }, { title: 'Other', artist: 'B' }, { title: 'MINE', artist: 'a' }],
    }
    const merged = mergeSongs(current, incoming)
    expect(merged.favorites.map((s) => s.title)).toEqual(['New', 'Mine', 'Old'])
    expect(merged.recent.map((s) => s.title)).toEqual(['Mine', 'New', 'Other'])
    // New, Old, Other
    expect(merged.imported).toBe(3)
    expect(mergeSongs(merged, incoming).imported).toBe(0)
  })

  it(`keeps at most ${MAX_RECENT} recent songs`, () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ title: `S${i}`, artist: '' }))
    const merged = mergeSongs({ favorites: [], recent: many.slice(0, 8) }, { favorites: [], recent: many })
    expect(merged.recent).toHaveLength(MAX_RECENT)
    expect(merged.imported).toBe(2)
  })
})
