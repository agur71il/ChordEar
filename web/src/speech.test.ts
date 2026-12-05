import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SPEECH_LANG_KEY,
  SpeechError,
  getSpeechRecognition,
  listenOnce,
  loadSpeechLang,
  parseSpokenQuery,
  recognizeSongSpeech,
  saveSpeechLang,
  type SpeechRecognitionCtor,
} from './speech'

/** Fake recognizer: answers per language from `answers` ('' = no speech, Error = error code). */
function fakeRecognition(answers: Record<string, string | string[] | { error: string }>) {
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
        if (Array.isArray(answer)) this.onresult?.({ results: [answer.map((transcript) => ({ transcript }))] })
        else if (typeof answer === 'object') this.onerror?.(answer)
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
    ['הללויה מאת גלי עטרי', { title: 'הללויה', artist: 'גלי עטרי' }],
    ['אהבה בביצוע עידן רייכל', { title: 'אהבה', artist: 'עידן רייכל' }],
    ['Bohemian Rhapsody.', { title: 'Bohemian Rhapsody', artist: '' }],
    ['  stand by  ', { title: 'stand by', artist: '' }],
  ])('%s', (text, expected) => {
    expect(parseSpokenQuery(text)).toEqual(expected)
  })

  it.each([
    // "של" belongs to many titles: never split on it – the free-text search handles "<song> של <artist>".
    ['ירושלים של זהב', 'ירושלים של זהב'],
    ['תנגן את השיר ירושלים של זהב של נעמי שמר', 'ירושלים של זהב של נעמי שמר'],
    ['שיר לשלום של להקת הנח"ל', 'שיר לשלום של להקת הנח"ל'],
  ])('keeps Hebrew "של" text whole: %s', (text, title) => {
    expect(parseSpokenQuery(text)).toEqual({ title, artist: '' })
  })
})

describe('recognizeSongSpeech', () => {
  it('listens once in the chosen language', async () => {
    const { Recognition, langs } = fakeRecognition({ 'he-IL': 'הללויה מאת גלי עטרי' })
    await expect(recognizeSongSpeech('he', Recognition)).resolves.toBe('הללויה מאת גלי עטרי')
    expect(langs).toEqual(['he-IL'])
  })

  it('does not retry in the other language when nothing was heard', async () => {
    const { Recognition, langs } = fakeRecognition({ 'en-US': 'Yellow by Coldplay' })
    await expect(recognizeSongSpeech('he', Recognition)).resolves.toBe('')
    expect(langs).toEqual(['he-IL'])
  })

  it('prefers the alternative written in the expected script', async () => {
    const { Recognition } = fakeRecognition({ 'he-IL': ['Yerushalaim shel zahav', 'ירושלים של זהב'] })
    await expect(recognizeSongSpeech('he', Recognition)).resolves.toBe('ירושלים של זהב')
  })

  it.each([
    ['not-allowed', 'denied'],
    ['service-not-allowed', 'unavailable'],
    ['language-not-supported', 'unavailable'],
    ['network', 'network'],
    ['audio-capture', 'error'],
  ])('maps %s to %s and keeps the raw code', async (code, kind) => {
    const { Recognition } = fakeRecognition({ 'en-US': { error: code } })
    await expect(recognizeSongSpeech('en', Recognition)).rejects.toMatchObject({ kind, code })
  })

  it('is unsupported without a recognizer', async () => {
    expect(getSpeechRecognition({})).toBeNull()
    const webkit = fakeRecognition({}).Recognition
    expect(getSpeechRecognition({ webkitSpeechRecognition: webkit })).toBe(webkit)
    await expect(recognizeSongSpeech('he', null)).rejects.toEqual(new SpeechError('unsupported'))
  })
})

describe('listenOnce', () => {
  afterEach(() => vi.useRealTimers())

  it('gives up when the browser never ends the session', async () => {
    vi.useFakeTimers()
    const abort = vi.fn()
    class Silent {
      lang = ''
      continuous = false
      interimResults = false
      maxAlternatives = 1
      onresult = null
      onerror = null
      onend = null
      start() {}
      abort = abort
    }
    const result = listenOnce(Silent as unknown as SpeechRecognitionCtor, 'he-IL', undefined, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    await expect(result).resolves.toBe('')
    expect(abort).toHaveBeenCalled()
  })

  it('reports a recognizer that refuses to start as unavailable', async () => {
    class Broken {
      lang = ''
      continuous = false
      interimResults = false
      maxAlternatives = 1
      onresult = null
      onerror = null
      onend = null
      start() {
        throw new DOMException('nope', 'InvalidStateError')
      }
      abort() {}
    }
    await expect(listenOnce(Broken as unknown as SpeechRecognitionCtor, 'he-IL')).rejects.toMatchObject({
      kind: 'unavailable',
      code: 'InvalidStateError',
    })
  })
})

describe('speech language preference', () => {
  afterEach(() => localStorage.removeItem(SPEECH_LANG_KEY))

  it('defaults to the UI language and remembers the choice', () => {
    expect(loadSpeechLang('he')).toBe('he')
    expect(loadSpeechLang('en')).toBe('en')
    saveSpeechLang('en')
    expect(loadSpeechLang('he')).toBe('en')
  })
})
