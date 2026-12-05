import { describe, expect, it } from 'vitest'
import { SpeechError, getSpeechRecognition, parseSpokenQuery, recognizeSongSpeech, type SpeechRecognitionCtor } from './speech'

/** Fake recognizer: answers per language from `answers` ('' = no speech, Error = error code). */
function fakeRecognition(answers: Record<string, string | { error: string }>) {
  const langs: string[] = []
  class FakeRecognition {
    lang = ''
    continuous = true
    interimResults = true
    maxAlternatives = 5
    onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null
    onerror: ((event: { error: string }) => void) | null = null
    onend: (() => void) | null = null
    start() {
      langs.push(this.lang)
      const answer = answers[this.lang] ?? ''
      queueMicrotask(() => {
        if (typeof answer === 'object') this.onerror?.(answer)
        else if (answer) this.onresult?.({ results: [[{ transcript: answer }]] })
        else this.onerror?.({ error: 'no-speech' })
        this.onend?.()
      })
    }
    abort() {}
  }
  return { Recognition: FakeRecognition as unknown as SpeechRecognitionCtor, langs }
}

describe('parseSpokenQuery', () => {
  it.each([
    ['Yellow by Coldplay', { title: 'Yellow', artist: 'Coldplay' }],
    ['play Hotel California by the Eagles', { title: 'Hotel California', artist: 'the Eagles' }],
    ['שיר לשלום של להקת הנח"ל', { title: 'שיר לשלום', artist: 'להקת הנח"ל' }],
    ['תנגן את השיר ירושלים של זהב של נעמי שמר', { title: 'ירושלים של זהב', artist: 'נעמי שמר' }],
    ['הללויה מאת גלי עטרי', { title: 'הללויה', artist: 'גלי עטרי' }],
    ['Bohemian Rhapsody.', { title: 'Bohemian Rhapsody', artist: '' }],
    ['  stand by  ', { title: 'stand by', artist: '' }],
  ])('%s', (text, expected) => {
    expect(parseSpokenQuery(text)).toEqual(expected)
  })
})

describe('recognizeSongSpeech', () => {
  it('listens in the UI language first', async () => {
    const { Recognition, langs } = fakeRecognition({ 'he-IL': 'הללויה של גלי עטרי' })
    await expect(recognizeSongSpeech('he', Recognition)).resolves.toBe('הללויה של גלי עטרי')
    expect(langs).toEqual(['he-IL'])
  })

  it('tries the other language when nothing was understood', async () => {
    const { Recognition, langs } = fakeRecognition({ 'en-US': 'Yellow by Coldplay' })
    await expect(recognizeSongSpeech('he', Recognition)).resolves.toBe('Yellow by Coldplay')
    expect(langs).toEqual(['he-IL', 'en-US'])
  })

  it('reports a denied permission', async () => {
    const { Recognition, langs } = fakeRecognition({ 'en-US': { error: 'not-allowed' } })
    await expect(recognizeSongSpeech('en', Recognition)).rejects.toEqual(new SpeechError('denied'))
    expect(langs).toEqual(['en-US'])
  })

  it('is unsupported without a recognizer', async () => {
    expect(getSpeechRecognition({})).toBeNull()
    const webkit = fakeRecognition({}).Recognition
    expect(getSpeechRecognition({ webkitSpeechRecognition: webkit })).toBe(webkit)
    await expect(recognizeSongSpeech('he', null)).rejects.toMatchObject({ kind: 'unsupported' })
  })
})
