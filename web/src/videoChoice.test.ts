import { describe, expect, it } from 'vitest'
import { getVideoChoice, parseYouTubeId, saveVideoChoice } from './videoChoice'

describe('parseYouTubeId', () => {
  it.each([
    ['dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'dQw4w9WgXcQ'],
    ['youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('reads %s', (text, id) => expect(parseYouTubeId(text)).toBe(id))

  it.each(['', 'hello world', 'https://vimeo.com/123456789', 'https://www.youtube.com/watch?v=short', 'https://evil.com/watch?v=dQw4w9WgXcQ'])(
    'rejects %s',
    (text) => expect(parseYouTubeId(text)).toBeNull(),
  )
})

describe('video choice', () => {
  it('remembers the picked version per song, case-insensitively', () => {
    const video = { provider: 'youtube' as const, id: 'dQw4w9WgXcQ', title: 'Live' }
    expect(getVideoChoice({ title: 'Yellow', artist: 'Coldplay' })).toBeNull()
    saveVideoChoice({ title: 'Yellow', artist: 'Coldplay' }, video)
    expect(getVideoChoice({ title: 'yellow ', artist: 'COLDPLAY' })).toEqual(video)
  })
})
