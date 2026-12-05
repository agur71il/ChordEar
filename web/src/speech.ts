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

export type SpeechErrorKind = 'denied' | 'network' | 'unsupported' | 'error'

export class SpeechError extends Error {
  readonly kind: SpeechErrorKind
  constructor(kind: SpeechErrorKind) {
    super(`Speech recognition: ${kind}`)
    this.name = 'SpeechError'
    this.kind = kind
  }
}

/** The browser's speech recognizer, or null (feature-detected: no user-agent sniffing). */
export function getSpeechRecognition(win: unknown = typeof window === 'undefined' ? undefined : window) {
  const w = win as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor } | undefined
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null
}

/** One utterance in `lang` (e.g. 'he-IL'); resolves '' when nothing was understood. */
export function listenOnce(Recognition: SpeechRecognitionCtor, lang: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const rec = new Recognition()
    rec.lang = lang
    rec.continuous = false
    rec.interimResults = false
    rec.maxAlternatives = 1
    let transcript = ''
    let failed: SpeechError | null = null
    const onAbort = () => rec.abort()
    rec.onresult = (event) => {
      transcript = Array.from(event.results, (r) => r[0]?.transcript ?? '').join(' ').trim()
    }
    rec.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted' || event.error === 'no-match') return
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') failed = new SpeechError('denied')
      else if (event.error === 'network') failed = new SpeechError('network')
      else if (event.error === 'language-not-supported') return
      else failed = new SpeechError('error')
    }
    rec.onend = () => {
      signal?.removeEventListener('abort', onAbort)
      if (failed) reject(failed)
      else resolve(transcript)
    }
    signal?.addEventListener('abort', onAbort)
    try {
      rec.start()
    } catch {
      signal?.removeEventListener('abort', onAbort)
      reject(new SpeechError('error'))
    }
  })
}

/** Listens in the UI language first, then in the other one (he ↔ en) if nothing was understood. */
export async function recognizeSongSpeech(
  uiLang: string,
  Recognition: SpeechRecognitionCtor | null = getSpeechRecognition(),
  signal?: AbortSignal,
): Promise<string> {
  if (!Recognition) throw new SpeechError('unsupported')
  const langs = uiLang === 'he' ? ['he-IL', 'en-US'] : ['en-US', 'he-IL']
  for (const lang of langs) {
    if (signal?.aborted) return ''
    const text = await listenOnce(Recognition, lang, signal)
    if (text) return text
  }
  return ''
}

const LEADING = /^(?:please\s+)?(?:play|find|search(?:\s+for)?|the\s+song|תנגן|נגן|תמצא|מצא|חפש|תחפש|את\s+השיר|השיר)\s+/i
const SEPARATORS = [/\s+by\s+/gi, /\s+(?:של|מאת|בביצוע)\s+/g]

/**
 * Splits a spoken "<song> by <artist>" / "<song> של <artist>" into fields (heuristic). Uses the last
 * separator, since titles can contain "של" too; without one the whole text is the song.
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
