import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SearchQuery, SearchResult } from '../api/types'
import { searchQueryFor, type SongFields } from '../searchQuery'
import {
  SpeechError,
  getSpeechRecognition,
  loadSpeechLang,
  parseSpokenQuery,
  recognizeSongSpeech,
  saveSpeechLang,
  type SpeechLang,
  type SpeechRecognitionCtor,
} from '../speech'
import { recordEvent } from '../feedback/events'
import { OpeningSong } from '../components/OpeningSong'
import { JackInBoxIcon } from '../components/JackInBoxIcon'
import { addSurpriseDraw, loadSurpriseHistory, markSurprisePlayed, MAX_SURPRISE_DRAWS, pickSurprise, SURPRISE_COUNT } from '../surprise'

interface Props {
  search: (query: SearchQuery) => Promise<SearchResult[]>
  /** "Surprise me" from the server's song pool; omitted or failing = the built-in list. */
  fetchSurprise?: (query: { lang: 'he' | 'en'; exclude: string[] }) => Promise<SearchResult[]>
  initial?: Partial<SongFields>
  snapshot?: SearchSnapshot
  onSnapshot?: (snapshot: SearchSnapshot) => void
  /** Search right away with `initial` (e.g. the home screen's search box). */
  autoRun?: boolean
  /** Opened from the home screen's "Surprise me": draws 5 songs right away. */
  autoSurprise?: boolean
  onOpen: (result: SearchResult) => void
  /** "Find lyrics / chords anyway": the helper search for these names. */
  onHelper?: (fields: SongFields) => void
  onBack: () => void
  errorMessage: (error: unknown) => string
  /** E.g. "couldn't load that song". */
  message?: string
  /** Id of the result being opened (the list is disabled meanwhile). */
  opening?: string
  /** Stops opening that result (the ✕ of the "finding lyrics and chords" overlay). */
  onCancelOpen?: () => void
  /** Speech recognizer (injectable for tests); null hides the 🎙️ button. */
  speech?: SpeechRecognitionCtor | null
}

function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

type State =
  | { name: 'idle' }
  | { name: 'loading' }
  | { name: 'done'; results: SearchResult[]; fields: SongFields; surprise?: number }
  | { name: 'error'; message: string }

export interface SearchSnapshot {
  text: string
  state: Exclude<State, { name: 'loading' }>
}

/** New-song search: one bar for the song and/or artist (typed or spoken), "Surprise me", and the results. */
export function SearchScreen({
  search,
  fetchSurprise,
  initial,
  snapshot,
  onSnapshot,
  autoRun = false,
  autoSurprise = false,
  onOpen,
  onHelper,
  onBack,
  errorMessage,
  message,
  opening,
  onCancelOpen,
  speech = getSpeechRecognition(),
}: Props) {
  const { t, i18n } = useTranslation()
  const id = useId()
  /** Song and/or artist in one bar ("ירח שלמה ארצי"): searched as free text. */
  const [text, setText] = useState(() => snapshot?.text ?? [initial?.title, initial?.artist].map((s) => s?.trim()).filter(Boolean).join(' '))
  const [autoRan] = useState(() => autoRun && !!(initial?.title?.trim() || initial?.artist?.trim()))
  /** "Surprise me" draws kept on the device, newest first. */
  const [history, setHistory] = useState(loadSurpriseHistory)
  const [state, setState] = useState<State>(() => snapshot?.state ?? (autoRan || autoSurprise ? { name: 'loading' } : { name: 'idle' }))
  const [listening, setListening] = useState(false)
  const [speechMessage, setSpeechMessage] = useState<string | null>(null)
  const [speechTip, setSpeechTip] = useState(false)
  const [speechLang, setSpeechLang] = useState<SpeechLang>(() => loadSpeechLang(i18n.language))
  const [missing, setMissing] = useState(false)
  const openingResult =
    opening !== undefined && state.name === 'done' ? state.results.find((r) => r.id === opening) : undefined
  const titleRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const requestRef = useRef(0)
  const speechAbortRef = useRef<AbortController | null>(null)

  useLayoutEffect(() => {
    if (state.name !== 'loading') onSnapshot?.({ text, state })
  }, [text, state, onSnapshot])

  const fetchResults = async (fields: SongFields): Promise<State> => {
    try {
      return { name: 'done', results: await search(searchQueryFor(fields)), fields }
    } catch (error) {
      return { name: 'error', message: errorMessage(error) }
    }
  }

  const run = async (fields: SongFields) => {
    if (!fields.title.trim() && !fields.artist.trim()) {
      setMissing(true)
      titleRef.current?.focus()
      return
    }
    setMissing(false)
    const request = ++requestRef.current
    setState({ name: 'loading' })
    const next = await fetchResults(fields)
    if (request === requestRef.current) setState(next)
  }

  useEffect(() => () => speechAbortRef.current?.abort(), [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run({ title: text, artist: '' })
  }

  const showDraw = (draw: { at: number; results: SearchResult[] }): State => ({
    name: 'done',
    results: draw.results,
    fields: { title: '', artist: '' },
    surprise: draw.at,
  })
  /** Draws 5 random songs known to have synced lyrics and chords, skipping the kept draws. */
  const drawSurprise = async (): Promise<SearchResult[]> => {
    const lang = i18n.language === 'en' ? 'en' : 'he'
    const previous = history.flatMap((d) => d.results.map((r) => r.id)).slice(0, SURPRISE_COUNT * MAX_SURPRISE_DRAWS)
    let results: SearchResult[]
    let from: 'server' | 'local' = 'server'
    try {
      results = fetchSurprise ? await fetchSurprise({ lang, exclude: previous }) : []
    } catch {
      results = []
    }
    // Offline, server busy or its pool still small: the built-in list.
    if (results.length < SURPRISE_COUNT) {
      from = 'local'
      results = pickSurprise(lang, SURPRISE_COUNT, new Set(previous))
    }
    recordEvent('surprise', { count: results.length, from })
    return results
  }
  /** Shows a new draw and keeps it on the device. */
  const keepDraw = (results: SearchResult[]) => {
    const next = addSurpriseDraw(results)
    setHistory(next)
    setState(showDraw(next[0]!))
  }

  /** "Surprise me" (again): a new draw, none from the kept ones. */
  const surprise = async () => {
    const request = ++requestRef.current
    setMissing(false)
    setState({ name: 'loading' })
    const results = await drawSurprise()
    if (request === requestRef.current) keepDraw(results)
  }

  /** Index of the shown draw in the history (older draws have higher indexes). */
  const shownDraw = state.name === 'done' && state.surprise !== undefined ? history.findIndex((d) => d.at === state.surprise) : -1
  const played = shownDraw >= 0 ? history[shownDraw]!.played : []
  /** Arrows point the way pages turn: in Hebrew older surprises are to the left. */
  const rtl = i18n.dir() === 'rtl'
  const goToDraw = (index: number) => {
    const draw = history[index]
    if (!draw) return
    ++requestRef.current
    setState(showDraw(draw))
  }

  const openResult = (result: SearchResult) => {
    if (state.name === 'done' && state.surprise !== undefined) setHistory(markSurprisePlayed(state.surprise, result.id))
    onOpen(result)
  }

  useEffect(() => {
    if (snapshot) {
      headingRef.current?.focus()
      return
    }
    if (autoSurprise) {
      // Drawing already (the state starts as 'loading'): keep the on-screen keyboard closed so the songs are visible.
      headingRef.current?.focus()
      const request = ++requestRef.current
      void drawSurprise().then((results) => {
        if (request === requestRef.current) keepDraw(results)
      })
      return
    }
    if (!autoRan) {
      titleRef.current?.focus()
      return
    }
    // Searching already: keep the on-screen keyboard closed so the results are visible.
    headingRef.current?.focus()
    const request = ++requestRef.current
    void fetchResults({ title: initial?.title ?? '', artist: initial?.artist ?? '' }).then((next) => {
      if (request === requestRef.current) setState(next)
    })
    // Mount only: later searches are started by the user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const sayIt = async () => {
    if (listening) {
      speechAbortRef.current?.abort()
      return
    }
    const abort = new AbortController()
    speechAbortRef.current = abort
    setSpeechMessage(null)
    setSpeechTip(false)
    setListening(true)
    const started = Date.now()
    try {
      const spoken = await recognizeSongSpeech(speechLang, speech, abort.signal)
      if (abort.signal.aborted && !spoken) return
      recordEvent('speech', { lang: speechLang, outcome: spoken ? 'ok' : 'nothing', chars: spoken.length, ms: Date.now() - started })
      if (!spoken) {
        setSpeechMessage(t('speechNothing'))
        setSpeechTip(true)
        return
      }
      const fields = parseSpokenQuery(spoken)
      setText([fields.title, fields.artist].filter(Boolean).join(' '))
      void run(fields)
    } catch (error) {
      const kind = error instanceof SpeechError ? error.kind : 'error'
      recordEvent('speech', {
        lang: speechLang,
        outcome: kind,
        code: error instanceof SpeechError ? error.code : String(error).slice(0, 40),
        ms: Date.now() - started,
      })
      setSpeechMessage(
        kind === 'denied' ? t('speechDenied') : kind === 'network' ? t('speechNetwork') : t('speechUnavailable'),
      )
      setSpeechTip(kind !== 'denied')
    } finally {
      if (speechAbortRef.current === abort) speechAbortRef.current = null
      setListening(false)
    }
  }

  const changeSpeechLang = (lang: SpeechLang) => {
    setSpeechLang(lang)
    saveSpeechLang(lang)
  }

  /** Puts the cursor in the song field so the phone keyboard (and its own 🎤 dictation key) opens. */
  const typeInstead = () => {
    titleRef.current?.focus()
    setSpeechTip(false)
  }

  return (
    <main className="screen search-screen">
      <header className="search-header">
        <button type="button" className="back-button" onClick={onBack} aria-label={t('home')} title={t('home')}>
          <span aria-hidden="true">🎤</span>
        </button>
        <h1 ref={headingRef} tabIndex={-1}>
          {t('findSong')}
        </h1>
        {speech && (
          <div className="speech-lang" role="radiogroup" aria-label={t('speechLanguage')}>
            {(['he', 'en'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                role="radio"
                aria-checked={speechLang === lang}
                className={speechLang === lang ? 'on' : undefined}
                onClick={() => changeSpeechLang(lang)}
                disabled={listening}
                lang={lang}
              >
                {lang === 'he' ? 'עב' : 'EN'}
              </button>
            ))}
          </div>
        )}
      </header>

      <form className="search-form" role="search" aria-label={t('findSong')} onSubmit={submit} noValidate>
        {/* One bar: the song and/or artist, 🎙️ to say it and 🔍 to search (Enter searches too). */}
        <div className={`search-bar${missing ? ' invalid' : ''}`}>
          <input
            id={`${id}-query`}
            ref={titleRef}
            type="search"
            dir="auto"
            enterKeyHint="search"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('songOrArtistPlaceholder')}
            aria-label={t('songOrArtist')}
            aria-invalid={missing || undefined}
            aria-describedby={missing ? `${id}-missing` : undefined}
          />
          {speech && (
            <button
              type="button"
              className={`bar-button say-button${listening ? ' listening' : ''}`}
              onClick={() => void sayIt()}
              aria-pressed={listening}
              aria-label={listening ? t('speechListening') : t('sayIt')}
              title={t('sayIt')}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
                <path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          )}
          <button type="submit" className="bar-button search-submit" aria-label={t('search')} title={t('search')}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.4" />
              <path d="M15.5 15.5 21 21" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {listening && (
          <p className="speech-listening" role="status">
            {t('speechListening')}
          </p>
        )}
        {missing && (
          <p id={`${id}-missing`} className="message" role="alert">
            {t('songOrArtistRequired')}
          </p>
        )}
        {speechMessage && (
          <div className="message speech-message" role="alert">
            <p>{speechMessage}</p>
            {speechTip && (
              <>
                <p className="note">{t('speechKeyboardTip')}</p>
                <button type="button" onClick={typeInstead}>
                  ⌨️ {t('typeInstead')}
                </button>
              </>
            )}
          </div>
        )}
      </form>

      {/* "Surprise me" at the start (right in Hebrew), the kept surprises at the end (left). */}
      <div className="surprise-actions">
        <button type="button" className="surprise-button" onClick={() => void surprise()}>
          <JackInBoxIcon size={24} />
          {t('surpriseMe')}
        </button>
        {shownDraw >= 0 ? (
          <div className="surprise-pager" role="group" aria-label={t('surprisePrevious')}>
            <button
              type="button"
              className="chip pager-arrow"
              onClick={() => goToDraw(shownDraw - 1)}
              disabled={shownDraw === 0}
              aria-label={t('surpriseNewer')}
            >
              <span aria-hidden="true">{rtl ? '→' : '←'}</span>
            </button>
            <span className="pager-label">
              {t('surprisePrevious')}{' '}
              <bdi dir="ltr">
                {shownDraw + 1}/{history.length}
              </bdi>
            </span>
            <button
              type="button"
              className="chip pager-arrow"
              onClick={() => goToDraw(shownDraw + 1)}
              disabled={shownDraw === history.length - 1}
              aria-label={t('surpriseOlder')}
            >
              <span aria-hidden="true">{rtl ? '←' : '→'}</span>
            </button>
          </div>
        ) : (
          history.length > 0 && (
            <button type="button" className="chip previous-surprises" onClick={() => goToDraw(0)}>
              {t('surprisePrevious')}
            </button>
          )
        )}
      </div>

      {message && (
        <p className="message" role="alert">
          {message}
        </p>
      )}

      <section className="search-results" aria-labelledby={`${id}-results`} aria-busy={state.name === 'loading'}>
        <h2 id={`${id}-results`} className="visually-hidden">
          {t('searchResults')}
        </h2>
        <p className="search-status" role="status">
          {state.name === 'loading' && t('searching')}
          {state.name === 'done' &&
            state.results.length > 0 &&
            (state.surprise !== undefined
              ? shownDraw > 0
                ? t('surpriseEarlier')
                : t('surpriseResults')
              : t('resultsCount', { count: state.results.length }))}
        </p>
        {state.name === 'error' && (
          <p className="message" role="alert">
            {state.message}
          </p>
        )}
        {state.name === 'done' && state.results.length === 0 && (
          <div className="search-empty">
            <p>{t('noResults')}</p>
            {onHelper && (
              <button type="button" className="link-button" onClick={() => onHelper(state.fields)}>
                {t('findLyricsChordsAnyway')}
              </button>
            )}
          </div>
        )}
        {state.name === 'done' && state.results.length > 0 && (
          <ul className="result-list">
            {state.results.map((result) => (
              <li key={`${result.source}:${result.id}`}>
                <button
                  type="button"
                  className="result-item"
                  onClick={() => openResult(result)}
                  disabled={opening !== undefined}
                  aria-busy={opening === result.id || undefined}
                >
                  {result.artworkUrl ? (
                    <img className="artwork" src={result.artworkUrl} alt="" width={48} height={48} loading="lazy" />
                  ) : (
                    <span className="artwork placeholder" aria-hidden="true">
                      🎵
                    </span>
                  )}
                  <span className="result-text">
                    <bdi dir="auto" className="result-title">
                      {result.title}
                    </bdi>
                    <bdi dir="auto" className="result-artist">
                      {result.artist}
                      {result.album ? ` · ${result.album}` : ''}
                    </bdi>
                    {(played.includes(result.id) || result.available) && (
                      <span className="result-available">
                        {played.includes(result.id) && <span className="badge played">✓ {t('surprisePlayed')}</span>}
                        {result.available?.chords && <span className="badge on">🎸 {t('hasChords')}</span>}
                        {result.available?.lyrics && (
                          <span className="badge on">
                            📝 {result.available.lyrics === 'synced' ? t('hasSyncedLyrics') : t('hasLyrics')}
                          </span>
                        )}
                        {result.available && !result.available.chords && !result.available.lyrics && (
                          <span className="badge off">{t('noChordsFound')}</span>
                        )}
                      </span>
                    )}
                  </span>
                  {opening === result.id ? (
                    <span className="result-duration">{t('loading')}</span>
                  ) : (
                    result.durationMs !== undefined && (
                      <bdi dir="ltr" className="result-duration">
                        {formatDuration(result.durationMs)}
                      </bdi>
                    )
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {state.name === 'done' && state.results.length > 0 && state.surprise === undefined && onHelper && (
          <button type="button" className="link-button" onClick={() => onHelper(state.fields)}>
            {t('notInList')}
          </button>
        )}
      </section>
      {openingResult && (
        <OpeningSong
          title={openingResult.title}
          artist={openingResult.artist}
          {...(openingResult.artworkUrl ? { artworkUrl: openingResult.artworkUrl } : {})}
          {...(onCancelOpen ? { onCancel: onCancelOpen } : {})}
        />
      )}
    </main>
  )
}
