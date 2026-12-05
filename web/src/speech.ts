/** Web Speech API (SpeechRecognition / webkitSpeechRecognition, e.g. Chrome, Safari 14.5+) for "say the song". */

interface SpeechAlternative {
  transcript: string
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: { results: ArrayLike<ArrayLike<SpeechAlternative>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike

export type SpeechLang = 'he' | 'en'
export const SPEECH_LOCALES: Record<SpeechLang, string> = { he: 'he-IL', en: 'en-US' }

/**
 * denied      – the user blocked the microphone for this site
 * unavailable – the browser has no working speech service (e.g. 'service-not-allowed', or a browser such as
 *               Samsung Internet that exposes the API without a recognizer behind it)
 * network     – the speech service couldn't be reached
 * unsupported – no API at all
 */
export type SpeechErrorKind = 'denied' | 'unavailable' | 'network' | 'unsupported' | 'error'

export class SpeechError extends Error {
  readonly kind: SpeechErrorKind
  /** The browser's raw error code (for diagnostics), e.g. 'service-not-allowed'. */
  readonly code: string
  constructor(kind: SpeechErrorKind, code: string = kind) {
    super(`Speech recognition: ${kind} (${code})`)
    this.name = 'SpeechError'
    this.kind = kind
    this.code = code
  }
}

/** The browser's speech recognizer, or null (feature-detected: no user-agent sniffing). */
export function getSpeechRecognition(win: unknown = typeof window === 'undefined' ? undefined : window) {
  const w = win as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor } | undefined
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null
}

const HEBREW = /[\u05D0-\u05EA]/

/** Stop waiting if a browser never ends the session (some do, when no recognizer backs the API). */
export const SPEECH_TIMEOUT_MS = 15_000

/**
 * One utterance in `locale` (e.g. 'he-IL'); resolves '' when nothing was understood. Among the alternatives it
 * prefers one written in the expected script (Hebrew letters for he-IL).
 */
export function listenOnce(
  Recognition: SpeechRecognitionCtor,
  locale: string,
  signal?: AbortSignal,
  timeoutMs = SPEECH_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const rec = new Recognition()
    rec.lang = locale
    rec.continuous = false
    rec.interimResults = false
    rec.maxAlternatives = 3
    let transcript = ''
    let failed: SpeechError | null = null
    let settled = false
    const wantHebrew = locale.startsWith('he')
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (failed) reject(failed)
      else resolve(transcript)
    }
    const onAbort = () => {
      try {
        rec.abort()
      } catch {
        // already stopped
      }
      finish()
    }
    const timer = setTimeout(onAbort, timeoutMs)
    rec.onresult = (event) => {
      transcript = Array.from(event.results, (alternatives) => {
        const list = Array.from(alternatives, (a) => a.transcript.trim()).filter(Boolean)
        return list.find((t) => HEBREW.test(t) === wantHebrew) ?? list[0] ?? ''
      })
        .join(' ')
        .trim()
    }
    rec.onerror = (event) => {
      const code = event.error
      if (code === 'no-speech' || code === 'aborted' || code === 'no-match') return
      if (code === 'not-allowed') failed = new SpeechError('denied', code)
      else if (code === 'service-not-allowed' || code === 'language-not-supported') failed = new SpeechError('unavailable', code)
      else if (code === 'network') failed = new SpeechError('network', code)
      else failed = new SpeechError('error', code)
    }
    rec.onend = finish
    signal?.addEventListener('abort', onAbort)
    try {
      rec.start()
    } catch (error) {
      const name = (error as { name?: unknown } | null)?.name
      failed = new SpeechError('unavailable', typeof name === 'string' ? name : 'start-failed')
      finish()
    }
  })
}

/**
 * Listens once in the chosen language. No automatic second try in the other language: a late start would
 * otherwise turn Hebrew speech into English gibberish – the user picks the language instead.
 */
export async function recognizeSongSpeech(
  lang: SpeechLang,
  Recognition: SpeechRecognitionCtor | null = getSpeechRecognition(),
  signal?: AbortSignal,
): Promise<string> {
  if (!Recognition) throw new SpeechError('unsupported')
  return listenOnce(Recognition, SPEECH_LOCALES[lang], signal)
}

export const SPEECH_LANG_KEY = 'chordear.speechLang'

export function loadSpeechLang(uiLang: string): SpeechLang {
  try {
    const saved = localStorage.getItem(SPEECH_LANG_KEY)
    if (saved === 'he' || saved === 'en') return saved
  } catch {
    // ignore
  }
  return uiLang === 'en' ? 'en' : 'he'
}

export function saveSpeechLang(lang: SpeechLang) {
  try {
    localStorage.setItem(SPEECH_LANG_KEY, lang)
  } catch {
    // ignore
  }
}

const LEADING = /^(?:please\s+)?(?:play|find|search(?:\s+for)?|the\s+song|תנגן|נגן|תמצא|מצא|חפש|תחפש|את\s+השיר|השיר)\s+/i
// "של" is deliberately not a separator: it is part of countless Hebrew titles ("ירושלים של זהב"), and the search
// handles "<song> של <artist>" well as free text.
const SEPARATORS = [/\s+by\s+/gi, /\s+(?:מאת|בביצוע)\s+/g]

/**
 * Splits a spoken "<song> by <artist>" / "<song> מאת|בביצוע <artist>" into fields (heuristic, last separator
 * wins). Anything else – including "<song> של <artist>" – stays one free-text song field.
 */
export function parseSpokenQuery(text: string): { title: string; artist: string } {
  let s = text.trim().replace(/[.?!]+$/, '')
  for (let prev = ''; prev !== s; ) {
    prev = s
    s = s.replace(LEADING, '')
  }
  for (const separator of SEPARATORS) {
    const matches = [...s.matchAll(separator)]
    const last = matches.at(-1)
    if (last?.index && last.index > 0) {
      const title = s.slice(0, last.index).trim()
      const artist = s.slice(last.index + last[0].length).trim()
      if (title && artist) return { title, artist }
    }
  }
  return { title: s.trim(), artist: '' }
}
